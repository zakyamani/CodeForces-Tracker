from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.db import get_connection, init_db
from backend.main import app
from backend.sr import SRState, apply_hint_penalty, compute_next_review


def test_hint_penalties() -> None:
    assert apply_hint_penalty(5, hints_used=0, used_solution_outline=False) == 5
    assert apply_hint_penalty(5, hints_used=1, used_solution_outline=False) == 3
    assert apply_hint_penalty(2, hints_used=1, used_solution_outline=False) == 2
    assert apply_hint_penalty(5, hints_used=2, used_solution_outline=False) == 2
    assert apply_hint_penalty(5, hints_used=1, used_solution_outline=True) == 1
    assert apply_hint_penalty(0, hints_used=3, used_solution_outline=True) == 0


def test_base_intervals_by_root_cause_and_perfect_bonus() -> None:
    now = datetime(2026, 12, 29, 10, 0, tzinfo=timezone.utc)

    res_obs = compute_next_review(
        SRState(), quality_raw=4, review_mode="mental", root_cause="observation", now=now, use_fuzz=False
    )
    assert res_obs.state.interval_days == 3.0
    assert res_obs.state.repetitions == 1
    assert res_obs.next_due_at == now + timedelta(days=3)

    res_obs_q5 = compute_next_review(
        SRState(), quality_raw=5, review_mode="mental", root_cause="algorithm_gap", now=now, use_fuzz=False
    )
    assert res_obs_q5.state.interval_days == 4.0

    res_impl = compute_next_review(
        SRState(), quality_raw=4, review_mode="mental", root_cause="implementation", now=now, use_fuzz=False
    )
    assert res_impl.state.interval_days == 5.0

    res_edge_q5 = compute_next_review(
        SRState(), quality_raw=5, review_mode="full_code", root_cause="edge_case", now=now, use_fuzz=False
    )
    assert res_edge_q5.state.interval_days == 6.0


def test_lapse_resets_repetitions_and_increments_lapses() -> None:
    now = datetime(2026, 12, 29, 10, 0, tzinfo=timezone.utc)
    state = SRState(repetitions=3, interval_days=18.0, ease_factor=2.3, lapses=1)

    # 2 hints cap quality_raw=5 down to q_eff=2 (lapse -> 2 days)
    res_two_hints = compute_next_review(
        state,
        quality_raw=5,
        review_mode="mental",
        root_cause="observation",
        hints_used=2,
        now=now,
        use_fuzz=False,
    )
    assert res_two_hints.quality_eff == 2
    assert res_two_hints.state.repetitions == 0
    assert res_two_hints.state.lapses == 2
    assert res_two_hints.state.interval_days == 2.0

    # solution_outline caps to q_eff=1 (lapse -> 1 day)
    res_outline = compute_next_review(
        state,
        quality_raw=5,
        review_mode="full_code",
        root_cause="observation",
        hints_used=1,
        used_solution_outline=True,
        now=now,
        use_fuzz=False,
    )
    assert res_outline.quality_eff == 1
    assert res_outline.state.repetitions == 0
    assert res_outline.state.interval_days == 1.0


def test_mode_multipliers_and_suggest_mastered() -> None:
    now = datetime(2026, 12, 29, 10, 0, tzinfo=timezone.utc)
    state = SRState(repetitions=3, interval_days=20.0, ease_factor=2.5, lapses=0)

    res_mental = compute_next_review(
        state,
        quality_raw=4,
        review_mode="mental",
        root_cause="observation",
        now=now,
        use_fuzz=False,
    )
    assert res_mental.state.repetitions == 4
    assert res_mental.state.interval_days == 42.0  # round(20 * 2.5 * 0.85) = 42
    assert res_mental.suggest_mastered is False

    res_full = compute_next_review(
        state,
        quality_raw=4,
        review_mode="full_code",
        root_cause="observation",
        now=now,
        use_fuzz=False,
    )
    assert res_full.state.repetitions == 4
    assert res_full.state.interval_days == 57.0
    assert res_full.suggest_mastered is True


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    db_file = tmp_path / "test_slice3.db"
    monkeypatch.setenv("CF_TRACKER_DB_PATH", str(db_file))
    init_db(db_file)
    with TestClient(app) as test_client:
        yield test_client


