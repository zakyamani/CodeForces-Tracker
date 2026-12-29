from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from backend.cf_sync import CodeforcesClient
from backend.companion import upsert_companion_problem
from backend.db import get_connection, init_db
from backend.main import app, get_cf_client


class FakeCatalogCFClient(CodeforcesClient):
    def __init__(
        self,
        catalog_payload: dict[str, Any] | None = None,
        submissions: list[dict[str, Any]] | None = None,
        rating: int | None = 1400,
    ) -> None:
        super().__init__(min_interval_seconds=0.0, sleep_fn=lambda _: None)
        self.catalog_payload = catalog_payload or {"problems": [], "problemStatistics": []}
        self.submissions = submissions or []
        self.rating = rating
        self.catalog_calls = 0

    def fetch_problemset_problems(self) -> dict[str, Any]:
        self.catalog_calls += 1
        return self.catalog_payload

    def fetch_user_rating(self, handle: str) -> int | None:
        return self.rating

    def fetch_user_status_page(
        self, handle: str, from_index: int, count: int
    ) -> list[dict[str, Any]]:
        start = from_index - 1
        return self.submissions[start : start + count]


@pytest.fixture()
def isolated_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    db_file = tmp_path / "test_v3_1.db"
    monkeypatch.setenv("CF_TRACKER_DB_PATH", str(db_file))
    monkeypatch.setenv("CF_SYNC_COOLDOWN_SECONDS", "0")
    init_db(db_file)
    yield db_file
    app.dependency_overrides.clear()


def test_catalog_sync_ttl_and_enriches_companion_cf_problem(isolated_db: Path) -> None:
    # Seed a Codeforces problem from Companion with NULL rating & no tags
    conn = get_connection(isolated_db)
    try:
        upsert_companion_problem(
            conn,
            {
                "name": "Companion CF Problem",
                "group": "Codeforces Round 999",
                "url": "https://codeforces.com/contest/1990/problem/C",
                "timeLimit": 2000,
                "memoryLimit": 256,
            },
        )
    finally:
        conn.close()

    fake = FakeCatalogCFClient(
        catalog_payload={
            "problems": [
                {
                    "contestId": 1990,
                    "index": "C",
                    "name": "Mad MAD Sum",
                    "rating": 1500,
                    "tags": ["greedy", "implementation"],
                },
                {
                    "contestId": 1990,
                    "index": "D",
                    "name": "Grid Puzzle",
                    "rating": 1600,
                    "tags": ["dp", "greedy"],
                },
            ],
            "problemStatistics": [
                {"contestId": 1990, "index": "C", "solvedCount": 12000},
                {"contestId": 1990, "index": "D", "solvedCount": 8000},
            ],
        }
    )
    app.dependency_overrides[get_cf_client] = lambda: fake

    with TestClient(app) as client:
        first = client.post("/catalog/sync")
        assert first.status_code == 200
        body1 = first.json()
        assert body1["status"] == "synced"
        assert body1["problems_cached"] == 2
        assert body1["tags_cached"] == 4
        assert body1["enriched_problems"] == 1
        assert fake.catalog_calls == 1

        # Verify Companion CF problem was enriched with rating & tags
        items = client.get("/items").json()
        assert len(items) == 1
        assert items[0]["rating"] == 1500
        assert items[0]["tags"] == ["greedy", "implementation"]
        assert items[0]["source"] == "companion"

        # Second call within 24h TTL returns cached without re-fetching
        second = client.post("/catalog/sync")
        assert second.status_code == 200
        assert second.json()["status"] == "cached"
        assert fake.catalog_calls == 1

        # force=true bypasses TTL
        forced = client.post("/catalog/sync", params={"force": True})
        assert forced.status_code == 200
        assert forced.json()["status"] == "synced"
        assert fake.catalog_calls == 2


