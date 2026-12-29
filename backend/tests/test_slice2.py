from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from backend.cf_sync import CodeforcesClient
from backend.db import init_db
from backend.main import app, get_cf_client


class FakeCodeforcesClient(CodeforcesClient):
    def __init__(
        self,
        rating: int | None,
        submissions: list[dict[str, Any]],
    ) -> None:
        super().__init__(min_interval_seconds=0.0, sleep_fn=lambda _: None)
        self.rating = rating
        self.submissions = submissions
        self.status_calls: list[tuple[str, int, int]] = []

    def fetch_user_rating(self, handle: str) -> int | None:
        return self.rating

    def fetch_user_status_page(
        self, handle: str, from_index: int, count: int
    ) -> list[dict[str, Any]]:
        self.status_calls.append((handle, from_index, count))
        start = from_index - 1
        end = start + count
        return self.submissions[start:end]


def _make_submission(
    sub_id: int,
    contest_id: int,
    index: str,
    name: str,
    verdict: str,
    participant_type: str,
    *,
    rating: int | None = 1500,
    tags: list[str] | None = None,
    creation_ts: int = 1735000000,
) -> dict[str, Any]:
    problem: dict[str, Any] = {
        "contestId": contest_id,
        "index": index,
        "name": name,
        "tags": tags if tags is not None else ["dp", "greedy"],
    }
    if rating is not None:
        problem["rating"] = rating
    return {
        "id": sub_id,
        "contestId": contest_id,
        "creationTimeSeconds": creation_ts,
        "problem": problem,
        "author": {"participantType": participant_type},
        "programmingLanguage": "GNU C++20",
        "verdict": verdict,
        "timeConsumedMillis": 124,
        "memoryConsumedBytes": 4096000,
    }


@pytest.fixture()
def isolated_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    db_file = tmp_path / "test_slice2.db"
    monkeypatch.setenv("CF_TRACKER_DB_PATH", str(db_file))
    monkeypatch.setenv("CF_SYNC_COOLDOWN_SECONDS", "0")
    init_db(db_file)
    yield db_file
    app.dependency_overrides.clear()


def test_sync_separates_participant_types_and_ignores_manager_spectator(
    isolated_db: Path,
) -> None:
    submissions = [
        _make_submission(
            106, 2000, "A", "Solved Contest", "OK", "CONTESTANT", rating=800, creation_ts=1735000600
        ),
        _make_submission(
            105,
            2000,
            "B",
            "Unsolved Contest",
            "WRONG_ANSWER",
            "CONTESTANT",
            rating=None,
            tags=["math"],
            creation_ts=1735000500,
        ),
        _make_submission(
            104,
            2001,
            "C",
            "Unsolved Virtual",
            "TIME_LIMIT_EXCEEDED",
            "VIRTUAL",
            rating=1700,
            tags=["graphs", "bfs"],
            creation_ts=1735000400,
        ),
        _make_submission(
            103,
            2002,
            "D",
            "Unsolved Practice",
            "RUNTIME_ERROR",
            "PRACTICE",
            rating=1900,
            tags=["trees"],
            creation_ts=1735000300,
        ),
        _make_submission(
            102, 2003, "E", "Manager Sub", "WRONG_ANSWER", "MANAGER", rating=2100
        ),
        _make_submission(
            101, 2004, "F", "Spectator Sub", "WRONG_ANSWER", "SPECTATOR", rating=2200
        ),
    ]
    fake_client = FakeCodeforcesClient(rating=1642, submissions=submissions)
    app.dependency_overrides[get_cf_client] = lambda: fake_client

    with TestClient(app) as client:
        res = client.post("/sync", json={"handle": "tourist_test"})
        assert res.status_code == 200
        body = res.json()
        assert body["handle"] == "tourist_test"
        assert body["current_rating"] == 1642
        assert body["last_submission_id"] == 106
        assert body["new_upsolve_items"] == 3
        assert body["newly_ac_count"] == 0

        items_res = client.get("/items")
        assert items_res.status_code == 200
        items_by_code = {item["code"]: item for item in items_res.json()}

        assert set(items_by_code.keys()) == {"2000B", "2001C", "2002D"}
        assert items_by_code["2000B"]["source"] == "auto_contest"
        assert items_by_code["2000B"]["rating"] is None
        assert items_by_code["2000B"]["tags"] == ["math"]
        assert items_by_code["2001C"]["source"] == "auto_contest"
        assert items_by_code["2001C"]["tags"] == ["bfs", "graphs"]
        assert items_by_code["2002D"]["source"] == "auto_practice"

        state_res = client.get("/sync/state")
        assert state_res.status_code == 200
        state = state_res.json()
        assert state["handle"] == "tourist_test"
        assert state["current_rating"] == 1642
        assert state["last_submission_id"] == 106
        assert state["last_synced_at"] is not None


