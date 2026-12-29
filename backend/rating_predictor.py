from __future__ import annotations

import math
import time
from collections import Counter
from datetime import datetime, timezone
from typing import Any

from .cf_sync import CodeforcesClient, SyncError

DEFAULT_UNRATED_SEED_RATING = 1400
_RATED_LIST_TTL_SECONDS = 6 * 3600.0
_STANDINGS_TTL_SECONDS = 120.0
_RECENT_CONTESTS_TTL_SECONDS = 300.0

_rated_list_cache: dict[str, Any] = {
    "fetched_at_mono": None,
    "ratings_by_handle": {},
}
_standings_cache: dict[int, dict[str, Any]] = {}
_rating_changes_cache: dict[int, dict[str, Any]] = {}
_recent_contests_cache: dict[str, Any] = {
    "fetched_at_mono": None,
    "contests": [],
}


def clear_rating_predictor_caches() -> None:
    _rated_list_cache["fetched_at_mono"] = None
    _rated_list_cache["ratings_by_handle"] = {}
    _standings_cache.clear()
    _rating_changes_cache.clear()
    _recent_contests_cache["fetched_at_mono"] = None
    _recent_contests_cache["contests"] = []


def _iso_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def list_recent_contests(
    cf_client: CodeforcesClient | None = None,
    *,
    limit: int = 15,
    force: bool = False,
) -> list[dict[str, Any]]:
    now_mono = time.monotonic()
    cached_mono = _recent_contests_cache["fetched_at_mono"]
    if (
        not force
        and cached_mono is not None
        and (now_mono - cached_mono) < _RECENT_CONTESTS_TTL_SECONDS
    ):
        return list(_recent_contests_cache["contests"][:limit])

    client = cf_client or CodeforcesClient()
    raw_contests = client.fetch_contest_list(gym=False)
    allowed_phases = {"CODING", "PENDING_SYSTEM_TEST", "SYSTEM_TEST", "FINISHED"}

    recent: list[dict[str, Any]] = []
    for raw in raw_contests:
        phase = str(raw.get("phase") or "")
        if phase not in allowed_phases:
            continue
        cid = raw.get("id")
        start_ts = raw.get("startTimeSeconds")
        duration_sec = raw.get("durationSeconds")
        if not isinstance(cid, int) or not isinstance(start_ts, int) or not isinstance(duration_sec, int):
            continue
        recent.append(
            {
                "id": cid,
                "name": str(raw.get("name") or f"Codeforces Contest #{cid}").strip(),
                "phase": phase,
                "start_time_seconds": start_ts,
                "start_time_iso": _iso_utc(datetime.fromtimestamp(start_ts, tz=timezone.utc)),
                "duration_seconds": duration_sec,
                "url": f"https://codeforces.com/contests/{cid}",
            }
        )

    recent.sort(key=lambda c: (-c["start_time_seconds"], -c["id"]))
    _recent_contests_cache["fetched_at_mono"] = now_mono
    _recent_contests_cache["contests"] = recent
    return list(recent[:limit])


def _get_rated_map(client: CodeforcesClient) -> dict[str, int]:
    now_mono = time.monotonic()
    cached_mono = _rated_list_cache["fetched_at_mono"]
    if cached_mono is not None and (now_mono - cached_mono) < _RATED_LIST_TTL_SECONDS:
        return _rated_list_cache["ratings_by_handle"]

    # Use activeOnly=False so returning participants who haven't competed in the
    # last 6 months keep their real rating instead of defaulting to 1400.
    users = client.fetch_rated_list(active_only=False)
    ratings_map: dict[str, int] = {}
    for user in users:
        handle = user.get("handle")
        rating = user.get("rating")
        if isinstance(handle, str) and isinstance(rating, int):
            ratings_map[handle.lower()] = rating

    _rated_list_cache["fetched_at_mono"] = now_mono
    _rated_list_cache["ratings_by_handle"] = ratings_map
    return ratings_map


def _get_standings(client: CodeforcesClient, contest_id: int) -> dict[str, Any]:
    now_mono = time.monotonic()
    entry = _standings_cache.get(contest_id)
    if entry is not None and (now_mono - entry["fetched_at_mono"]) < _STANDINGS_TTL_SECONDS:
        return entry["data"]

    data = client.fetch_contest_standings(contest_id, show_unofficial=False)
    _standings_cache[contest_id] = {"fetched_at_mono": now_mono, "data": data}
    return data