def test_hints_crud_and_review_queue_flow(client: TestClient) -> None:
    # Add 4 problems to verify daily_review_cap = 3
    created_ids: list[int] = []
    for idx, problem_letter in enumerate(["A", "B", "C", "D"], start=1):
        res = client.post(
            "/items",
            json={
                "url": f"https://codeforces.com/contest/1980/problem/{problem_letter}",
                "name": f"Problem {problem_letter}",
                "rating": 1400 + idx * 100,
                "root_cause": "observation",
            },
        )
        assert res.status_code == 201
        created_ids.append(res.json()["id"])

    first_id = created_ids[0]

    # Create, list, update, delete hints
    h1 = client.post(
        f"/items/{first_id}/hints",
        json={"hint_type": "observation", "content": "Cek paritas jumlah elemen."},
    )
    assert h1.status_code == 201
    assert h1.json()["hint_order"] == 1

    h2 = client.post(
        f"/items/{first_id}/hints",
        json={"hint_type": "solution_outline", "content": "Gunakan prefix sum + map."},
    )
    assert h2.status_code == 201
    assert h2.json()["hint_order"] == 2

    updated_h1 = client.put(
        f"/hints/{h1.json()['id']}",
        json={"content": "Cek paritas jumlah elemen pada prefix."},
    )
    assert updated_h1.status_code == 200
    assert "prefix" in updated_h1.json()["content"]

    hints_list = client.get(f"/items/{first_id}/hints")
    assert hints_list.status_code == 200
    assert len(hints_list.json()) == 2

    # Queue respects daily_review_cap = 3
    queue_before = client.get("/queue")
    assert queue_before.status_code == 200
    q_data = queue_before.json()
    assert q_data["daily_review_cap"] == 3
    assert q_data["reviewed_today"] == 0
    assert q_data["remaining_quota"] == 3
    assert q_data["total_due"] == 4
    assert len(q_data["items"]) == 3
    assert len(q_data["items"][0]["hints"]) == 2

    # Submit a review with 1 hint used (q_raw=5 -> q_eff=3)
    review_res = client.post(
        f"/items/{first_id}/review",
        json={
            "review_mode": "mental",
            "quality_raw": 5,
            "hints_used": 1,
            "used_solution_outline": False,
            "solve_minutes": 8,
            "notes": "Butuh 1 hint observasi, sisanya lancar.",
        },
    )
    assert review_res.status_code == 200
    review_body = review_res.json()
    assert review_body["quality_eff"] == 3
    assert review_body["new_interval_days"] == 3.0
    assert review_body["item"]["status"] == "reviewing"
    assert review_body["item"]["sr_repetitions"] == 1
    assert review_body["item"]["next_due_at"] is not None

    # Verify 1 append-only row exists in review_logs
    conn = get_connection()
    try:
        log_count = conn.execute(
            "SELECT COUNT(*) AS cnt FROM review_logs WHERE upsolve_item_id = ?",
            (first_id,),
        ).fetchone()["cnt"]
        assert log_count == 1
    finally:
        conn.close()

    # Queue should no longer contain first_id, and remaining_quota is now 2
    queue_after = client.get("/queue").json()
    assert queue_after["reviewed_today"] == 1
    assert queue_after["remaining_quota"] == 2
    assert queue_after["total_due"] == 3
    assert len(queue_after["items"]) == 2
    assert first_id not in [item["id"] for item in queue_after["items"]]

    # Delete a hint
    del_res = client.delete(f"/hints/{h2.json()['id']}")
    assert del_res.status_code == 204
    assert len(client.get(f"/items/{first_id}/hints").json()) == 1
