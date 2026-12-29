from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.db import get_connection, init_db
from backend.main import app


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    db_file = tmp_path / "test_v2_2.db"
    monkeypatch.setenv("CF_TRACKER_DB_PATH", str(db_file))
    init_db(db_file)
    with TestClient(app) as test_client:
        yield test_client


def test_weakness_heatmap_bayes_smoothing_confidence_and_reverted_exclusion(
    client: TestClient,
) -> None:
    # Create 3 problems across different rating bands and tags
    p_small = client.post(
        "/items",
        json={
            "url": "https://codeforces.com/contest/2100/problem/A",
            "name": "Small Sample DP",
            "rating": 1500,
            "root_cause": "observation",
        },
    ).json()
    p_large = client.post(
        "/items",
        json={
            "url": "https://codeforces.com/contest/2100/problem/B",
            "name": "Large Sample Graphs",
            "rating": 1850,
            "root_cause": "algorithm_gap",
        },
    ).json()
    p_unreviewed = client.post(
        "/items",
        json={
            "url": "https://codeforces.com/contest/2100/problem/C",
            "name": "Unreviewed Unrated",
            "rating": None,
            "root_cause": "edge_case",
        },
    ).json()

    now = datetime.now(timezone.utc).replace(microsecond=0)
    recent_iso = (now - timedelta(days=2)).isoformat().replace("+00:00", "Z")
    old_iso = (now - timedelta(days=45)).isoformat().replace("+00:00", "Z")

    conn = get_connection()
    try:
        conn.executemany(
            "INSERT INTO problem_tags (problem_id, tag) VALUES (?, ?)",
            [
                (p_small["problem_id"], "dp"),
                (p_large["problem_id"], "graphs"),
                (p_unreviewed["problem_id"], "math"),
            ],
        )

        # Small sample: 1 active lapse (low confidence) + 1 reverted lapse (must be ignored)
        conn.execute(
            """
            INSERT INTO review_logs (
                upsolve_item_id, reviewed_at, review_mode, quality_raw, quality_eff,
                hints_used, used_solution_outline, prev_interval_days, new_interval_days,
                prev_ease_factor, new_ease_factor, prev_repetitions, prev_lapses, prev_status, reverted_at
            )
            VALUES (?, ?, 'mental', 1, 1, 0, 0, 0, 1, 2.5, 1.96, 0, 0, 'to_upsolve', NULL)
            """,
            (p_small["id"], recent_iso),
        )
        conn.execute(
            """
            INSERT INTO review_logs (
                upsolve_item_id, reviewed_at, review_mode, quality_raw, quality_eff,
                hints_used, used_solution_outline, prev_interval_days, new_interval_days,
                prev_ease_factor, new_ease_factor, prev_repetitions, prev_lapses, prev_status, reverted_at
            )
            VALUES (?, ?, 'mental', 0, 0, 0, 0, 0, 1, 2.5, 1.7, 0, 0, 'to_upsolve', ?)
            """,
            (p_small["id"], recent_iso, recent_iso),
        )

        # Large sample: 8 active reviews (all lapses, q_eff=1) -> high confidence
        # Put 4 inside 7-day window and 4 outside (45 days ago)
        for idx in range(8):
            ts = recent_iso if idx < 4 else old_iso
            conn.execute(
                """
                INSERT INTO review_logs (
                    upsolve_item_id, reviewed_at, review_mode, quality_raw, quality_eff,
                    hints_used, used_solution_outline, prev_interval_days, new_interval_days,
                    prev_ease_factor, new_ease_factor, prev_repetitions, prev_lapses, prev_status, reverted_at
                )
                VALUES (?, ?, 'full_code', 1, 1, 0, 0, 0, 1, 2.5, 1.96, 0, 0, 'to_upsolve', NULL)
                """,
                (p_large["id"], ts),
            )
        conn.commit()
    finally:
        conn.close()

    # All-time heatmap
    res = client.get("/analytics/weakness-heatmap")
    assert res.status_code == 200
    data = res.json()
    assert data["alpha"] == 3.0
    cells_by_key = {(c["tag"], c["rating_band"]): c for c in data["cells"]}

    dp_cell = cells_by_key[("dp", "1400_1599")]
    assert dp_cell["review_count"] == 1  # reverted log excluded
    assert dp_cell["lapse_count"] == 1
    assert dp_cell["confidence"] == "low"

    graphs_cell = cells_by_key[("graphs", "1800_1999")]
    assert graphs_cell["review_count"] == 8
    assert graphs_cell["lapse_count"] == 8
    assert graphs_cell["confidence"] == "high"

    math_cell = cells_by_key[("math", "unrated")]
    assert math_cell["review_count"] == 0
    assert math_cell["confidence"] == "none"

    # Global prior from 9 active reviews (all lapses with q_eff=1): L0 = 1.0, D0 = 0.8
    assert data["prior_lapse_rate"] == 1.0
    assert data["prior_quality_deficit"] == 0.8

    # 7-day window excludes the 4 old graphs reviews (drops from 8 -> 4, high -> medium)
    res_7d = client.get("/analytics/weakness-heatmap", params={"window_days": 7})
    assert res_7d.status_code == 200
    cells_7d = {(c["tag"], c["rating_band"]): c for c in res_7d.json()["cells"]}
    assert cells_7d[("graphs", "1800_1999")]["review_count"] == 4
    assert cells_7d[("graphs", "1800_1999")]["confidence"] == "medium"


