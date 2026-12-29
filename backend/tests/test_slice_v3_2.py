from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.db import get_connection, init_db
from backend.main import app


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    db_file = tmp_path / "test_v3_2.db"
    monkeypatch.setenv("CF_TRACKER_DB_PATH", str(db_file))
    init_db(db_file)
    with TestClient(app) as test_client:
        yield test_client


def _seed_catalog_and_history(client: TestClient) -> None:
    conn = get_connection()
    try:
        # User rated 1400
        conn.execute(
            """
            INSERT INTO sync_state (handle, current_rating, target_rating, last_synced_at, last_catalog_synced_at)
            VALUES ('rec_user', 1400, 1700, '2026-12-29T00:00:00Z', '2026-12-29T00:00:00Z')
            """
        )

        # Catalog problems across speed_drill [1200,1400], weakness_attack [1400,1600], stretch [1500,1700]
        catalog_items = [
            # Already AC (MUST be excluded!)
            (3001, "A", "Already Solved", 1400, 9000, ["dp"]),
            # Already in upsolve_items (MUST be excluded!)
            (3002, "A", "In Upsolve", 1500, 8000, ["dp"]),
            # Valid candidates with diverse tags
            (3003, "B", "DP Attack 1", 1500, 7500, ["dp"]),
            (3004, "B", "DP Attack 2", 1500, 7400, ["dp"]),
            (3005, "C", "Graphs Attack", 1500, 6800, ["graphs"]),
            (3006, "D", "Greedy Speed", 1300, 9500, ["greedy"]),
            (3007, "E", "Math Stretch", 1600, 5000, ["math"]),
            (3008, "F", "Trees Stretch", 1600, 4800, ["trees"]),
            (3009, "G", "Strings Reroll", 1500, 6000, ["strings"]),
            (3010, "D", "Binary Search Speed", 1300, 9100, ["binary search"]),
        ]
        for cid, idx, name, rating, solved_count, tags in catalog_items:
            url = f"https://codeforces.com/contest/{cid}/problem/{idx}"
            conn.execute(
                """
                INSERT INTO cf_catalog_problems (contest_id, problem_index, name, rating, solved_count, url, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, '2026-12-29T00:00:00Z')
                """,
                (cid, idx, name, rating, solved_count, url),
            )
            for tag in tags:
                conn.execute(
                    "INSERT INTO cf_catalog_tags (contest_id, problem_index, tag) VALUES (?, ?, ?)",
                    (cid, idx, tag),
                )

        # Problem 3001A: solved (OK) with prior WA/TLE so dp 1400_1599 has explainable weakness
        cur_p1 = conn.execute(
            """
            INSERT INTO problems (platform, external_id, contest_id, problem_index, name, rating, url)
            VALUES ('codeforces', 'cf:3001:A', 3001, 'A', 'Already Solved', 1400, 'https://codeforces.com/contest/3001/problem/A')
            """
        )
        p1_id = int(cur_p1.lastrowid)
        conn.execute("INSERT INTO problem_tags (problem_id, tag) VALUES (?, 'dp')", (p1_id,))
        conn.execute(
            "INSERT INTO cf_submissions (submission_id, problem_id, handle, verdict, participant_type, submitted_at) VALUES (1, ?, 'rec_user', 'WRONG_ANSWER', 'CONTESTANT', '2026-12-20T00:00:00Z')",
            (p1_id,),
        )
        conn.execute(
            "INSERT INTO cf_submissions (submission_id, problem_id, handle, verdict, participant_type, submitted_at) VALUES (2, ?, 'rec_user', 'TIME_LIMIT_EXCEEDED', 'CONTESTANT', '2026-12-20T00:05:00Z')",
            (p1_id,),
        )
        conn.execute(
            "INSERT INTO cf_submissions (submission_id, problem_id, handle, verdict, participant_type, submitted_at) VALUES (3, ?, 'rec_user', 'OK', 'CONTESTANT', '2026-12-20T00:10:00Z')",
            (p1_id,),
        )

        # Problem 3002A: already in upsolve_items
        cur_p2 = conn.execute(
            """
            INSERT INTO problems (platform, external_id, contest_id, problem_index, name, rating, url)
            VALUES ('codeforces', 'cf:3002:A', 3002, 'A', 'In Upsolve', 1500, 'https://codeforces.com/contest/3002/problem/A')
            """
        )
        p2_id = int(cur_p2.lastrowid)
        conn.execute("INSERT INTO problem_tags (problem_id, tag) VALUES (?, 'dp')", (p2_id,))
        conn.execute(
            "INSERT INTO upsolve_items (problem_id, source, status, created_at, updated_at) VALUES (?, 'manual', 'to_upsolve', '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z')",
            (p2_id,),
        )

        conn.commit()
    finally:
        conn.close()


