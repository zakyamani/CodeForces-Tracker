from __future__ import annotations

import sqlite3
from datetime import datetime, timedelta, timezone
from statistics import median
from typing import Any

from .cf_sync import CodeforcesClient, CONTEST_PARTICIPANT_TYPES, SyncError

CATALOG_TTL_HOURS = 24
SENTINEL_RELATIVE_TIME_SECONDS = 86_400  # Ignore >= 24h and PRACTICE sentinel (2147483647)

RATING_BAND_CASE_SQL = """
    CASE
        WHEN p.rating IS NULL THEN 'unrated'
        WHEN p.rating < 1200 THEN 'lt_1200'
        WHEN p.rating < 1400 THEN '1200_1399'
        WHEN p.rating < 1600 THEN '1400_1599'
        WHEN p.rating < 1800 THEN '1600_1799'
        WHEN p.rating < 2000 THEN '1800_1999'
        ELSE 'gte_2000'
    END
"""


def _iso_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _parse_iso_utc(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)


def enrich_problems_from_catalog(conn: sqlite3.Connection) -> int:
    """Fill NULL rating and missing tags on Codeforces problems from cf_catalog_*."""
    updated = 0
    rows = conn.execute(
        """
        SELECT p.id, p.contest_id, p.problem_index, p.rating, c.rating AS cat_rating
        FROM problems p
        JOIN cf_catalog_problems c
          ON c.contest_id = p.contest_id
         AND UPPER(c.problem_index) = UPPER(p.problem_index)
        WHERE p.platform = 'codeforces'
        """
    ).fetchall()

    for row in rows:
        pid = int(row["id"])
        cid = int(row["contest_id"])
        idx = str(row["problem_index"]).upper()
        if row["rating"] is None and row["cat_rating"] is not None:
            conn.execute(
                "UPDATE problems SET rating = ? WHERE id = ?",
                (int(row["cat_rating"]), pid),
            )
            updated += 1

        existing_tag_count = int(
            conn.execute(
                "SELECT COUNT(*) AS cnt FROM problem_tags WHERE problem_id = ?",
                (pid,),
            ).fetchone()["cnt"]
        )
        if existing_tag_count == 0:
            cat_tags = conn.execute(
                """
                SELECT tag FROM cf_catalog_tags
                WHERE contest_id = ? AND UPPER(problem_index) = ?
                """,
                (cid, idx),
            ).fetchall()
            if cat_tags:
                conn.executemany(
                    "INSERT OR IGNORE INTO problem_tags (problem_id, tag) VALUES (?, ?)",
                    [(pid, str(t["tag"])) for t in cat_tags],
                )
    return updated


