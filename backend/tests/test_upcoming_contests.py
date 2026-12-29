from urllib.parse import parse_qs, urlparse

from fastapi.testclient import TestClient

from backend.cf_sync import clear_upcoming_contests_cache
from backend.main import app, get_cf_client


class FakeContestClient:
    def __init__(self, contests: list[dict]) -> None:
        self._contests = contests
        self.calls = 0

    def fetch_contest_list(self, gym: bool = False) -> list[dict]:
        self.calls += 1
        return list(self._contests)


def test_upcoming_contests_filters_sorts_builds_gcal_url_and_caches() -> None:
    clear_upcoming_contests_cache()
    fake = FakeContestClient(
        [
            {
                "id": 2100,
                "name": "Finished Round",
                "type": "CF",
                "phase": "FINISHED",
                "durationSeconds": 7200,
                "startTimeSeconds": 1700000000,
            },
            {
                "id": 2102,
                "name": "Codeforces Round 999 (Div. 2)",
                "type": "CF",
                "phase": "BEFORE",
                "durationSeconds": 7200,
                "startTimeSeconds": 1800010000,
                "relativeTimeSeconds": -86400,
            },
            {
                "id": 2101,
                "name": "Educational Codeforces Round 180",
                "type": "ICPC",
                "phase": "BEFORE",
                "durationSeconds": 7200,
                "startTimeSeconds": 1800000000,
                "relativeTimeSeconds": -3600,
            },
            {
                "id": 2103,
                "name": "Live Coding Round",
                "type": "CF",
                "phase": "CODING",
                "durationSeconds": 9000,
                "startTimeSeconds": 1799990000,
                "relativeTimeSeconds": 1200,
            },
        ]
    )

    app.dependency_overrides[get_cf_client] = lambda: fake
    try:
        with TestClient(app) as client:
            res1 = client.get("/contests/upcoming")
            assert res1.status_code == 200
            data1 = res1.json()
            assert data1["cached"] is False
            assert fake.calls == 1

            contests = data1["contests"]
            assert [c["id"] for c in contests] == [2103, 2101, 2102]
            assert contests[0]["phase"] == "CODING"
            assert contests[1]["contest_type"] == "ICPC"
            assert contests[1]["url"] == "https://codeforces.com/contests/2101"

            # Verify Google Calendar URL format
            parsed = urlparse(contests[1]["google_calendar_url"])
            assert parsed.scheme == "https"
            assert parsed.netloc == "calendar.google.com"
            assert parsed.path == "/calendar/render"
            qs = parse_qs(parsed.query)
            assert qs["action"] == ["TEMPLATE"]
            assert qs["text"] == ["Educational Codeforces Round 180"]
            assert qs["location"] == ["https://codeforces.com/contests/2101"]
            assert qs["dates"] == ["20270115T080000Z/20270115T100000Z"]

            # Second request uses TTL cache
            res2 = client.get("/contests/upcoming")
            assert res2.status_code == 200
            assert res2.json()["cached"] is True
            assert fake.calls == 1

            # force=true bypasses cache
            res3 = client.get("/contests/upcoming?force=true&limit=2")
            assert res3.status_code == 200
            data3 = res3.json()
            assert data3["cached"] is False
            assert len(data3["contests"]) == 2
            assert fake.calls == 2
    finally:
        app.dependency_overrides.clear()
        clear_upcoming_contests_cache()
