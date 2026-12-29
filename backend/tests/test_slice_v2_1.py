from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.db import get_connection, init_db
from backend.main import app


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    db_file = tmp_path / "test_v2_1.db"
    monkeypatch.setenv("CF_TRACKER_DB_PATH", str(db_file))
    init_db(db_file)
    with TestClient(app) as test_client:
        yield test_client


def test_preview_intervals_respects_hint_penalty_and_mode(client: TestClient) -> None:
    created = client.post(
        "/items",
        json={
            "url": "https://codeforces.com/contest/1950/problem/E",
            "name": "Nearly Shortest Repeating Substring",
            "rating": 1500,
            "root_cause": "observation",
        },
    ).json()
    item_id = created["id"]

    # No hints: q=5 gives base 3 + 1 = 4 days
    res_no_hint = client.get(
        f"/items/{item_id}/preview-intervals",
        params={"review_mode": "mental", "hints_used": 0, "used_solution_outline": False},
    )
    assert res_no_hint.status_code == 200
    previews = {p["quality_raw"]: p for p in res_no_hint.json()["previews"]}
    assert len(previews) == 6
    assert previews[0]["interval_days"] == 1.0
    assert previews[0]["is_lapse"] is True
    assert previews[2]["interval_days"] == 2.0
    assert previews[2]["is_lapse"] is True
    assert previews[4]["interval_days"] == 3.0
    assert previews[4]["is_lapse"] is False
    assert previews[5]["interval_days"] == 4.0

    # With solution_outline revealed: q=5 capped to q_eff=1 -> lapse 1 day
    res_outline = client.get(
        f"/items/{item_id}/preview-intervals",
        params={"review_mode": "full_code", "hints_used": 1, "used_solution_outline": True},
    )
    assert res_outline.status_code == 200
    outline_previews = {p["quality_raw"]: p for p in res_outline.json()["previews"]}
    assert outline_previews[5]["quality_eff"] == 1
    assert outline_previews[5]["interval_days"] == 1.0
    assert outline_previews[5]["is_lapse"] is True


def test_undo_review_restores_exact_state_and_prevents_double_undo(client: TestClient) -> None:
    created = client.post(
        "/items",
        json={
            "url": "https://codeforces.com/contest/1960/problem/C",
            "name": "Undo Target",
            "rating": 1600,
            "root_cause": "observation",
        },
    ).json()
    item_id = created["id"]

    # First review (q=4 -> reviewing, rep=1, interval=3, due in future)
    first_review = client.post(
        f"/items/{item_id}/review",
        json={"review_mode": "mental", "quality_raw": 4, "hints_used": 0},
    )
    assert first_review.status_code == 200
    first_data = first_review.json()
    first_log_id = first_data["review_log_id"]

    # Queue counts reviewed_today = 1 and analytics counts reviews_last_7_days = 1
    assert client.get("/queue").json()["reviewed_today"] == 1
    assert client.get("/analytics/summary").json()["reviews_last_7_days"] == 1

    # Undo first review -> restores exact initial state
    undo_res = client.post(f"/review-logs/{first_log_id}/undo")
    assert undo_res.status_code == 200
    restored = undo_res.json()["item"]
    assert restored["status"] == "to_upsolve"
    assert restored["sr_repetitions"] == 0
    assert restored["sr_interval_days"] == 0.0
    assert restored["sr_ease_factor"] == 2.5
    assert restored["sr_lapses"] == 0
    assert restored["last_reviewed_at"] is None
    assert restored["next_due_at"] is None

    # Reverted log is excluded from reviewed_today and reviews_last_7_days
    assert client.get("/queue").json()["reviewed_today"] == 0
    assert client.get("/analytics/summary").json()["reviews_last_7_days"] == 0

    # Item is back in Daily Queue
    queue_items = client.get("/queue").json()["items"]
    assert item_id in [q["id"] for q in queue_items]

    # Second undo on the same already-reverted log must return 409
    double_undo = client.post(f"/review-logs/{first_log_id}/undo")
    assert double_undo.status_code == 409


def test_undo_only_allows_latest_active_log(client: TestClient) -> None:
    created = client.post(
        "/items",
        json={
            "url": "https://codeforces.com/contest/1965/problem/B",
            "name": "Chain Undo",
            "rating": 1700,
            "root_cause": "edge_case",
        },
    ).json()
    item_id = created["id"]

    log1 = client.post(
        f"/items/{item_id}/review",
        json={"review_mode": "mental", "quality_raw": 4},
    ).json()
    log2 = client.post(
        f"/items/{item_id}/review",
        json={"review_mode": "full_code", "quality_raw": 5},
    ).json()

    # Cannot undo log1 while log2 is active
    old_undo = client.post(f"/review-logs/{log1['review_log_id']}/undo")
    assert old_undo.status_code == 409

    # Undo log2 -> restores to state after log1
    undo2 = client.post(f"/review-logs/{log2['review_log_id']}/undo")
    assert undo2.status_code == 200
    after_undo2 = undo2.json()["item"]
    assert after_undo2["sr_repetitions"] == log1["item"]["sr_repetitions"]
    assert after_undo2["sr_interval_days"] == log1["item"]["sr_interval_days"]
    assert after_undo2["sr_ease_factor"] == log1["item"]["sr_ease_factor"]
    assert after_undo2["last_reviewed_at"] == log1["item"]["last_reviewed_at"]
    assert after_undo2["next_due_at"] == log1["item"]["next_due_at"]

    # Now log1 is the latest active log and can be undone
    undo1 = client.post(f"/review-logs/{log1['review_log_id']}/undo")
    assert undo1.status_code == 200
    assert undo1.json()["item"]["status"] == "to_upsolve"

    # Non-existent log returns 404
    assert client.post("/review-logs/999999/undo").status_code == 404


def test_migration_adds_v2_1_columns_and_enables_wal(tmp_path: Path) -> None:
    legacy_db = tmp_path / "legacy_v1.db"
    conn = sqlite3.connect(str(legacy_db))
    conn.execute(
        """
        CREATE TABLE review_logs (
            id                     INTEGER PRIMARY KEY AUTOINCREMENT,
            upsolve_item_id        INTEGER NOT NULL,
            reviewed_at            TEXT NOT NULL,
            review_mode            TEXT NOT NULL,
            quality_raw            INTEGER NOT NULL,
            quality_eff            INTEGER NOT NULL,
            hints_used             INTEGER NOT NULL DEFAULT 0,
            used_solution_outline  INTEGER NOT NULL DEFAULT 0,
            solve_minutes          INTEGER,
            prev_interval_days     REAL NOT NULL,
            new_interval_days      REAL NOT NULL,
            prev_ease_factor       REAL NOT NULL,
            new_ease_factor        REAL NOT NULL,
            notes                  TEXT NOT NULL DEFAULT ''
        )
        """
    )
    conn.commit()
    conn.close()

    init_db(legacy_db)

    migrated = get_connection(legacy_db)
    try:
        journal_mode = migrated.execute("PRAGMA journal_mode;").fetchone()[0]
        assert str(journal_mode).lower() == "wal"

        cols = {
            str(row["name"])
            for row in migrated.execute("PRAGMA table_info(review_logs)").fetchall()
        }
        assert {
            "prev_repetitions",
            "prev_lapses",
            "prev_next_due_at",
            "prev_status",
            "reverted_at",
        }.issubset(cols)
    finally:
        migrated.close()
