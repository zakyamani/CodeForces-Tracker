from __future__ import annotations

import json
import math
import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Any

from .catalog import compute_diagnostics

RATING_BAND_LABELS = {
    "lt_1200": "<1200",
    "1200_1399": "1200–1399",
    "1400_1599": "1400–1599",
    "1600_1799": "1600–1799",
    "1800_1999": "1800–1999",
    "gte_2000": "2000+",
    "unrated": "Unrated",
}


def _iso_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _rating_band(rating: int | None) -> str:
    if rating is None:
        return "unrated"
    if rating < 1200:
        return "lt_1200"
    if rating < 1400:
        return "1200_1399"
    if rating < 1600:
        return "1400_1599"
    if rating < 1800:
        return "1600_1799"
    if rating < 2000:
        return "1800_1999"
    return "gte_2000"


def _load_submission_weakness_map(
    conn: sqlite3.Connection,
) -> dict[tuple[str, str], dict[str, Any]]:
    """Compute W_sub per (tag, rating_band) directly from pre-AC cf_submissions."""
    rows = conn.execute(
        """
        WITH scoped_subs AS (
            SELECT submission_id, problem_id, verdict
            FROM cf_submissions
            WHERE verdict IN (
                'OK',
                'WRONG_ANSWER',
                'CHALLENGED',
                'TIME_LIMIT_EXCEEDED',
                'IDLENESS_LIMIT_EXCEEDED',
                'RUNTIME_ERROR',
                'MEMORY_LIMIT_EXCEEDED'
            )
        ),
        problem_first_ac AS (
            SELECT problem_id, MIN(CASE WHEN verdict = 'OK' THEN submission_id END) AS ac_id
            FROM scoped_subs
            GROUP BY problem_id
        ),
        pre_ac_subs AS (
            SELECT
                s.problem_id,
                s.verdict,
                CASE WHEN f.ac_id IS NOT NULL THEN 1 ELSE 0 END AS is_solved
            FROM scoped_subs s
            JOIN problem_first_ac f ON f.problem_id = s.problem_id
            WHERE f.ac_id IS NULL OR s.submission_id <= f.ac_id
        ),
        problem_stats AS (
            SELECT
                problem_id,
                MAX(is_solved) AS is_solved,
                SUM(CASE WHEN verdict IN ('WRONG_ANSWER', 'CHALLENGED') THEN 1 ELSE 0 END) AS wa_cnt,
                SUM(CASE WHEN verdict IN ('TIME_LIMIT_EXCEEDED', 'IDLENESS_LIMIT_EXCEEDED') THEN 1 ELSE 0 END) AS tle_cnt,
                SUM(CASE WHEN verdict = 'RUNTIME_ERROR' THEN 1 ELSE 0 END) AS re_cnt,
                SUM(CASE WHEN verdict = 'MEMORY_LIMIT_EXCEEDED' THEN 1 ELSE 0 END) AS mle_cnt
            FROM pre_ac_subs
            GROUP BY problem_id
        ),
        problem_scored AS (
            SELECT
                ps.*,
                MIN(1.0, (1.0 * ps.wa_cnt + 1.2 * ps.tle_cnt + 1.1 * ps.re_cnt + 1.2 * ps.mle_cnt) / 5.0) AS err_score,
                CASE
                    WHEN p.rating IS NULL THEN 'unrated'
                    WHEN p.rating < 1200 THEN 'lt_1200'
                    WHEN p.rating < 1400 THEN '1200_1399'
                    WHEN p.rating < 1600 THEN '1400_1599'
                    WHEN p.rating < 1800 THEN '1600_1799'
                    WHEN p.rating < 2000 THEN '1800_1999'
                    ELSE 'gte_2000'
                END AS rating_band
            FROM problem_stats ps
            JOIN problems p ON p.id = ps.problem_id
        ),
        global_prior AS (
            SELECT
                COALESCE(AVG(1.0 - is_solved), 0.25) AS u0,
                COALESCE(AVG(err_score), 0.30) AS e0
            FROM problem_scored
        ),
        cell_stats AS (
            SELECT
                pt.tag,
                p.rating_band,
                COUNT(DISTINCT p.problem_id) AS attempted,
                SUM(p.is_solved) AS solved,
                SUM(1 - p.is_solved) AS unsolved,
                SUM(p.wa_cnt) AS wa_cnt,
                SUM(p.tle_cnt) AS tle_cnt,
                SUM(p.re_cnt) AS re_cnt,
                SUM(p.mle_cnt) AS mle_cnt,
                SUM(p.err_score) AS sum_err
            FROM problem_scored p
            JOIN problem_tags pt ON pt.problem_id = p.problem_id
            GROUP BY pt.tag, p.rating_band
        )
        SELECT
            c.*,
            ROUND(
                100.0 * (
                    0.55 * ((c.unsolved + 2.0 * g.u0) / (c.attempted + 2.0))
                    + 0.45 * ((c.sum_err + 2.0 * g.e0) / (c.attempted + 2.0))
                ),
                1
            ) AS weakness_score
        FROM cell_stats c
        CROSS JOIN global_prior g
        """
    ).fetchall()

    result: dict[tuple[str, str], dict[str, Any]] = {}
    for row in rows:
        key = (str(row["tag"]), str(row["rating_band"]))
        result[key] = {
            "weakness_score": float(row["weakness_score"]),
            "solved": int(row["solved"]),
            "attempted": int(row["attempted"]),
            "wa_cnt": int(row["wa_cnt"]),
            "tle_cnt": int(row["tle_cnt"]),
            "re_cnt": int(row["re_cnt"]),
            "mle_cnt": int(row["mle_cnt"]),
        }
    return result