def test_diagnostics_filters_practice_sentinel_and_computes_coverage_gap(
    isolated_db: Path,
) -> None:
    fake = FakeCatalogCFClient(
        rating=1400,
        catalog_payload={
            "problems": [
                {"contestId": 2001, "index": "A", "name": "Cat DP 1", "rating": 1400, "tags": ["dp"]},
                {"contestId": 2001, "index": "B", "name": "Cat DP 2", "rating": 1500, "tags": ["dp"]},
                {"contestId": 2001, "index": "C", "name": "Cat Graphs 1", "rating": 1500, "tags": ["graphs"]},
                {"contestId": 2001, "index": "D", "name": "Cat Graphs 2", "rating": 1600, "tags": ["graphs"]},
                {"contestId": 2001, "index": "E", "name": "Cat Trees 1", "rating": 1700, "tags": ["trees"]},
                {"contestId": 2001, "index": "F", "name": "Out Of Band", "rating": 2400, "tags": ["fft"]},
            ],
            "problemStatistics": [],
        },
        submissions=[
            # 1) Contest AC on 1400 dp in 600s (10.0 min) after 1 WA on test 1 (passedTestCount=0)
            {
                "id": 1002,
                "contestId": 2001,
                "creationTimeSeconds": 1735001000,
                "relativeTimeSeconds": 600,
                "passedTestCount": 50,
                "verdict": "OK",
                "problem": {"contestId": 2001, "index": "A", "name": "Cat DP 1", "rating": 1400, "tags": ["dp"]},
                "author": {"participantType": "CONTESTANT"},
            },
            {
                "id": 1001,
                "contestId": 2001,
                "creationTimeSeconds": 1735000800,
                "relativeTimeSeconds": 400,
                "passedTestCount": 0,
                "verdict": "WRONG_ANSWER",
                "problem": {"contestId": 2001, "index": "A", "name": "Cat DP 1", "rating": 1400, "tags": ["dp"]},
                "author": {"participantType": "CONTESTANT"},
            },
            # 2) Virtual AC on 1500 dp in 1800s (30.0 min) after 1 WA on test 18 (passedTestCount=17)
            {
                "id": 1004,
                "contestId": 2001,
                "creationTimeSeconds": 1735002000,
                "relativeTimeSeconds": 1800,
                "passedTestCount": 40,
                "verdict": "OK",
                "problem": {"contestId": 2001, "index": "B", "name": "Cat DP 2", "rating": 1500, "tags": ["dp"]},
                "author": {"participantType": "VIRTUAL"},
            },
            {
                "id": 1003,
                "contestId": 2001,
                "creationTimeSeconds": 1735001700,
                "relativeTimeSeconds": 1500,
                "passedTestCount": 17,
                "verdict": "WRONG_ANSWER",
                "problem": {"contestId": 2001, "index": "B", "name": "Cat DP 2", "rating": 1500, "tags": ["dp"]},
                "author": {"participantType": "VIRTUAL"},
            },
            # 3) PRACTICE AC with sentinel relativeTimeSeconds = 2147483647 (MUST be ignored in speed!)
            {
                "id": 1005,
                "contestId": 2001,
                "creationTimeSeconds": 1735003000,
                "relativeTimeSeconds": 2147483647,
                "passedTestCount": 30,
                "verdict": "OK",
                "problem": {"contestId": 2001, "index": "C", "name": "Cat Graphs 1", "rating": 1500, "tags": ["graphs"]},
                "author": {"participantType": "PRACTICE"},
            },
        ],
    )
    app.dependency_overrides[get_cf_client] = lambda: fake

    with TestClient(app) as client:
        assert client.post("/catalog/sync").status_code == 200
        assert client.post("/sync", json={"handle": "diag_user"}).status_code == 200

        res = client.get("/analytics/diagnostics", params={"handle": "diag_user"})
        assert res.status_code == 200
        diag = res.json()

        assert diag["rating_base"] == 1400
        assert diag["rating_max"] == 1700
        assert diag["catalog_count"] == 6
        assert diag["avg_attempts_before_ac"] == 1.67  # (2 + 2 + 1) / 3 = 1.67
        assert diag["wa_with_test_count"] == 2

        buckets = {b["bucket"]: b["count"] for b in diag["passed_test_buckets"]}
        assert buckets == {"test_1": 1, "early_2_5": 0, "mid_6_15": 0, "late_16_plus": 1}

        # Median speed in 1400_1599 from [10.0, 30.0] = 20.0 min; sentinel PRACTICE excluded!
        assert diag["solve_speed_by_band"] == [
            {"rating_band": "1400_1599", "solve_count": 2, "median_minutes": 20.0}
        ]

        # Coverage gaps in [1400, 1700]: dp has 2/2 (gap 0), graphs has 1/2 (gap > 0), trees has 0/2 (gap > 0), fft out of band
        gap_map = {g["tag"]: g for g in diag["coverage_gaps"]}
        assert "dp" not in gap_map
        assert "fft" not in gap_map
        assert gap_map["trees"]["coverage_gap"] == 0.2
        assert gap_map["graphs"]["coverage_gap"] == 0.2
        assert gap_map["trees"]["ac_count"] == 0
        assert gap_map["graphs"]["ac_count"] == 1