def test_incremental_sync_updates_null_rating_handles_duplicates_and_detects_new_ac(
    isolated_db: Path,
) -> None:
    initial_subs = [
        _make_submission(
            200,
            2010,
            "C",
            "Unrated Initially",
            "WRONG_ANSWER",
            "OUT_OF_COMPETITION",
            rating=None,
            tags=["binary search"],
            creation_ts=1735001000,
        ),
    ]
    app.dependency_overrides[get_cf_client] = lambda: FakeCodeforcesClient(1500, initial_subs)

    with TestClient(app) as client:
        first_sync = client.post("/sync", json={"handle": "cp_user"})
        assert first_sync.status_code == 200
        assert first_sync.json()["new_upsolve_items"] == 1

        # Second sync includes a new AC submission (id=205) with updated rating=1600,
        # plus an older duplicate submission (id=200) that must stop incremental scan.
        second_subs = [
            _make_submission(
                205,
                2010,
                "C",
                "Unrated Initially",
                "OK",
                "PRACTICE",
                rating=1600,
                tags=["binary search", "two pointers"],
                creation_ts=1735005000,
            ),
            _make_submission(
                200,
                2010,
                "C",
                "Unrated Initially",
                "WRONG_ANSWER",
                "OUT_OF_COMPETITION",
                rating=None,
                creation_ts=1735001000,
            ),
        ]
        app.dependency_overrides[get_cf_client] = lambda: FakeCodeforcesClient(1540, second_subs)

        second_sync = client.post("/sync", json={"handle": "cp_user"})
        assert second_sync.status_code == 200
        second_body = second_sync.json()
        assert second_body["fetched_submissions"] == 1
        assert second_body["new_submissions"] == 1
        assert second_body["updated_ratings"] == 1
        assert second_body["newly_ac_count"] == 1
        assert second_body["last_submission_id"] == 205

        items = client.get("/items").json()
        assert len(items) == 1
        assert items[0]["code"] == "2010C"
        assert items[0]["rating"] == 1600
        assert items[0]["first_ac_at"] is not None
        assert items[0]["tags"] == ["binary search", "two pointers"]


def test_sync_cooldown_returns_429(
    isolated_db: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("CF_SYNC_COOLDOWN_SECONDS", "30")
    app.dependency_overrides[get_cf_client] = lambda: FakeCodeforcesClient(1400, [])

    with TestClient(app) as client:
        first = client.post("/sync", json={"handle": "fast_clicker"})
        assert first.status_code == 200

        second = client.post("/sync", json={"handle": "fast_clicker"})
        assert second.status_code == 429
        assert "Wait" in second.json()["detail"]


def test_switching_handle_clears_previous_synced_data_and_preserves_manual(
    isolated_db: Path,
) -> None:
    subs_a = [
        _make_submission(
            301, 2050, "A", "Handle A Contest", "WRONG_ANSWER", "CONTESTANT", rating=1400
        ),
        _make_submission(
            302, 2050, "B", "Handle A Practice", "WRONG_ANSWER", "PRACTICE", rating=1600
        ),
    ]
    subs_b = [
        _make_submission(
            401, 2060, "C", "Handle B Contest", "WRONG_ANSWER", "CONTESTANT", rating=1800
        ),
    ]

    with TestClient(app) as client:
        # Add 1 manual item first
        manual_res = client.post(
            "/items",
            json={
                "url": "https://codeforces.com/contest/1999/problem/A",
                "name": "Manual Keep",
                "rating": 1200,
            },
        )
        assert manual_res.status_code == 201

        # Sync handle A
        app.dependency_overrides[get_cf_client] = lambda: FakeCodeforcesClient(1450, subs_a)
        res_a = client.post("/sync", json={"handle": "handle_a"})
        assert res_a.status_code == 200
        codes_a = {item["code"] for item in client.get("/items").json()}
        assert codes_a == {"1999A", "2050A", "2050B"}

        # Switch to handle B
        app.dependency_overrides[get_cf_client] = lambda: FakeCodeforcesClient(1820, subs_b)
        res_b = client.post("/sync", json={"handle": "handle_b"})
        assert res_b.status_code == 200
        items_b = client.get("/items").json()
        codes_b = {item["code"] for item in items_b}
        assert codes_b == {"1999A", "2060C"}

        state = client.get("/sync/state").json()
        assert state["handle"] == "handle_b"
        assert state["current_rating"] == 1820