def _elo_win_prob(r_a: float, r_b: float) -> float:
    return 1.0 / (1.0 + math.pow(10.0, (r_b - r_a) / 400.0))


def compute_cf_rating_deltas(
    participants: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Compute Mike Mirzayanov's official Codeforces Elo rating changes.

    Uses a rating-frequency histogram + cached exact seed evaluation and exact
    self-exclusion binary search (matching CodeforcesRatingCalculator2).
    Each participant dict must have: handle, rank, rating (int).
    """
    n = len(participants)
    if n == 0:
        return []

    # 1) Build rating histogram for fast exact seed evaluation
    rating_counts = Counter(int(p["rating"]) for p in participants)
    histogram = list(rating_counts.items())

    # 2) Cache exact seed_with_self(r) = 1 + sum_j count_j * P(r_j beats r)
    seed_cache: dict[int, float] = {}

    def seed_with_self(r: int) -> float:
        cached = seed_cache.get(r)
        if cached is not None:
            return cached
        s = 1.0
        for r_other, cnt in histogram:
            s += cnt / (1.0 + math.pow(10.0, (r - r_other) / 400.0))
        seed_cache[r] = s
        return s

    # 3) Compute exact seed, performance rating R_i (excluding exact self-probability),
    # and initial delta d_i = trunc((R_i - r_i) / 2).
    computed: list[dict[str, Any]] = []
    for p in participants:
        r_i = int(p["rating"])
        rank_i = max(1, int(p["rank"]))
        # At r = r_i, self-contribution is exactly 0.5
        seed_i = max(1.0, seed_with_self(r_i) - 0.5)
        m_i = math.sqrt(rank_i * seed_i)

        lo, hi = 1, 8000
        while hi - lo > 1:
            mid = (lo + hi) // 2
            self_prob = 1.0 / (1.0 + math.pow(10.0, (mid - r_i) / 400.0))
            if seed_with_self(mid) - self_prob < m_i:
                hi = mid
            else:
                lo = mid
        perf_i = lo
        delta_i = int((perf_i - r_i) / 2)
        computed.append(
            {
                **p,
                "seed": round(seed_i, 1),
                "performance": perf_i,
                "delta": delta_i,
            }
        )

    # 4) Official zero-sum shift #1: sum of deltas must be <= 0
    total_delta = sum(item["delta"] for item in computed)
    inc1 = int(-total_delta / n) - 1
    for item in computed:
        item["delta"] += inc1

    # 5) Official zero-sum shift #2: top s = min(N, 4*round(sqrt(N))) rated participants
    by_rating = sorted(computed, key=lambda x: -int(x["rating"]))
    zero_sum_count = min(int(4 * round(math.sqrt(n))), n)
    if zero_sum_count > 0:
        top_sum = sum(by_rating[i]["delta"] for i in range(zero_sum_count))
        inc2 = min(max(int(-top_sum / zero_sum_count), -10), 0)
        for item in computed:
            item["delta"] += inc2

    for item in computed:
        item["new_rating"] = int(item["rating"]) + int(item["delta"])

    return computed


def _get_rating_changes(client: CodeforcesClient, contest_id: int) -> list[dict[str, Any]]:
    now_mono = time.monotonic()
    entry = _rating_changes_cache.get(contest_id)
    if entry is not None and (now_mono - entry["fetched_at_mono"]) < _STANDINGS_TTL_SECONDS:
        return entry["data"]
    try:
        data = client.fetch_contest_rating_changes(contest_id)
    except (SyncError, AttributeError):
        data = []
    _rating_changes_cache[contest_id] = {"fetched_at_mono": now_mono, "data": data}
    return data


def predict_contest_rating(
    contest_id: int,
    handle: str,
    cf_client: CodeforcesClient | None = None,
) -> dict[str, Any]:
    clean_handle = handle.strip()
    if not clean_handle:
        raise SyncError("Codeforces handle is required.", status_code=422)

    client = cf_client or CodeforcesClient()
    target_lower = clean_handle.lower()

    # 1) Prefer official contest.ratingChanges if Codeforces has already published them
    official_changes = _get_rating_changes(client, contest_id)
    if official_changes:
        target_idx = next(
            (i for i, rc in enumerate(official_changes) if str(rc.get("handle") or "").lower() == target_lower),
            None,
        )
        if target_idx is not None:
            rc = official_changes[target_idx]
            old_r = int(rc.get("oldRating") or 0)
            new_r = int(rc.get("newRating") or old_r)
            delta = new_r - old_r
            start_slice = max(0, target_idx - 3)
            end_slice = min(len(official_changes), target_idx + 4)
            nearby = [
                {
                    "rank": int(r.get("rank") or 0),
                    "handle": str(r.get("handle") or ""),
                    "points": 0.0,
                    "old_rating": int(r.get("oldRating") or 0),
                    "predicted_delta": int(r.get("newRating") or 0) - int(r.get("oldRating") or 0),
                    "predicted_new_rating": int(r.get("newRating") or 0),
                    "is_target": idx == target_idx,
                }
                for idx, r in enumerate(official_changes[start_slice:end_slice], start=start_slice)
            ]
            return {
                "contest_id": int(rc.get("contestId") or contest_id),
                "contest_name": str(rc.get("contestName") or f"Codeforces Contest #{contest_id}"),
                "phase": "FINISHED",
                "handle": str(rc.get("handle") or clean_handle),
                "rank": int(rc.get("rank") or 0),
                "points": 0.0,
                "penalty": 0,
                "total_participants": len(official_changes),
                "old_rating": old_r,
                "predicted_delta": delta,
                "predicted_new_rating": new_r,
                "seed": float(rc.get("rank") or 0),
                "performance": old_r + 2 * delta,
                "is_new_user": old_r == 0,
                "is_official": True,
                "nearby_standings": nearby,
            }

    standings = _get_standings(client, contest_id)
    contest_meta = standings.get("contest") or {}
    rows = standings.get("rows") or []

    if not rows:
        raise SyncError(
            f"No official standings found for contest {contest_id}.",
            status_code=404,
        )

    target_idx: int | None = None
    participants: list[dict[str, Any]] = []

    rated_map = _get_rated_map(client)

    for row in rows:
        party = row.get("party") or {}
        members = party.get("members") or []
        if not members:
            continue
        member_handle = str(members[0].get("handle") or "")
        if not member_handle:
            continue

        lower_h = member_handle.lower()
        known_rating = rated_map.get(lower_h)
        is_new = known_rating is None
        eff_rating = known_rating if known_rating is not None else DEFAULT_UNRATED_SEED_RATING

        if lower_h == target_lower:
            target_idx = len(participants)

        participants.append(
            {
                "handle": member_handle,
                "rank": int(row.get("rank") or (len(participants) + 1)),
                "points": float(row.get("points") or 0.0),
                "penalty": int(row.get("penalty") or 0),
                "rating": eff_rating,
                "is_new_user": is_new,
            }
        )

    if target_idx is None:
        raise SyncError(
            f"Handle '{clean_handle}' was not found in official standings of contest {contest_id}.",
            status_code=404,
        )

    # Guarantee exact pre-contest rating for target handle if absent from activeOnly ratedList
    target_entry = participants[target_idx]
    if target_entry["is_new_user"]:
        try:
            user_info = client.fetch_user_info(target_entry["handle"])
            if user_info and isinstance(user_info.get("rating"), int):
                target_entry["rating"] = int(user_info["rating"])
                target_entry["is_new_user"] = False
        except SyncError:
            # Keep default 1400 seed rating if user.info fails
            pass

    results = compute_cf_rating_deltas(participants)
    target_res = results[target_idx]

    start_slice = max(0, target_idx - 3)
    end_slice = min(len(results), target_idx + 4)
    nearby = [
        {
            "rank": r["rank"],
            "handle": r["handle"],
            "points": r["points"],
            "old_rating": r["rating"],
            "predicted_delta": r["delta"],
            "predicted_new_rating": r["new_rating"],
            "is_target": idx == target_idx,
        }
        for idx, r in enumerate(results[start_slice:end_slice], start=start_slice)
    ]

    return {
        "contest_id": int(contest_meta.get("id") or contest_id),
        "contest_name": str(contest_meta.get("name") or f"Codeforces Contest #{contest_id}"),
        "phase": str(contest_meta.get("phase") or "FINISHED"),
        "handle": target_res["handle"],
        "rank": target_res["rank"],
        "points": target_res["points"],
        "penalty": target_res["penalty"],
        "total_participants": len(results),
        "old_rating": target_res["rating"],
        "predicted_delta": target_res["delta"],
        "predicted_new_rating": target_res["new_rating"],
        "seed": target_res["seed"],
        "performance": target_res["performance"],
        "is_new_user": bool(target_res["is_new_user"]),
        "is_official": False,
        "nearby_standings": nearby,
    }