def test_weakness_heatmap_smoothing_pulls_small_sample_toward_prior(
    client: TestClient,
) -> None:
    p_good = client.post(
        "/items",
        json={"url": "https://codeforces.com/contest/2110/problem/A", "rating": 1200},
    ).json()
    p_single_lapse = client.post(
        "/items",
        json={"url": "https://codeforces.com/contest/2110/problem/B", "rating": 1200},
    ).json()

    now_iso = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    conn = get_connection()
    try:
        conn.executemany(
            "INSERT INTO problem_tags (problem_id, tag) VALUES (?, ?)",
            [
                (p_good["problem_id"], "implementation"),
                (p_single_lapse["problem_id"], "geometry"),
            ],
        )
        # 10 clean passes (q_eff=5) on implementation
        for _ in range(10):
            conn.execute(
                """
                INSERT INTO review_logs (
                    upsolve_item_id, reviewed_at, review_mode, quality_raw, quality_eff,
                    hints_used, used_solution_outline, prev_interval_days, new_interval_days,
                    prev_ease_factor, new_ease_factor, reverted_at
                )
                VALUES (?, ?, 'mental', 5, 5, 0, 0, 3, 7, 2.5, 2.6, NULL)
                """,
                (p_good["id"], now_iso),
            )
        # 1 lapse (q_eff=0) on geometry -> raw lapse 100%, smoothed MUST be << 1.0
        conn.execute(
            """
            INSERT INTO review_logs (
                upsolve_item_id, reviewed_at, review_mode, quality_raw, quality_eff,
                hints_used, used_solution_outline, prev_interval_days, new_interval_days,
                prev_ease_factor, new_ease_factor, reverted_at
            )
            VALUES (?, ?, 'mental', 0, 0, 0, 0, 0, 1, 2.5, 1.7, NULL)
            """,
            (p_single_lapse["id"], now_iso),
        )
        conn.commit()
    finally:
        conn.close()

    cells = {
        (c["tag"], c["rating_band"]): c
        for c in client.get("/analytics/weakness-heatmap").json()["cells"]
    }
    geom = cells[("geometry", "1200_1399")]
    assert geom["confidence"] == "low"
    # With alpha=3 and global prior L0 = 1/11 ≈ 0.0909:
    # smoothed L = (1 + 3*(1/11)) / (1 + 3) ≈ 0.3182 (far below raw 1.0)
    assert 0.25 < geom["smoothed_lapse_rate"] < 0.40


