from __future__ import annotations

import os
import sqlite3
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlencode

import httpx

CF_API_BASE = "https://codeforces.com/api"
CONTEST_PARTICIPANT_TYPES = {"CONTESTANT", "OUT_OF_COMPETITION", "VIRTUAL"}
PRACTICE_PARTICIPANT_TYPES = {"PRACTICE"}
ALLOWED_PARTICIPANT_TYPES = CONTEST_PARTICIPANT_TYPES | PRACTICE_PARTICIPANT_TYPES


class SyncError(Exception):
    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


class SyncCooldownError(SyncError):
    def __init__(self, retry_after_seconds: int) -> None:
        super().__init__(
            f"Too many sync requests. Wait {retry_after_seconds} seconds before syncing again.",
            status_code=429,
        )
        self.retry_after_seconds = retry_after_seconds


@dataclass(frozen=True)
class SyncSummary:
    handle: str
    current_rating: int | None
    last_submission_id: int
    last_synced_at: str
    fetched_submissions: int
    new_submissions: int
    new_upsolve_items: int
    updated_ratings: int
    newly_ac_count: int


def get_sync_cooldown_seconds() -> float:
    raw = os.getenv("CF_SYNC_COOLDOWN_SECONDS", "5")
    try:
        return max(0.0, float(raw))
    except ValueError:
        return 5.0


def _iso_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _epoch_to_iso_utc(epoch_seconds: int) -> str:
    return _iso_utc(datetime.fromtimestamp(epoch_seconds, tz=timezone.utc))


def _parse_iso_utc(value: str) -> datetime:
    normalized = value.replace("Z", "+00:00")
    return datetime.fromisoformat(normalized).astimezone(timezone.utc)


class CodeforcesClient:
    def __init__(
        self,
        timeout_seconds: float = 15.0,
        min_interval_seconds: float = 2.0,
        sleep_fn: Callable[[float], None] = time.sleep,
        http_client: httpx.Client | None = None,
    ) -> None:
        self._timeout_seconds = timeout_seconds
        self._min_interval_seconds = min_interval_seconds
        self._sleep_fn = sleep_fn
        self._http_client = http_client
        self._last_request_at: float | None = None

    def _pace(self) -> None:
        if self._last_request_at is not None and self._min_interval_seconds > 0:
            elapsed = time.monotonic() - self._last_request_at
            remaining = self._min_interval_seconds - elapsed
            if remaining > 0:
                self._sleep_fn(remaining)
        self._last_request_at = time.monotonic()

    def _request(self, endpoint: str, params: dict[str, Any]) -> Any:
        self._pace()
        url = f"{CF_API_BASE}/{endpoint}"
        try:
            if self._http_client is not None:
                response = self._http_client.get(url, params=params, timeout=self._timeout_seconds)
            else:
                with httpx.Client(timeout=self._timeout_seconds) as client:
                    response = client.get(url, params=params)
        except httpx.TimeoutException as exc:
            raise SyncError("Codeforces API request timed out. Please try again later.", 504) from exc
        except httpx.HTTPError as exc:
            raise SyncError(f"Failed to connect to Codeforces API: {exc}", 502) from exc

        try:
            payload = response.json()
        except ValueError as exc:
            raise SyncError(
                f"Invalid response from Codeforces API (HTTP {response.status_code}).",
                502,
            ) from exc

        if payload.get("status") != "OK":
            comment = str(payload.get("comment") or "Codeforces API returned a failed status.")
            status_code = 404 if "not found" in comment.lower() else 400
            raise SyncError(comment, status_code=status_code)

        return payload.get("result", [])

    def fetch_user_rating(self, handle: str) -> int | None:
        changes = self._request("user.rating", {"handle": handle})
        if not changes:
            return None
        latest = changes[-1]
        new_rating = latest.get("newRating")
        return int(new_rating) if isinstance(new_rating, int) else None

    def fetch_user_status_page(self, handle: str, from_index: int, count: int) -> list[dict[str, Any]]:
        result = self._request(
            "user.status",
            {"handle": handle, "from": from_index, "count": count},
        )
        return result if isinstance(result, list) else []

    def fetch_problemset_problems(self) -> dict[str, Any]:
        result = self._request("problemset.problems", {"lang": "en"})
        return result if isinstance(result, dict) else {"problems": [], "problemStatistics": []}

    def fetch_contest_list(self, gym: bool = False) -> list[dict[str, Any]]:
        result = self._request(
            "contest.list",
            {"gym": "true" if gym else "false", "lang": "en"},
        )
        return result if isinstance(result, list) else []

    def fetch_contest_standings(
        self, contest_id: int, *, show_unofficial: bool = False
    ) -> dict[str, Any]:
        # Codeforces API requires anonymous contest.standings calls to pass ONLY contestId
        # (official standings are returned by default).
        params: dict[str, Any] = {"contestId": contest_id}
        if show_unofficial:
            params["showUnofficial"] = "true"
        result = self._request("contest.standings", params)
        return result if isinstance(result, dict) else {"contest": {}, "rows": []}

    def fetch_rated_list(self, *, active_only: bool = True) -> list[dict[str, Any]]:
        result = self._request(
            "user.ratedList",
            {
                "activeOnly": "true" if active_only else "false",
                "includeRetired": "false",
            },
        )
        return result if isinstance(result, list) else []

    def fetch_user_info(self, handle: str) -> dict[str, Any] | None:
        result = self._request("user.info", {"handles": handle})
        if isinstance(result, list) and result:
            return result[0]
        return None

    def fetch_contest_rating_changes(self, contest_id: int) -> list[dict[str, Any]]:
        result = self._request("contest.ratingChanges", {"contestId": contest_id})
        return result if isinstance(result, list) else []


