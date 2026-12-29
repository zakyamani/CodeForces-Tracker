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
    geom = cells[("geometry", "lt_1400")]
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
