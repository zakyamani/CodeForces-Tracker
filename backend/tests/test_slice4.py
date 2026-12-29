from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.db import get_connection, init_db
from backend.main import app


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    db_file = tmp_path / "test_slice4.db"
    monkeypatch.setenv("CF_TRACKER_DB_PATH", str(db_file))
    init_db(db_file)
    with TestClient(app) as test_client:
        yield test_client


def _seed_sample_data(client: TestClient) -> dict[str, int]:
    p1 = client.post(
        "/items",
        json={
            "url": "https://codeforces.com/contest/2001/problem/A",
            "name": "DP Greedy Mix",
            "rating": 1400,
            "root_cause": "observation",
        },
    ).json()
    p2 = client.post(
        "/items",
        json={
            "url": "https://codeforces.com/contest/2001/problem/B",
            "name": "Tree DP Hard",
            "rating": 1800,
            "root_cause": "observation",
        },
    ).json()
    p3 = client.post(
        "/items",
        json={
            "url": "https://codeforces.com/contest/2001/problem/C",
            "name": "Graph Edge Case",
            "rating": 2100,
            "root_cause": "edge_case",
        },
    ).json()
    p4 = client.post(
        "/items",
        json={
            "url": "https://codeforces.com/contest/2001/problem/D",
            "name": "Unrated Impl",
            "rating": None,
            "root_cause": "implementation",
        },
    ).json()

    conn = get_connection()
    try:
        # Attach tags
        conn.executemany(
            "INSERT INTO problem_tags (problem_id, tag) VALUES (?, ?)",
            [
                (p1["problem_id"], "dp"),
                (p1["problem_id"], "greedy"),
                (p2["problem_id"], "dp"),
                (p2["problem_id"], "trees"),
                (p3["problem_id"], "graphs"),
                (p3["problem_id"], "dp"),
            ],
        )
        # Mark p2 as auto_contest with 2 lapses, p3 as mastered
        conn.execute(
            "UPDATE upsolve_items SET source = 'auto_contest', sr_lapses = 2, status = 'reviewing' WHERE id = ?",
            (p2["id"],),
        )
        conn.execute(
            "UPDATE upsolve_items SET status = 'mastered' WHERE id = ?",
            (p3["id"],),
        )

        # Insert 2 review logs: 1 recent (2 days ago), 1 old (10 days ago)
        now = datetime.now(timezone.utc).replace(microsecond=0)
        recent_iso = (now - timedelta(days=2)).isoformat().replace("+00:00", "Z")
        old_iso = (now - timedelta(days=10)).isoformat().replace("+00:00", "Z")
        conn.executemany(
            """
            INSERT INTO review_logs (
                upsolve_item_id, reviewed_at, review_mode, quality_raw, quality_eff,
                hints_used, used_solution_outline, prev_interval_days, new_interval_days,
                prev_ease_factor, new_ease_factor
            )
            VALUES (?, ?, 'mental', 4, 4, 0, 0, 0, 3, 2.5, 2.5)
            """,
            [
                (p1["id"], recent_iso),
                (p2["id"], old_iso),
            ],
        )
        conn.commit()
    finally:
        conn.close()

    return {"p1": p1["id"], "p2": p2["id"], "p3": p3["id"], "p4": p4["id"]}


def test_items_combined_filters(client: TestClient) -> None:
    _seed_sample_data(client)

    # Filter by tag + root_cause + rating range
    res = client.get(
        "/items",
        params={
            "tag": "dp",
            "root_cause": "observation",
            "min_rating": 1500,
            "max_rating": 1900,
        },
    )
    assert res.status_code == 200
    items = res.json()
    assert [item["code"] for item in items] == ["2001B"]

    # Filter by status + source
    res_status = client.get("/items", params={"status": "reviewing", "source": "auto_contest"})
    assert res_status.status_code == 200
    assert [item["code"] for item in res_status.json()] == ["2001B"]

    # Invalid rating range (min > max) rejected with 422
    res_bad = client.get("/items", params={"min_rating": 2000, "max_rating": 1200})
    assert res_bad.status_code == 422


def test_analytics_summary(client: TestClient) -> None:
    _seed_sample_data(client)

    res = client.get("/analytics/summary")
    assert res.status_code == 200
    data = res.json()

    assert data["total_items"] == 4
    assert data["reviews_last_7_days"] == 1
    assert data["status_counts"] == {
        "to_upsolve": 2,
        "reviewing": 1,
        "mastered": 1,
        "archived": 0,
    }

    rc_map = {row["root_cause"]: row["count"] for row in data["root_cause_counts"]}
    assert rc_map == {"observation": 2, "edge_case": 1, "implementation": 1}

    # Unresolved items (p1, p2) have tags: dp (2 items, 2 lapses), trees (1 item, 2 lapses), greedy (1 item, 0 lapses)
    # p3 is mastered so its 'graphs' tag must not appear in unresolved top_weak_tags.
    weak_tags = data["top_weak_tags"]
    assert weak_tags[0] == {"tag": "dp", "unresolved_count": 2, "total_lapses": 2}
    assert weak_tags[1] == {"tag": "trees", "unresolved_count": 1, "total_lapses": 2}
    assert weak_tags[2] == {"tag": "greedy", "unresolved_count": 1, "total_lapses": 0}
    assert "graphs" not in [t["tag"] for t in weak_tags]

    assert data["available_tags"] == ["dp", "graphs", "greedy", "trees"]


def test_patch_item_post_mortem_and_daily_review_cap(client: TestClient) -> None:
    created = client.post(
        "/items",
        json={
            "url": "https://codeforces.com/contest/2020/problem/A",
            "name": "Find Minimum Operations",
            "rating": 800,
        },
    ).json()
    assert created["root_cause"] is None
    assert created["pitfall_note"] == ""

    patched = client.patch(
        f"/items/{created['id']}",
        json={
            "root_cause": "math_proof",
            "pitfall_note": "Waspada kasus k = 1 agar tidak infinite loop.",
        },
    )
    assert patched.status_code == 200
    body = patched.json()
    assert body["root_cause"] == "math_proof"
    assert body["pitfall_note"] == "Waspada kasus k = 1 agar tidak infinite loop."

    # Update daily_review_cap before any handle sync
    cap_res = client.patch("/sync/settings", json={"daily_review_cap": 7})
    assert cap_res.status_code == 200
    assert cap_res.json() == {"daily_review_cap": 7}

    # GET /sync/state must still return None (never expose _local)
    assert client.get("/sync/state").json() is None

    # GET /queue must reflect daily_review_cap = 7
    queue_data = client.get("/queue").json()
    assert queue_data["daily_review_cap"] == 7
    assert queue_data["remaining_quota"] == 7

    # Out of range daily_review_cap rejected with 422
    assert client.patch("/sync/settings", json={"daily_review_cap": 0}).status_code == 422
    assert client.patch("/sync/settings", json={"daily_review_cap": 25}).status_code == 422