def sync_catalog(
    conn: sqlite3.Connection,
    cf_client: CodeforcesClient | None = None,
    *,
    force: bool = False,
    now: datetime | None = None,
    ttl_hours: int = CATALOG_TTL_HOURS,
) -> dict[str, Any]:
    current_time = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    now_iso = _iso_utc(current_time)

    state_row = conn.execute(
        """
        SELECT handle, last_catalog_synced_at
        FROM sync_state
        WHERE last_catalog_synced_at IS NOT NULL
        ORDER BY last_catalog_synced_at DESC
        LIMIT 1
        """
    ).fetchone()

    cached_count = int(
        conn.execute("SELECT COUNT(*) AS cnt FROM cf_catalog_problems").fetchone()["cnt"]
    )
    cached_tags_count = int(
        conn.execute("SELECT COUNT(*) AS cnt FROM cf_catalog_tags").fetchone()["cnt"]
    )

    if not force and state_row is not None and cached_count > 0:
        last_synced = _parse_iso_utc(str(state_row["last_catalog_synced_at"]))
        if current_time - last_synced < timedelta(hours=ttl_hours):
            enriched = enrich_problems_from_catalog(conn)
            conn.commit()
            return {
                "status": "cached",
                "problems_cached": cached_count,
                "tags_cached": cached_tags_count,
                "enriched_problems": enriched,
                "last_catalog_synced_at": str(state_row["last_catalog_synced_at"]),
            }

    client = cf_client or CodeforcesClient()
    raw_result = client.fetch_problemset_problems()
    problems_list = raw_result.get("problems") or []
    stats_list = raw_result.get("problemStatistics") or []

    if not isinstance(problems_list, list):
        raise SyncError("Invalid problemset.problems payload from Codeforces.", 502)

    solved_map: dict[tuple[int, str], int] = {}
    for stat in stats_list:
        if not isinstance(stat, dict):
            continue
        cid = stat.get("contestId")
        idx = stat.get("index")
        sc = stat.get("solvedCount")
        if isinstance(cid, int) and isinstance(idx, str) and isinstance(sc, int):
            solved_map[(cid, idx.strip().upper())] = sc

    problem_rows: list[tuple[Any, ...]] = []
    tag_rows: list[tuple[int, str, str]] = []

    for prob in problems_list:
        if not isinstance(prob, dict):
            continue
        cid = prob.get("contestId")
        idx = prob.get("index")
        if not isinstance(cid, int) or cid <= 0 or not isinstance(idx, str):
            continue
        norm_idx = idx.strip().upper()
        if not norm_idx:
            continue
        name = str(prob.get("name") or f"Problem {cid}{norm_idx}").strip()
        raw_rating = prob.get("rating")
        rating = int(raw_rating) if isinstance(raw_rating, int) else None
        solved_count = solved_map.get((cid, norm_idx), 0)
        url = f"https://codeforces.com/contest/{cid}/problem/{norm_idx}"
        problem_rows.append((cid, norm_idx, name, rating, solved_count, url, now_iso))

        for tag in prob.get("tags") or []:
            if isinstance(tag, str) and tag.strip():
                tag_rows.append((cid, norm_idx, tag.strip()))

    conn.executemany(
        """
        INSERT INTO cf_catalog_problems (
            contest_id, problem_index, name, rating, solved_count, url, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(contest_id, problem_index) DO UPDATE SET
            name = excluded.name,
            rating = excluded.rating,
            solved_count = excluded.solved_count,
            url = excluded.url,
            updated_at = excluded.updated_at
        """,
        problem_rows,
    )
    if tag_rows:
        conn.executemany(
            """
            INSERT OR IGNORE INTO cf_catalog_tags (contest_id, problem_index, tag)
            VALUES (?, ?, ?)
            """,
            tag_rows,
        )

    enriched = enrich_problems_from_catalog(conn)

    # Record last_catalog_synced_at on active sync_state row (or _local if none exists yet)
    active_state = conn.execute(
        """
        SELECT handle FROM sync_state
        ORDER BY CASE WHEN handle = '_local' THEN 1 ELSE 0 END ASC, last_synced_at DESC
        LIMIT 1
        """
    ).fetchone()
    if active_state is not None:
        conn.execute(
            "UPDATE sync_state SET last_catalog_synced_at = ? WHERE handle = ?",
            (now_iso, active_state["handle"]),
        )
    else:
        conn.execute(
            """
            INSERT INTO sync_state (handle, last_catalog_synced_at)
            VALUES ('_local', ?)
            ON CONFLICT(handle) DO UPDATE SET
                last_catalog_synced_at = excluded.last_catalog_synced_at
            """,
            (now_iso,),
        )
    conn.commit()

    total_probs = int(
        conn.execute("SELECT COUNT(*) AS cnt FROM cf_catalog_problems").fetchone()["cnt"]
    )
    total_tags = int(
        conn.execute("SELECT COUNT(*) AS cnt FROM cf_catalog_tags").fetchone()["cnt"]
    )

    return {
        "status": "synced",
        "problems_cached": total_probs,
        "tags_cached": total_tags,
        "enriched_problems": enriched,
        "last_catalog_synced_at": now_iso,
    }