def test_generate_recommendations_filters_ac_and_upsolve_with_diversity_and_reasons(
    client: TestClient,
) -> None:
    _seed_catalog_and_history(client)

    res = client.post("/recommendations/generate")
    assert res.status_code == 200
    items = res.json()["items"]
    assert len(items) == 4

    codes = {i["code"] for i in items}
    assert "3001A" not in codes  # AC excluded
    assert "3002A" not in codes  # already in upsolve excluded

    # Primary tags across the 4 slots must be diverse (not all 'dp')
    primary_tags = [i["tags"][0] for i in items if i["tags"]]
    assert len(set(primary_tags)) == 4

    # Weakness attack dp card must explain solved/WA/TLE from submissions
    dp_rec = next(i for i in items if "dp" in i["tags"])
    joined_reasons = " ".join(dp_rec["reasons"])
    assert "dp" in joined_reasons
    assert "WA (1x)" in joined_reasons
    assert "TLE (1x)" in joined_reasons


def test_recommendation_actions_accept_skip_snooze_and_reroll(
    client: TestClient,
) -> None:
    _seed_catalog_and_history(client)
    generated = client.post("/recommendations/generate").json()["items"]
    first = generated[0]
    second = generated[1]
    third = generated[2]

    # Accept -> creates upsolve_item
    accept_res = client.post(
        f"/recommendations/{first['id']}/action",
        json={"action": "accept"},
    )
    assert accept_res.status_code == 200
    assert accept_res.json()["recommendation"]["status"] == "accepted"
    assert accept_res.json()["added_item_id"] is not None
    assert first["code"] in {i["code"] for i in client.get("/items").json()}

    # Snooze -> sets snooze_until ~7 days ahead
    snooze_res = client.post(
        f"/recommendations/{second['id']}/action",
        json={"action": "snooze", "snooze_days": 7},
    )
    assert snooze_res.status_code == 200
    snooze_rec = snooze_res.json()["recommendation"]
    assert snooze_rec["status"] == "snoozed"
    assert snooze_rec["snooze_until"] is not None

    # Reroll -> marks skipped & returns a fresh replacement card
    reroll_res = client.post(
        f"/recommendations/{third['id']}/action",
        json={"action": "reroll"},
    )
    assert reroll_res.status_code == 200
    assert reroll_res.json()["recommendation"]["status"] == "skipped"
    replacement = reroll_res.json()["replacement"]
    assert replacement is not None
    assert replacement["code"] != third["code"]

    # Skip -> marks skipped with reason
    skip_res = client.post(
        f"/recommendations/{replacement['id']}/action",
        json={"action": "skip", "skip_reason": "already_know_trick"},
    )
    assert skip_res.status_code == 200
    assert skip_res.json()["recommendation"]["status"] == "skipped"
    assert skip_res.json()["recommendation"]["skip_reason"] == "already_know_trick"

    # Regenerating must NOT re-suggest the snoozed, skipped, or accepted problems
    regen = client.post("/recommendations/generate").json()["items"]
    regen_codes = {i["code"] for i in regen if i["status"] == "suggested"}
    assert first["code"] not in regen_codes
    assert second["code"] not in regen_codes
    assert third["code"] not in regen_codes
    assert replacement["code"] not in regen_codes

    # Update target_rating setting
    patch_res = client.patch("/sync/settings", json={"target_rating": 1800})
    assert patch_res.status_code == 200
    assert patch_res.json()["target_rating"] == 1800
    assert client.get("/sync/state").json()["target_rating"] == 1800