def _get_rating_context(conn: sqlite3.Connection) -> tuple[int, int]:
    row = conn.execute(
        """
        SELECT current_rating, target_rating
        FROM sync_state
        ORDER BY CASE WHEN handle = '_local' THEN 1 ELSE 0 END ASC, last_synced_at DESC
        LIMIT 1
        """
    ).fetchone()
    current = 1400
    target = 1600
    if row is not None:
        if row["current_rating"] is not None:
            current = int(row["current_rating"])
        if row["target_rating"] is not None:
            target = int(row["target_rating"])
    rating_base = max(800, (current // 100) * 100)
    return rating_base, max(800, target)


def _excluded_problem_keys(conn: sqlite3.Connection, now_iso: str) -> set[tuple[int, str]]:
    excluded: set[tuple[int, str]] = set()

    # 1) Already AC in cf_submissions
    ac_rows = conn.execute(
        """
        SELECT DISTINCT p.contest_id, UPPER(p.problem_index) AS idx
        FROM cf_submissions s
        JOIN problems p ON p.id = s.problem_id
        WHERE s.verdict = 'OK'
          AND p.contest_id IS NOT NULL
          AND p.problem_index IS NOT NULL
        """
    ).fetchall()
    for r in ac_rows:
        excluded.add((int(r["contest_id"]), str(r["idx"])))

    # 2) Already in upsolve_items
    item_rows = conn.execute(
        """
        SELECT DISTINCT p.contest_id, UPPER(p.problem_index) AS idx
        FROM upsolve_items u
        JOIN problems p ON p.id = u.problem_id
        WHERE p.contest_id IS NOT NULL
          AND p.problem_index IS NOT NULL
        """
    ).fetchall()
    for r in item_rows:
        excluded.add((int(r["contest_id"]), str(r["idx"])))

    # 3) Skipped, accepted, or actively snoozed recommendations
    rec_rows = conn.execute(
        """
        SELECT contest_id, UPPER(problem_index) AS idx
        FROM recommendations
        WHERE status IN ('skipped', 'accepted', 'completed')
           OR (status = 'snoozed' AND snooze_until IS NOT NULL AND snooze_until > ?)
        """,
        (now_iso,),
    ).fetchall()
    for r in rec_rows:
        excluded.add((int(r["contest_id"]), str(r["idx"])))

    return excluded


def _load_recent_suggested_tags(conn: sqlite3.Connection) -> set[str]:
    rows = conn.execute(
        """
        SELECT ct.tag
        FROM recommendations r
        JOIN cf_catalog_tags ct
          ON ct.contest_id = r.contest_id
         AND UPPER(ct.problem_index) = UPPER(r.problem_index)
        WHERE r.status = 'suggested'
        """
    ).fetchall()
    return {str(r["tag"]) for r in rows}


def _build_reasons(
    mode: str,
    candidate_rating: int,
    target_rating: int,
    tags: list[str],
    weak_map: dict[tuple[str, str], dict[str, Any]],
    gap_map: dict[str, dict[str, Any]],
) -> list[str]:
    reasons: list[str] = []
    band = _rating_band(candidate_rating)
    band_label = RATING_BAND_LABELS.get(band, band)

    # Pick strongest matching weakness tag reason
    best_weak: tuple[float, str, dict[str, Any]] | None = None
    for t in tags:
        info = weak_map.get((t, band))
        if info is None:
            continue
        if best_weak is None or info["weakness_score"] > best_weak[0]:
            best_weak = (info["weakness_score"], t, info)

    if best_weak is not None:
        _w_score, tag, info = best_weak
        verdict_parts: list[str] = []
        if info["wa_cnt"] > 0:
            verdict_parts.append(f"WA ({info['wa_cnt']}x)")
        if info["tle_cnt"] > 0:
            verdict_parts.append(f"TLE ({info['tle_cnt']}x)")
        if info["re_cnt"] > 0:
            verdict_parts.append(f"RE ({info['re_cnt']}x)")
        if info["mle_cnt"] > 0:
            verdict_parts.append(f"MLE ({info['mle_cnt']}x)")
        verdict_str = ", ".join(verdict_parts) if verdict_parts else "low attempt volume"
        reasons.append(
            f"Weak in {tag} {band_label}: {info['solved']}/{info['attempted']} solved, {verdict_str}."
        )

    best_gap: tuple[float, str, dict[str, Any]] | None = None
    for t in tags:
        g = gap_map.get(t)
        if g is not None and (best_gap is None or g["coverage_gap"] > best_gap[0]):
            best_gap = (g["coverage_gap"], t, g)
    if best_gap is not None and (mode == "stretch" or not reasons):
        _g_val, tag, g = best_gap
        reasons.append(
            f"Coverage gap in {tag}: only {g['ac_count']}/{g['target_count']} AC in target band."
        )

    if mode == "speed_drill":
        reasons.append(
            f"Speed & cleanliness drill at rating {candidate_rating} (slightly below or at {target_rating})."
        )
    elif mode == "stretch":
        reasons.append(f"Stretch problem at rating {candidate_rating} to close blind spots.")
    else:
        reasons.append(f"Rating fit: {candidate_rating} vs your current band around {target_rating}.")

    return reasons


def pick_top_diverse(
    candidates: list[dict[str, Any]],
    count: int,
    already_used_tags: set[str],
    already_used_keys: set[tuple[int, str]],
) -> list[dict[str, Any]]:
    picked: list[dict[str, Any]] = []
    remaining = sorted(candidates, key=lambda c: (-c["score"], -c["solved_count"]))

    while len(picked) < count and remaining:
        # Prefer candidates whose primary tag is not already used
        chosen_idx = None
        for idx, cand in enumerate(remaining):
            key = (cand["contest_id"], cand["problem_index"])
            if key in already_used_keys:
                continue
            cand_tags = set(cand["tags"])
            if not (cand_tags & already_used_tags):
                chosen_idx = idx
                break
        if chosen_idx is None:
            for idx, cand in enumerate(remaining):
                key = (cand["contest_id"], cand["problem_index"])
                if key not in already_used_keys:
                    chosen_idx = idx
                    break
        if chosen_idx is None:
            break

        chosen = remaining.pop(chosen_idx)
        picked.append(chosen)
        already_used_keys.add((chosen["contest_id"], chosen["problem_index"]))
        if chosen["tags"]:
            already_used_tags.add(chosen["tags"][0])

    return picked


def _score_candidates_for_mode(
    conn: sqlite3.Connection,
    mode: str,
    min_rating: int,
    max_rating: int,
    target_rating: int,
    excluded: set[tuple[int, str]],
    weak_map: dict[tuple[str, str], dict[str, Any]],
    gap_map: dict[str, dict[str, Any]],
    repeat_tags: set[str],
) -> list[dict[str, Any]]:
    rows = conn.execute(
        """
        SELECT contest_id, problem_index, name, rating, solved_count, url
        FROM cf_catalog_problems
        WHERE rating IS NOT NULL
          AND rating >= ?
          AND rating <= ?
        ORDER BY solved_count DESC
        LIMIT 250
        """,
        (min_rating, max_rating),
    ).fetchall()

    if not rows:
        return []

    max_solved = max((int(r["solved_count"]) for r in rows), default=1) or 1

    # Batch-fetch tags for candidate problems
    keys = [(int(r["contest_id"]), str(r["problem_index"]).upper()) for r in rows]
    cids = list({k[0] for k in keys})
    tags_map: dict[tuple[int, str], list[str]] = {}
    if cids:
        placeholders = ",".join("?" for _ in cids)
        tag_rows = conn.execute(
            f"""
            SELECT contest_id, UPPER(problem_index) AS idx, tag
            FROM cf_catalog_tags
            WHERE contest_id IN ({placeholders})
            """,
            cids,
        ).fetchall()
        for tr in tag_rows:
            tkey = (int(tr["contest_id"]), str(tr["idx"]))
            tags_map.setdefault(tkey, []).append(str(tr["tag"]))

    w_weak = 0.25 if mode == "stretch" else 0.40
    w_gap = 0.35 if mode == "stretch" else 0.20
    w_fit = 0.25
    w_qual = 0.15

    candidates: list[dict[str, Any]] = []
    for row in rows:
        cid = int(row["contest_id"])
        idx = str(row["problem_index"]).upper()
        if (cid, idx) in excluded:
            continue
        rating = int(row["rating"])
        solved_count = int(row["solved_count"])
        tags = sorted(tags_map.get((cid, idx), []))
        band = _rating_band(rating)

        # Weak(p): max normalized W_sub across tags in this band (or 0.25 neutral fallback)
        weak_vals = [weak_map[(t, band)]["weakness_score"] / 100.0 for t in tags if (t, band) in weak_map]
        weak_score = max(weak_vals) if weak_vals else 0.25

        if mode == "speed_drill":
            # Favor tags with higher WA/TLE counts
            err_hits = sum(
                weak_map[(t, band)]["wa_cnt"] + weak_map[(t, band)]["tle_cnt"]
                for t in tags
                if (t, band) in weak_map
            )
            weak_score = min(1.0, weak_score + min(0.35, err_hits * 0.03))

        # Fit(p): closeness to target_rating within window
        fit_score = max(0.0, 1.0 - abs(rating - target_rating) / 400.0)

        # Gap(p): max coverage gap across tags
        gap_vals = [gap_map[t]["coverage_gap"] for t in tags if t in gap_map]
        gap_score = min(1.0, max(gap_vals) * 4.0) if gap_vals else 0.0

        # Quality(p): log-normalized solved_count
        quality_score = math.log1p(solved_count) / math.log1p(max_solved) if max_solved > 0 else 0.0

        repeat_penalty = 0.12 if any(t in repeat_tags for t in tags) else 0.0

        total_score = round(
            100.0
            * max(
                0.0,
                w_weak * weak_score
                + w_fit * fit_score
                + w_gap * gap_score
                + w_qual * quality_score
                - repeat_penalty,
            ),
            1,
        )

        reasons = _build_reasons(mode, rating, target_rating, tags, weak_map, gap_map)
        candidates.append(
            {
                "contest_id": cid,
                "problem_index": idx,
                "name": str(row["name"]),
                "rating": rating,
                "solved_count": solved_count,
                "url": str(row["url"]),
                "mode": mode,
                "score": total_score,
                "reasons": reasons,
                "tags": tags,
            }
        )
    return candidates


def _fetch_recommendation_by_id(
    conn: sqlite3.Connection, rec_id: int
) -> dict[str, Any]:
    row = conn.execute(
        """
        SELECT
            r.id, r.contest_id, r.problem_index, r.mode, r.score, r.reasons_json,
            r.status, r.skip_reason, r.snooze_until, r.created_at,
            c.name, c.rating, c.solved_count, c.url
        FROM recommendations r
        JOIN cf_catalog_problems c
          ON c.contest_id = r.contest_id
         AND UPPER(c.problem_index) = UPPER(r.problem_index)
        WHERE r.id = ?
        """,
        (rec_id,),
    ).fetchone()
    tag_rows = conn.execute(
        """
        SELECT tag FROM cf_catalog_tags
        WHERE contest_id = ? AND UPPER(problem_index) = UPPER(?)
        ORDER BY tag ASC
        """,
        (row["contest_id"], row["problem_index"]),
    ).fetchall()
    return {
        "id": int(row["id"]),
        "contest_id": int(row["contest_id"]),
        "problem_index": str(row["problem_index"]).upper(),
        "code": f"{row['contest_id']}{str(row['problem_index']).upper()}",
        "name": str(row["name"]),
        "rating": row["rating"],
        "solved_count": int(row["solved_count"]),
        "url": str(row["url"]),
        "mode": str(row["mode"]),
        "score": float(row["score"]),
        "reasons": json.loads(row["reasons_json"] or "[]"),
        "tags": [str(t["tag"]) for t in tag_rows],
        "status": str(row["status"]),
        "skip_reason": row["skip_reason"],
        "snooze_until": row["snooze_until"],
        "created_at": str(row["created_at"]),
    }


def list_recommendations(conn: sqlite3.Connection) -> dict[str, Any]:
    rating_base, target_rating = _get_rating_context(conn)
    catalog_count = int(
        conn.execute("SELECT COUNT(*) AS cnt FROM cf_catalog_problems").fetchone()["cnt"]
    )
    rows = conn.execute(
        """
        SELECT id FROM recommendations
        WHERE status IN ('suggested', 'accepted')
        ORDER BY
            CASE mode
                WHEN 'weakness_attack' THEN 0
                WHEN 'speed_drill' THEN 1
                WHEN 'stretch' THEN 2
                ELSE 3
            END ASC,
            score DESC,
            id DESC
        """
    ).fetchall()
    items = [_fetch_recommendation_by_id(conn, int(r["id"])) for r in rows]
    return {
        "rating_base": rating_base,
        "target_rating": target_rating,
        "catalog_count": catalog_count,
        "items": items,
    }


def generate_daily_recommendations(
    conn: sqlite3.Connection,
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    current_time = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    now_iso = _iso_utc(current_time)

    # Clear previously suggested (unacted) rows so regenerating yields a fresh 4-slot recipe
    conn.execute("DELETE FROM recommendations WHERE status = 'suggested'")

    rating_base, target_rating = _get_rating_context(conn)
    excluded = _excluded_problem_keys(conn, now_iso)
    weak_map = _load_submission_weakness_map(conn)
    diag = compute_diagnostics(conn, now=current_time)
    gap_map = {g["tag"]: g for g in diag["coverage_gaps"]}

    used_tags: set[str] = set()
    used_keys: set[tuple[int, str]] = set()
    created_ids: list[int] = []

    slot_specs = [
        ("weakness_attack", 2, rating_base, rating_base + 200, rating_base + 100),
        ("speed_drill", 1, max(800, rating_base - 200), rating_base, rating_base - 100),
        ("stretch", 1, rating_base + 100, rating_base + 300, rating_base + 200),
    ]

    for mode, count, min_r, max_r, t_r in slot_specs:
        cands = _score_candidates_for_mode(
            conn=conn,
            mode=mode,
            min_rating=min_r,
            max_rating=max_r,
            target_rating=t_r,
            excluded=excluded | used_keys,
            weak_map=weak_map,
            gap_map=gap_map,
            repeat_tags=used_tags,
        )
        chosen = pick_top_diverse(cands, count, used_tags, used_keys)
        for item in chosen:
            cur = conn.execute(
                """
                INSERT INTO recommendations (
                    contest_id, problem_index, mode, score, reasons_json, status, created_at
                )
                VALUES (?, ?, ?, ?, ?, 'suggested', ?)
                """,
                (
                    item["contest_id"],
                    item["problem_index"],
                    item["mode"],
                    item["score"],
                    json.dumps(item["reasons"]),
                    now_iso,
                ),
            )
            created_ids.append(int(cur.lastrowid))

    conn.commit()
    return list_recommendations(conn)


def act_on_recommendation(
    conn: sqlite3.Connection,
    rec_id: int,
    action: str,
    skip_reason: str | None = None,
    snooze_days: int = 7,
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    current_time = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    now_iso = _iso_utc(current_time)

    rec_row = conn.execute(
        "SELECT * FROM recommendations WHERE id = ?",
        (rec_id,),
    ).fetchone()
    if rec_row is None:
        raise LookupError("Recommendation not found.")

    cid = int(rec_row["contest_id"])
    idx = str(rec_row["problem_index"]).upper()
    mode = str(rec_row["mode"])

    added_item_id: int | None = None
    replacement: dict[str, Any] | None = None

    if action == "accept":
        cat_row = conn.execute(
            """
            SELECT name, rating, url
            FROM cf_catalog_problems
            WHERE contest_id = ? AND UPPER(problem_index) = ?
            """,
            (cid, idx),
        ).fetchone()
        external_id = f"cf:{cid}:{idx}"
        existing_prob = conn.execute(
            "SELECT id FROM problems WHERE platform = 'codeforces' AND external_id = ?",
            (external_id,),
        ).fetchone()
        if existing_prob is None:
            p_cur = conn.execute(
                """
                INSERT INTO problems (platform, external_id, contest_id, problem_index, name, rating, url)
                VALUES ('codeforces', ?, ?, ?, ?, ?, ?)
                """,
                (
                    external_id,
                    cid,
                    idx,
                    str(cat_row["name"]) if cat_row else f"Problem {cid}{idx}",
                    cat_row["rating"] if cat_row else None,
                    str(cat_row["url"]) if cat_row else f"https://codeforces.com/contest/{cid}/problem/{idx}",
                ),
            )
            problem_id = int(p_cur.lastrowid)
        else:
            problem_id = int(existing_prob["id"])

        cat_tags = conn.execute(
            "SELECT tag FROM cf_catalog_tags WHERE contest_id = ? AND UPPER(problem_index) = ?",
            (cid, idx),
        ).fetchall()
        if cat_tags:
            conn.executemany(
                "INSERT OR IGNORE INTO problem_tags (problem_id, tag) VALUES (?, ?)",
                [(problem_id, str(t["tag"])) for t in cat_tags],
            )

        existing_item = conn.execute(
            "SELECT id FROM upsolve_items WHERE problem_id = ?",
            (problem_id,),
        ).fetchone()
        if existing_item is None:
            i_cur = conn.execute(
                """
                INSERT INTO upsolve_items (problem_id, source, status, created_at, updated_at)
                VALUES (?, 'manual', 'to_upsolve', ?, ?)
                """,
                (problem_id, now_iso, now_iso),
            )
            added_item_id = int(i_cur.lastrowid)
        else:
            added_item_id = int(existing_item["id"])

        conn.execute(
            "UPDATE recommendations SET status = 'accepted', resolved_at = ? WHERE id = ?",
            (now_iso, rec_id),
        )
    elif action == "skip":
        conn.execute(
            "UPDATE recommendations SET status = 'skipped', skip_reason = ?, resolved_at = ? WHERE id = ?",
            (skip_reason or "manual_skip", now_iso, rec_id),
        )
    elif action == "snooze":
        snooze_until = _iso_utc(current_time + timedelta(days=snooze_days))
        conn.execute(
            "UPDATE recommendations SET status = 'snoozed', snooze_until = ?, resolved_at = ? WHERE id = ?",
            (snooze_until, now_iso, rec_id),
        )
    elif action == "reroll":
        conn.execute(
            "UPDATE recommendations SET status = 'skipped', skip_reason = 'reroll', resolved_at = ? WHERE id = ?",
            (now_iso, rec_id),
        )
        rating_base, _target = _get_rating_context(conn)
        excluded = _excluded_problem_keys(conn, now_iso)
        excluded.add((cid, idx))
        weak_map = _load_submission_weakness_map(conn)
        diag = compute_diagnostics(conn, now=current_time)
        gap_map = {g["tag"]: g for g in diag["coverage_gaps"]}
        used_tags = _load_recent_suggested_tags(conn)

        if mode == "speed_drill":
            min_r, max_r, t_r = max(800, rating_base - 200), rating_base, rating_base - 100
        elif mode == "stretch":
            min_r, max_r, t_r = rating_base + 100, rating_base + 300, rating_base + 200
        else:
            min_r, max_r, t_r = rating_base, rating_base + 200, rating_base + 100

        cands = _score_candidates_for_mode(
            conn=conn,
            mode=mode,
            min_rating=min_r,
            max_rating=max_r,
            target_rating=t_r,
            excluded=excluded,
            weak_map=weak_map,
            gap_map=gap_map,
            repeat_tags=used_tags,
        )
        picked = pick_top_diverse(cands, 1, used_tags, set())
        if picked:
            p = picked[0]
            new_cur = conn.execute(
                """
                INSERT INTO recommendations (
                    contest_id, problem_index, mode, score, reasons_json, status, created_at
                )
                VALUES (?, ?, ?, ?, ?, 'suggested', ?)
                """,
                (
                    p["contest_id"],
                    p["problem_index"],
                    p["mode"],
                    p["score"],
                    json.dumps(p["reasons"]),
                    now_iso,
                ),
            )
            replacement = _fetch_recommendation_by_id(conn, int(new_cur.lastrowid))

    conn.commit()
    return {
        "recommendation": _fetch_recommendation_by_id(conn, rec_id),
        "added_item_id": added_item_id,
        "replacement": replacement,
    }