def compute_diagnostics(
    conn: sqlite3.Connection,
    *,
    handle: str | None = None,
    window_days: int | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    current_time = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    cutoff_iso = _iso_utc(current_time - timedelta(days=window_days)) if window_days else None
    clean_handle = handle.strip() if handle and handle.strip() else None

    state_row = conn.execute(
        """
        SELECT current_rating, target_rating, last_catalog_synced_at
        FROM sync_state
        ORDER BY CASE WHEN handle = '_local' THEN 1 ELSE 0 END ASC, last_synced_at DESC
        LIMIT 1
        """
    ).fetchone()

    rating_base = 1400
    last_catalog_synced_at: str | None = None
    if state_row is not None:
        if state_row["current_rating"] is not None:
            rating_base = int(state_row["current_rating"])
        elif state_row["target_rating"] is not None:
            rating_base = int(state_row["target_rating"]) - 200
        last_catalog_synced_at = state_row["last_catalog_synced_at"]
    rating_base = max(800, (rating_base // 100) * 100)
    rating_max = rating_base + 300

    # 1) passedTestCount distribution on WRONG_ANSWER + avg attempts before first AC
    wa_rows = conn.execute(
        """
        SELECT passed_test_count
        FROM cf_submissions
        WHERE verdict IN ('WRONG_ANSWER', 'CHALLENGED')
          AND passed_test_count IS NOT NULL
          AND (? IS NULL OR LOWER(handle) = LOWER(?))
          AND (? IS NULL OR submitted_at >= ?)
        """,
        (clean_handle, clean_handle, cutoff_iso, cutoff_iso),
    ).fetchall()

    b_test1 = 0
    b_early = 0
    b_mid = 0
    b_late = 0
    for row in wa_rows:
        passed = int(row["passed_test_count"])
        if passed <= 0:
            b_test1 += 1
        elif passed <= 4:
            b_early += 1
        elif passed <= 14:
            b_mid += 1
        else:
            b_late += 1

    attempt_rows = conn.execute(
        """
        WITH scoped AS (
            SELECT submission_id, problem_id, verdict
            FROM cf_submissions
            WHERE (? IS NULL OR LOWER(handle) = LOWER(?))
              AND (? IS NULL OR submitted_at >= ?)
              AND verdict NOT IN ('COMPILATION_ERROR', 'SKIPPED', 'TESTING')
        ),
        first_ac AS (
            SELECT problem_id, MIN(submission_id) AS ac_id
            FROM scoped
            WHERE verdict = 'OK'
            GROUP BY problem_id
        )
        SELECT COUNT(*) AS attempts
        FROM scoped s
        JOIN first_ac f ON f.problem_id = s.problem_id
        WHERE s.submission_id <= f.ac_id
        GROUP BY s.problem_id
        """,
        (clean_handle, clean_handle, cutoff_iso, cutoff_iso),
    ).fetchall()
    avg_attempts = (
        round(sum(int(r["attempts"]) for r in attempt_rows) / len(attempt_rows), 2)
        if attempt_rows
        else None
    )

    # 2) Solve speed from relativeTimeSeconds (CONTESTANT/VIRTUAL/OUT_OF_COMPETITION only; ignore PRACTICE sentinel)
    contest_types = tuple(CONTEST_PARTICIPANT_TYPES)
    placeholders = ",".join("?" for _ in contest_types)
    speed_rows = conn.execute(
        f"""
        WITH contest_ac AS (
            SELECT
                s.problem_id,
                MIN(s.relative_time_seconds) AS best_rel_sec,
                {RATING_BAND_CASE_SQL} AS rating_band
            FROM cf_submissions s
            JOIN problems p ON p.id = s.problem_id
            WHERE s.verdict = 'OK'
              AND s.participant_type IN ({placeholders})
              AND s.relative_time_seconds IS NOT NULL
              AND s.relative_time_seconds > 0
              AND s.relative_time_seconds < ?
              AND (? IS NULL OR LOWER(s.handle) = LOWER(?))
              AND (? IS NULL OR s.submitted_at >= ?)
            GROUP BY s.problem_id
        )
        SELECT rating_band, best_rel_sec
        FROM contest_ac
        """,
        (
            *contest_types,
            SENTINEL_RELATIVE_TIME_SECONDS,
            clean_handle,
            clean_handle,
            cutoff_iso,
            cutoff_iso,
        ),
    ).fetchall()

    speed_by_band: dict[str, list[float]] = {}
    for row in speed_rows:
        band = str(row["rating_band"])
        mins = float(row["best_rel_sec"]) / 60.0
        speed_by_band.setdefault(band, []).append(mins)

    band_order = [
        "lt_1200",
        "1200_1399",
        "1400_1599",
        "1600_1799",
        "1800_1999",
        "gte_2000",
        "unrated",
    ]
    solve_speed_stats = [
        {
            "rating_band": band,
            "solve_count": len(speed_by_band[band]),
            "median_minutes": round(float(median(speed_by_band[band])), 1),
        }
        for band in band_order
        if band in speed_by_band
    ]

    # 3) Blind Spot & Coverage Gap against cf_catalog_problems in [rating_base, rating_max]
    catalog_count = int(
        conn.execute("SELECT COUNT(*) AS cnt FROM cf_catalog_problems").fetchone()["cnt"]
    )
    coverage_gaps: list[dict[str, Any]] = []

    if catalog_count > 0:
        cat_tag_rows = conn.execute(
            """
            SELECT ct.tag, COUNT(*) AS cnt
            FROM cf_catalog_tags ct
            JOIN cf_catalog_problems cp
              ON cp.contest_id = ct.contest_id
             AND cp.problem_index = ct.problem_index
            WHERE cp.rating IS NOT NULL
              AND cp.rating >= ?
              AND cp.rating <= ?
            GROUP BY ct.tag
            ORDER BY cnt DESC
            """,
            (rating_base, rating_max),
        ).fetchall()

        total_cat_probs_in_band = int(
            conn.execute(
                """
                SELECT COUNT(*) AS cnt
                FROM cf_catalog_problems
                WHERE rating IS NOT NULL AND rating >= ? AND rating <= ?
                """,
                (rating_base, rating_max),
            ).fetchone()["cnt"]
        )

        ac_tag_rows = conn.execute(
            """
            SELECT pt.tag, COUNT(DISTINCT p.id) AS ac_cnt
            FROM cf_submissions s
            JOIN problems p ON p.id = s.problem_id
            JOIN problem_tags pt ON pt.problem_id = p.id
            WHERE s.verdict = 'OK'
              AND p.rating IS NOT NULL
              AND p.rating >= ?
              AND p.rating <= ?
              AND (? IS NULL OR LOWER(s.handle) = LOWER(?))
            GROUP BY pt.tag
            """,
            (rating_base, rating_max, clean_handle, clean_handle),
        ).fetchall()
        ac_by_tag = {str(r["tag"]): int(r["ac_cnt"]) for r in ac_tag_rows}

        if total_cat_probs_in_band > 0:
            for row in cat_tag_rows:
                tag = str(row["tag"])
                cat_cnt = int(row["cnt"])
                ac_cnt = ac_by_tag.get(tag, 0)
                target_cnt = max(2, min(8, round(cat_cnt * 0.05)))
                freq_weight = cat_cnt / total_cat_probs_in_band
                gap = max(0.0, 1.0 - (ac_cnt / target_cnt)) * freq_weight
                if gap > 0:
                    coverage_gaps.append(
                        {
                            "tag": tag,
                            "catalog_count": cat_cnt,
                            "ac_count": ac_cnt,
                            "target_count": target_cnt,
                            "tag_freq_weight": round(freq_weight, 4),
                            "coverage_gap": round(gap, 4),
                        }
                    )
            coverage_gaps.sort(key=lambda item: (-item["coverage_gap"], item["tag"]))
            coverage_gaps = coverage_gaps[:10]

    return {
        "rating_base": rating_base,
        "rating_max": rating_max,
        "catalog_count": catalog_count,
        "last_catalog_synced_at": last_catalog_synced_at,
        "avg_attempts_before_ac": avg_attempts,
        "wa_with_test_count": len(wa_rows),
        "passed_test_buckets": [
            {"bucket": "test_1", "label": "Test 1 (edge/parsing)", "count": b_test1},
            {"bucket": "early_2_5", "label": "Tests 2–5 (early logic)", "count": b_early},
            {"bucket": "mid_6_15", "label": "Tests 6–15 (core cases)", "count": b_mid},
            {"bucket": "late_16_plus", "label": "Tests 16+ (corner/scale)", "count": b_late},
        ],
        "solve_speed_by_band": solve_speed_stats,
        "coverage_gaps": coverage_gaps,
    }