_UPCOMING_CONTESTS_TTL_SECONDS = 600.0
_upcoming_contests_cache: dict[str, Any] = {
    "fetched_at_mono": None,
    "fetched_at_iso": None,
    "contests": [],
}


def clear_upcoming_contests_cache() -> None:
    _upcoming_contests_cache["fetched_at_mono"] = None
    _upcoming_contests_cache["fetched_at_iso"] = None
    _upcoming_contests_cache["contests"] = []


def build_google_calendar_url(
    *,
    title: str,
    start_dt: datetime,
    end_dt: datetime,
    contest_url: str,
    contest_type: str,
) -> str:
    fmt = "%Y%m%dT%H%M%SZ"
    dates = f"{start_dt.astimezone(timezone.utc).strftime(fmt)}/{end_dt.astimezone(timezone.utc).strftime(fmt)}"
    details = f"Codeforces {contest_type} Contest\nContest link: {contest_url}"
    query = urlencode(
        {
            "action": "TEMPLATE",
            "text": title,
            "dates": dates,
            "details": details,
            "location": contest_url,
        }
    )
    return f"https://calendar.google.com/calendar/render?{query}"


def get_upcoming_contests(
    cf_client: CodeforcesClient | None = None,
    *,
    force: bool = False,
    limit: int = 10,
    now: datetime | None = None,
) -> dict[str, Any]:
    now_mono = time.monotonic()
    cached_mono = _upcoming_contests_cache["fetched_at_mono"]
    if (
        not force
        and cached_mono is not None
        and (now_mono - cached_mono) < _UPCOMING_CONTESTS_TTL_SECONDS
    ):
        return {
            "contests": list(_upcoming_contests_cache["contests"][:limit]),
            "cached": True,
            "fetched_at": _upcoming_contests_cache["fetched_at_iso"],
        }

    client = cf_client or CodeforcesClient()
    raw_contests = client.fetch_contest_list(gym=False)
    current_time = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    fetched_at_iso = _iso_utc(current_time)

    upcoming: list[dict[str, Any]] = []
    for raw in raw_contests:
        phase = str(raw.get("phase") or "")
        if phase not in ("BEFORE", "CODING"):
            continue
        contest_id = raw.get("id")
        start_ts = raw.get("startTimeSeconds")
        duration_sec = raw.get("durationSeconds")
        if not isinstance(contest_id, int) or not isinstance(start_ts, int) or not isinstance(duration_sec, int):
            continue

        name = str(raw.get("name") or f"Codeforces Contest #{contest_id}").strip()
        contest_type = str(raw.get("type") or "CF")
        start_dt = datetime.fromtimestamp(start_ts, tz=timezone.utc)
        end_dt = start_dt + timedelta(seconds=duration_sec)
        contest_url = f"https://codeforces.com/contests/{contest_id}"
        rel_sec = raw.get("relativeTimeSeconds")
        rel_val = int(rel_sec) if isinstance(rel_sec, int) else int((current_time - start_dt).total_seconds())

        upcoming.append(
            {
                "id": contest_id,
                "name": name,
                "contest_type": contest_type,
                "phase": phase,
                "duration_seconds": duration_sec,
                "start_time_seconds": start_ts,
                "start_time_iso": _iso_utc(start_dt),
                "end_time_iso": _iso_utc(end_dt),
                "relative_time_seconds": rel_val,
                "url": contest_url,
                "google_calendar_url": build_google_calendar_url(
                    title=name,
                    start_dt=start_dt,
                    end_dt=end_dt,
                    contest_url=contest_url,
                    contest_type=contest_type,
                ),
            }
        )

    upcoming.sort(key=lambda c: (0 if c["phase"] == "CODING" else 1, c["start_time_seconds"], c["id"]))

    _upcoming_contests_cache["fetched_at_mono"] = now_mono
    _upcoming_contests_cache["fetched_at_iso"] = fetched_at_iso
    _upcoming_contests_cache["contests"] = upcoming

    return {
        "contests": list(upcoming[:limit]),
        "cached": False,
        "fetched_at": fetched_at_iso,
    }