def test_weakness_heatmap_cell_drilldown(client: TestClient) -> None:
    p1 = client.post(
        "/items",
        json={
            "url": "https://codeforces.com/contest/2120/problem/A",
            "name": "DP One",
            "rating": 1600,
            "root_cause": "observation",
        },
    ).json()
    p2 = client.post(
        "/items",
        json={
            "url": "https://codeforces.com/contest/2120/problem/B",
            "name": "DP Two",
            "rating": 1750,
            "root_cause": "observation",
        },
    ).json()
    conn = get_connection()
    try:
        conn.executemany(
            "INSERT INTO problem_tags (problem_id, tag) VALUES (?, ?)",
            [(p1["problem_id"], "dp"), (p2["problem_id"], "dp")],
        )
        conn.commit()
    finally:
        conn.close()

    res = client.get(
        "/analytics/weakness-heatmap/cell",
        params={"tag": "dp", "rating_band": "1600_1799"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["tag"] == "dp"
    assert body["rating_band"] == "1600_1799"
    assert body["root_cause_counts"] == [{"root_cause": "observation", "count": 2}]
    assert {item["code"] for item in body["items"]} == {"2120A", "2120B"}


def _insert_sub(
    conn,
    sub_id: int,
    problem_id: int,
    verdict: str,
    participant_type: str = "CONTESTANT",
    handle: str = "coder",
    submitted_at: str = "2026-12-20T10:00:00Z",
) -> None:
    conn.execute(
        """
        INSERT INTO cf_submissions (
            submission_id, problem_id, handle, verdict, participant_type, submitted_at
        )
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (sub_id, problem_id, handle, verdict, participant_type, submitted_at),
    )


def test_submission_heatmap_cutoff_cap_normalization_and_contest_only(
    client: TestClient,
) -> None:
    conn = get_connection()
    try:
        # Problem 1 (1600, dp): 1 WA, 1 CHALLENGED (->WA), 1 CE (ignored),
        # 1 OK (first_ac_sub_id=104), then 3 post-AC TLE/WA (MUST be ignored!)
        c1 = conn.execute(
            """
            INSERT INTO problems (platform, external_id, contest_id, problem_index, name, rating, url)
            VALUES ('codeforces', 'cf:2200:A', 2200, 'A', 'Post AC Noise', 1600, 'https://codeforces.com/contest/2200/problem/A')
            """
        )
        p1 = int(c1.lastrowid)
        conn.execute("INSERT INTO problem_tags (problem_id, tag) VALUES (?, 'dp')", (p1,))
        _insert_sub(conn, 101, p1, "WRONG_ANSWER", "CONTESTANT")
        _insert_sub(conn, 102, p1, "CHALLENGED", "CONTESTANT")
        _insert_sub(conn, 103, p1, "COMPILATION_ERROR", "CONTESTANT")
        _insert_sub(conn, 104, p1, "OK", "CONTESTANT")
        # Post-AC noise (id > 104)
        _insert_sub(conn, 105, p1, "WRONG_ANSWER", "PRACTICE")
        _insert_sub(conn, 106, p1, "TIME_LIMIT_EXCEEDED", "PRACTICE")
        _insert_sub(conn, 107, p1, "MEMORY_LIMIT_EXCEEDED", "PRACTICE")

        # Problem 2 (1650, dp): Spam 12 WA in PRACTICE (unsolved) -> error score MUST cap at 1.0
        c2 = conn.execute(
            """
            INSERT INTO problems (platform, external_id, contest_id, problem_index, name, rating, url)
            VALUES ('codeforces', 'cf:2200:B', 2200, 'B', 'WA Spam', 1650, 'https://codeforces.com/contest/2200/problem/B')
            """
        )
        p2 = int(c2.lastrowid)
        conn.execute("INSERT INTO problem_tags (problem_id, tag) VALUES (?, 'dp')", (p2,))
        for idx in range(12):
            _insert_sub(conn, 200 + idx, p2, "WRONG_ANSWER", "PRACTICE")

        # Problem 3 (1100, greedy): 1 IDLENESS_LIMIT_EXCEEDED (->TLE) in VIRTUAL, unsolved
        c3 = conn.execute(
            """
            INSERT INTO problems (platform, external_id, contest_id, problem_index, name, rating, url)
            VALUES ('codeforces', 'cf:2200:C', 2200, 'C', 'ILE Problem', 1100, 'https://codeforces.com/contest/2200/problem/C')
            """
        )
        p3 = int(c3.lastrowid)
        conn.execute("INSERT INTO problem_tags (problem_id, tag) VALUES (?, 'greedy')", (p3,))
        _insert_sub(conn, 301, p3, "IDLENESS_LIMIT_EXCEEDED", "VIRTUAL")

        conn.commit()
    finally:
        conn.close()

    # 1) All submissions (contest_only=0)
    res_all = client.get("/analytics/submission-heatmap", params={"contest_only": 0})
    assert res_all.status_code == 200
    body_all = res_all.json()
    assert body_all["alpha"] == 2.0
    assert body_all["total_attempted_unique"] == 3
    assert body_all["total_solved_unique"] == 1
    cells_all = {(c["tag"], c["rating_band"]): c for c in body_all["cells"]}

    dp_all = cells_all[("dp", "1600_1799")]
    assert dp_all["attempted"] == 2
    assert dp_all["solved"] == 1
    assert dp_all["unsolved"] == 1
    # p1: 1 WA + 1 CHALLENGED = 2 WA (post-AC ignored, CE ignored)
    # p2: 12 WA
    assert dp_all["wa_cnt"] == 14
    assert dp_all["tle_cnt"] == 0
    assert dp_all["mle_cnt"] == 0
    assert dp_all["dominant_verdict"] == "WA"
    assert dp_all["confidence"] == "low"
    # Verify error score cap: p1 err = min(1, 2/5) = 0.4, p2 err = min(1, 12/5) = 1.0
    # p3 err = min(1, 1.2/5) = 0.24
    # global prior e0 = (0.4 + 1.0 + 0.24) / 3 = 0.546667
    # smoothed_error for dp = (1.4 + 2 * 0.546667) / 4 = 0.6233
    assert 0.60 <= dp_all["smoothed_error"] <= 0.65

    greedy_all = cells_all[("greedy", "lt_1200")]
    assert greedy_all["tle_cnt"] == 1
    assert greedy_all["dominant_verdict"] == "TLE"

    # 2) Contest only (contest_only=1): p2 (PRACTICE) excluded!
    res_contest = client.get("/analytics/submission-heatmap", params={"contest_only": 1})
    assert res_contest.status_code == 200
    body_contest = res_contest.json()
    assert body_contest["total_attempted_unique"] == 2
    cells_contest = {(c["tag"], c["rating_band"]): c for c in body_contest["cells"]}
    dp_contest = cells_contest[("dp", "1600_1799")]
    assert dp_contest["attempted"] == 1
    assert dp_contest["solved"] == 1
    assert dp_contest["wa_cnt"] == 2
    assert dp_contest["solve_rate_pct"] == 100.0

    # 3) Cell drill-down
    detail_res = client.get(
        "/analytics/submission-heatmap/cell",
        params={"tag": "dp", "rating_band": "1600_1799", "contest_only": 0},
    )
    assert detail_res.status_code == 200
    detail = detail_res.json()
    assert detail["solved"] == 1
    assert detail["wa_cnt"] == 14
    assert len(detail["problems"]) == 2
    assert all(p["in_upsolve"] is False for p in detail["problems"])


def test_submission_heatmap_hybrid_mode_blends_reviews(client: TestClient) -> None:
    created = client.post(
        "/items",
        json={
            "url": "https://codeforces.com/contest/2210/problem/A",
            "name": "Hybrid Problem",
            "rating": 1400,
        },
    ).json()
    conn = get_connection()
    try:
        conn.execute(
            "INSERT INTO problem_tags (problem_id, tag) VALUES (?, 'dp')",
            (created["problem_id"],),
        )
        _insert_sub(conn, 501, created["problem_id"], "OK", "CONTESTANT")
        conn.execute(
            """
            INSERT INTO review_logs (
                upsolve_item_id, reviewed_at, review_mode, quality_raw, quality_eff,
                hints_used, used_solution_outline, prev_interval_days, new_interval_days,
                prev_ease_factor, new_ease_factor, reverted_at
            )
            VALUES (?, '2026-12-25T10:00:00Z', 'mental', 0, 0, 0, 0, 0, 1, 2.5, 1.7, NULL)
            """,
            (created["id"],),
        )
        conn.commit()
    finally:
        conn.close()

    sub_only = client.get("/analytics/submission-heatmap", params={"mode": "submissions"}).json()
    hybrid = client.get("/analytics/submission-heatmap", params={"mode": "hybrid"}).json()
    assert sub_only["mode"] == "submissions"
    assert hybrid["mode"] == "hybrid"

    sub_score = sub_only["cells"][0]["weakness_score"]
    hybrid_score = hybrid["cells"][0]["weakness_score"]
    # Since review had a total lapse (q_eff=0), hybrid score must be strictly higher than 0-error submission score
    assert hybrid["cells"][0]["submission_weakness_score"] == sub_score
    assert hybrid_score > sub_score
