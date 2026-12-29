from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.db import get_connection, init_db
from backend.main import app


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    db_file = tmp_path / "test_v3_3.db"
    monkeypatch.setenv("CF_TRACKER_DB_PATH", str(db_file))
    init_db(db_file)
    with TestClient(app) as test_client:
        yield test_client


def test_create_update_and_check_ac_training_session(client: TestClient) -> None:
    conn = get_connection()
    try:
        conn.execute(
            """
            INSERT INTO sync_state (handle, current_rating, target_rating, last_synced_at)
            VALUES ('mashup_user', 1400, 1600, '2026-12-29T00:00:00Z')
            """
        )
        for cid, idx, name, rating, solved_count in [
            (4001, "A", "DP Drill 1", 1300, 9000),
            (4002, "B", "DP Drill 2", 1400, 8500),
            (4003, "C", "DP Drill 3", 1400, 8000),
        ]:
            conn.execute(
                """
                INSERT INTO cf_catalog_problems (contest_id, problem_index, name, rating, solved_count, url, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, '2026-12-29T00:00:00Z')
                """,
                (cid, idx, name, rating, solved_count, f"https://codeforces.com/contest/{cid}/problem/{idx}"),
            )
            conn.execute(
                "INSERT INTO cf_catalog_tags (contest_id, problem_index, tag) VALUES (?, ?, 'dp')",
                (cid, idx),
            )
        conn.commit()
    finally:
        conn.close()

    # Create a 20-minute speed drill with 2 dp problems
    res = client.post(
        "/sessions",
        json={
            "session_type": "speed_drill",
            "duration_min": 20,
            "problem_count": 2,
            "focus_tag": "dp",
        },
    )
    assert res.status_code == 201
    session = res.json()
    assert session["session_type"] == "speed_drill"
    assert session["duration_min"] == 20
    assert len(session["problem_refs"]) == 2
    assert all(p["solved"] is False for p in session["problem_refs"])

    # Simulate an AC submission for the first problem
    first_ref = session["problem_refs"][0]
    conn = get_connection()
    try:
        cur = conn.execute(
            """
            INSERT INTO problems (platform, external_id, contest_id, problem_index, name, rating, url)
            VALUES ('codeforces', ?, ?, ?, ?, ?, ?)
            """,
            (
                f"cf:{first_ref['contest_id']}:{first_ref['index']}",
                first_ref["contest_id"],
                first_ref["index"],
                first_ref["name"],
                first_ref["rating"],
                first_ref["url"],
            ),
        )
        pid = int(cur.lastrowid)
        conn.execute(
            """
            INSERT INTO cf_submissions (submission_id, problem_id, handle, verdict, participant_type, submitted_at)
            VALUES (9001, ?, 'mashup_user', 'OK', 'PRACTICE', '2026-12-29T12:00:00Z')
            """,
            (pid,),
        )
        conn.commit()
    finally:
        conn.close()

    # Auto-check AC flips first problem to solved=True
    checked = client.post(f"/sessions/{session['id']}/check-ac")
    assert checked.status_code == 200
    assert checked.json()["problem_refs"][0]["solved"] is True
    assert checked.json()["problem_refs"][1]["solved"] is False

    # Save reflection and end session
    patched = client.patch(
        f"/sessions/{session['id']}",
        json={
            "reflection": "Fast solve on A, hesitated on DP transition for B.",
            "ended_at": "2026-12-29T12:20:00Z",
        },
    )
    assert patched.status_code == 200
    assert patched.json()["reflection"] == "Fast solve on A, hesitated on DP transition for B."
    assert patched.json()["ended_at"] == "2026-12-29T12:20:00Z"

    # List sessions returns it
    listed = client.get("/sessions")
    assert listed.status_code == 200
    assert len(listed.json()) == 1
    assert listed.json()[0]["id"] == session["id"]