def sync_handle(
    conn: sqlite3.Connection,
    handle: str,
    cf_client: CodeforcesClient | None = None,
    *,
    now: datetime | None = None,
    cooldown_seconds: float | None = None,
    page_size: int = 100,
    max_pages: int = 5,
) -> SyncSummary:
    clean_handle = handle.strip()
    if not clean_handle:
        raise SyncError("Codeforces handle is required.", status_code=422)

    current_time = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    now_iso = _iso_utc(current_time)
    effective_cooldown = (
        get_sync_cooldown_seconds() if cooldown_seconds is None else cooldown_seconds
    )

    latest_state_row = conn.execute(
        """
        SELECT handle, current_rating, last_submission_id, daily_review_cap, last_synced_at
        FROM sync_state
        WHERE handle != '_local'
        ORDER BY last_synced_at DESC
        LIMIT 1
        """
    ).fetchone()

    local_cap_row = conn.execute(
        "SELECT daily_review_cap FROM sync_state WHERE handle = '_local'"
    ).fetchone()
    preserved_daily_cap = (
        int(latest_state_row["daily_review_cap"])
        if latest_state_row is not None
        else (int(local_cap_row["daily_review_cap"]) if local_cap_row is not None else 3)
    )

    switching_handle = (
        latest_state_row is not None
        and latest_state_row["handle"].lower() != clean_handle.lower()
    )

    state_row = (
        None
        if switching_handle
        else conn.execute(
            "SELECT handle, current_rating, last_submission_id, last_synced_at FROM sync_state WHERE LOWER(handle) = LOWER(?)",
            (clean_handle,),
        ).fetchone()
    )

    if state_row is not None and state_row["last_synced_at"] and effective_cooldown > 0:
        last_synced = _parse_iso_utc(state_row["last_synced_at"])
        elapsed = (current_time - last_synced).total_seconds()
        if elapsed < effective_cooldown:
            retry_after = max(1, int(effective_cooldown - elapsed + 0.999))
            raise SyncCooldownError(retry_after)

    last_submission_id = int(state_row["last_submission_id"]) if state_row is not None else 0
    client = cf_client or CodeforcesClient()

    current_rating = client.fetch_user_rating(clean_handle)

    fetched_new_raw: list[dict[str, Any]] = []
    max_seen_submission_id = last_submission_id

    for page_idx in range(max_pages):
        from_index = page_idx * page_size + 1
        page = client.fetch_user_status_page(clean_handle, from_index=from_index, count=page_size)
        if not page:
            break

        reached_checkpoint = False
        for sub in page:
            sub_id = sub.get("id")
            if not isinstance(sub_id, int):
                continue
            if sub_id <= last_submission_id:
                reached_checkpoint = True
                break
            if sub_id > max_seen_submission_id:
                max_seen_submission_id = sub_id
            fetched_new_raw.append(sub)

        if reached_checkpoint or len(page) < page_size:
            break

    # Only clear previous handle's synced data after Codeforces API calls succeed.
    if switching_handle:
        conn.execute("DELETE FROM sync_state WHERE LOWER(handle) != LOWER(?)", (clean_handle,))
        conn.execute("DELETE FROM cf_submissions WHERE LOWER(handle) != LOWER(?)", (clean_handle,))
        conn.execute("DELETE FROM upsolve_items WHERE source IN ('auto_contest', 'auto_practice')")
        conn.execute(
            """
            DELETE FROM problems
            WHERE id NOT IN (SELECT problem_id FROM upsolve_items)
              AND id NOT IN (SELECT problem_id FROM cf_submissions)
            """
        )

    new_submissions = 0
    updated_ratings = 0
    affected_problem_ids: set[int] = set()
    new_ac_by_problem: dict[int, str] = {}

    for sub in fetched_new_raw:
        author = sub.get("author") or {}
        participant_type = author.get("participantType")
        if participant_type not in ALLOWED_PARTICIPANT_TYPES:
            continue

        problem = sub.get("problem") or {}
        contest_id = problem.get("contestId")
        problem_index = problem.get("index")
        if not isinstance(contest_id, int) or contest_id <= 0 or not isinstance(problem_index, str):
            continue

        normalized_index = problem_index.strip().upper()
        if not normalized_index:
            continue

        problem_code = f"{contest_id}{normalized_index}"
        problem_name = str(problem.get("name") or f"Problem {problem_code}").strip()
        raw_rating = problem.get("rating")
        problem_rating = int(raw_rating) if isinstance(raw_rating, int) else None
        canonical_url = f"https://codeforces.com/contest/{contest_id}/problem/{normalized_index}"
        external_id = f"cf:{contest_id}:{normalized_index}"

        existing_problem = conn.execute(
            "SELECT id, name, rating FROM problems WHERE platform = 'codeforces' AND (external_id = ? OR (contest_id = ? AND problem_index = ?))",
            (external_id, contest_id, normalized_index),
        ).fetchone()

        if existing_problem is None:
            cursor = conn.execute(
                """
                INSERT INTO problems (platform, external_id, contest_id, problem_index, name, rating, url)
                VALUES ('codeforces', ?, ?, ?, ?, ?, ?)
                """,
                (external_id, contest_id, normalized_index, problem_name, problem_rating, canonical_url),
            )
            problem_id = int(cursor.lastrowid)
        else:
            problem_id = int(existing_problem["id"])
            if existing_problem["rating"] is None and problem_rating is not None:
                conn.execute(
                    "UPDATE problems SET rating = ? WHERE id = ?",
                    (problem_rating, problem_id),
                )
                updated_ratings += 1
            if (
                existing_problem["name"] == f"Problem {problem_code}"
                and problem_name != f"Problem {problem_code}"
            ):
                conn.execute(
                    "UPDATE problems SET name = ? WHERE id = ?",
                    (problem_name, problem_id),
                )

        raw_tags = problem.get("tags") or []
        for tag in raw_tags:
            if isinstance(tag, str) and tag.strip():
                conn.execute(
                    "INSERT OR IGNORE INTO problem_tags (problem_id, tag) VALUES (?, ?)",
                    (problem_id, tag.strip()),
                )

        sub_id = int(sub["id"])
        verdict = sub.get("verdict")
        language = sub.get("programmingLanguage")
        time_ms = sub.get("timeConsumedMillis")
        memory_bytes = sub.get("memoryConsumedBytes")
        relative_time_raw = sub.get("relativeTimeSeconds")
        relative_time_seconds = (
            int(relative_time_raw) if isinstance(relative_time_raw, int) else None
        )
        passed_test_raw = sub.get("passedTestCount")
        passed_test_count = (
            int(passed_test_raw) if isinstance(passed_test_raw, int) else None
        )
        creation_ts = sub.get("creationTimeSeconds")
        submitted_at = (
            _epoch_to_iso_utc(int(creation_ts)) if isinstance(creation_ts, int) else now_iso
        )

        sub_cursor = conn.execute(
            """
            INSERT OR IGNORE INTO cf_submissions (
                submission_id,
                problem_id,
                handle,
                verdict,
                participant_type,
                programming_language,
                time_consumed_ms,
                memory_consumed_bytes,
                relative_time_seconds,
                passed_test_count,
                submitted_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                sub_id,
                problem_id,
                clean_handle,
                verdict,
                participant_type,
                language,
                time_ms,
                memory_bytes,
                relative_time_seconds,
                passed_test_count,
                submitted_at,
            ),
        )
        if sub_cursor.rowcount == 1:
            new_submissions += 1

        affected_problem_ids.add(problem_id)

        if verdict == "OK":
            prev_ac = new_ac_by_problem.get(problem_id)
            if prev_ac is None or submitted_at < prev_ac:
                new_ac_by_problem[problem_id] = submitted_at

    new_upsolve_items = 0
    newly_ac_count = 0

    for problem_id in affected_problem_ids:
        subs = conn.execute(
            """
            SELECT verdict, participant_type, submitted_at
            FROM cf_submissions
            WHERE problem_id = ? AND handle = ?
            ORDER BY submitted_at ASC
            """,
            (problem_id, clean_handle),
        ).fetchall()

        has_any_ok = any(row["verdict"] == "OK" for row in subs)
        contest_subs = [row for row in subs if row["participant_type"] in CONTEST_PARTICIPANT_TYPES]
        practice_subs = [
            row for row in subs if row["participant_type"] in PRACTICE_PARTICIPANT_TYPES
        ]

        existing_item = conn.execute(
            "SELECT id, source, status, first_ac_at, contest_attempted_at FROM upsolve_items WHERE problem_id = ?",
            (problem_id,),
        ).fetchone()

        if existing_item is not None:
            if (
                existing_item["status"] in ("to_upsolve", "reviewing")
                and existing_item["first_ac_at"] is None
                and problem_id in new_ac_by_problem
            ):
                conn.execute(
                    """
                    UPDATE upsolve_items
                    SET first_ac_at = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (new_ac_by_problem[problem_id], now_iso, existing_item["id"]),
                )
                newly_ac_count += 1

            if (
                existing_item["source"] == "auto_practice"
                and contest_subs
                and not has_any_ok
            ):
                conn.execute(
                    """
                    UPDATE upsolve_items
                    SET source = 'auto_contest',
                        contest_attempted_at = COALESCE(contest_attempted_at, ?),
                        updated_at = ?
                    WHERE id = ?
                    """,
                    (contest_subs[0]["submitted_at"], now_iso, existing_item["id"]),
                )
            continue

        if has_any_ok:
            continue

        if contest_subs:
            conn.execute(
                """
                INSERT INTO upsolve_items (
                    problem_id,
                    source,
                    status,
                    contest_attempted_at,
                    created_at,
                    updated_at
                )
                VALUES (?, 'auto_contest', 'to_upsolve', ?, ?, ?)
                """,
                (problem_id, contest_subs[0]["submitted_at"], now_iso, now_iso),
            )
            new_upsolve_items += 1
        elif practice_subs:
            conn.execute(
                """
                INSERT INTO upsolve_items (
                    problem_id,
                    source,
                    status,
                    created_at,
                    updated_at
                )
                VALUES (?, 'auto_practice', 'to_upsolve', ?, ?)
                """,
                (problem_id, now_iso, now_iso),
            )
            new_upsolve_items += 1

    conn.execute("DELETE FROM sync_state WHERE handle = '_local'")
    conn.execute(
        """
        INSERT INTO sync_state (handle, current_rating, last_submission_id, daily_review_cap, last_synced_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(handle) DO UPDATE SET
            current_rating = excluded.current_rating,
            last_submission_id = MAX(sync_state.last_submission_id, excluded.last_submission_id),
            last_synced_at = excluded.last_synced_at
        """,
        (clean_handle, current_rating, max_seen_submission_id, preserved_daily_cap, now_iso),
    )
    conn.commit()

    return SyncSummary(
        handle=clean_handle,
        current_rating=current_rating,
        last_submission_id=max_seen_submission_id,
        last_synced_at=now_iso,
        fetched_submissions=len(fetched_new_raw),
        new_submissions=new_submissions,
        new_upsolve_items=new_upsolve_items,
        updated_ratings=updated_ratings,
        newly_ac_count=newly_ac_count,
    )


def backfill_submission_diagnostics(
    conn: sqlite3.Connection,
    handle: str | None = None,
    cf_client: CodeforcesClient | None = None,
    *,
    page_size: int = 100,
    max_pages: int = 10,
) -> dict[str, Any]:
    """Backfill NULL relative_time_seconds and passed_test_count on existing cf_submissions."""
    target_handle = handle.strip() if handle and handle.strip() else None
    if target_handle is None:
        state_row = conn.execute(
            """
            SELECT handle FROM sync_state
            WHERE handle != '_local'
            ORDER BY last_synced_at DESC
            LIMIT 1
            """
        ).fetchone()
        if state_row is None:
            raise SyncError("No synced handle found. Run Sync Now first.", status_code=400)
        target_handle = str(state_row["handle"])

    client = cf_client or CodeforcesClient()
    updated_count = 0
    fetched_count = 0

    for page_idx in range(max_pages):
        from_index = page_idx * page_size + 1
        page = client.fetch_user_status_page(target_handle, from_index=from_index, count=page_size)
        if not page:
            break
        fetched_count += len(page)

        updates: list[tuple[int | None, int | None, int]] = []
        for sub in page:
            sub_id = sub.get("id")
            if not isinstance(sub_id, int):
                continue
            rel = sub.get("relativeTimeSeconds")
            rel_val = int(rel) if isinstance(rel, int) else None
            ptc = sub.get("passedTestCount")
            ptc_val = int(ptc) if isinstance(ptc, int) else None
            if rel_val is not None or ptc_val is not None:
                updates.append((rel_val, ptc_val, sub_id))

        if updates:
            cursor = conn.executemany(
                """
                UPDATE cf_submissions
                SET relative_time_seconds = COALESCE(relative_time_seconds, ?),
                    passed_test_count = COALESCE(passed_test_count, ?)
                WHERE submission_id = ?
                  AND (relative_time_seconds IS NULL OR passed_test_count IS NULL)
                """,
                updates,
            )
            if cursor.rowcount and cursor.rowcount > 0:
                updated_count += int(cursor.rowcount)

        if len(page) < page_size:
            break

    conn.commit()
    return {
        "handle": target_handle,
        "fetched_submissions": fetched_count,
        "updated_submissions": updated_count,
    }
