from fastapi.testclient import TestClient

from backend.main import app, get_cf_client
from backend.rating_predictor import clear_rating_predictor_caches


class FakePredictorClient:
    def __init__(self) -> None:
        self.contests = [
            {
                "id": 2301,
                "name": "Good Bye 2026",
                "phase": "PENDING_SYSTEM_TEST",
                "startTimeSeconds": 1798554900,
                "durationSeconds": 10800,
            },
            {
                "id": 2306,
                "name": "Hello 2027",
                "phase": "BEFORE",
                "startTimeSeconds": 1799159700,
                "durationSeconds": 10800,
            },
        ]
        self.standings = {
            "contest": {"id": 2301, "name": "Good Bye 2026", "phase": "PENDING_SYSTEM_TEST"},
            "rows": [
                {"rank": 1, "points": 6000, "penalty": 120, "party": {"members": [{"handle": "underdog"}]}},
                {"rank": 2, "points": 5000, "penalty": 150, "party": {"members": [{"handle": "mid_user"}]}},
                {"rank": 3, "points": 4000, "penalty": 180, "party": {"members": [{"handle": "high_rated_1"}]}},
                {"rank": 4, "points": 3000, "penalty": 200, "party": {"members": [{"handle": "high_rated_2"}]}},
                {"rank": 5, "points": 2000, "penalty": 220, "party": {"members": [{"handle": "high_rated_3"}]}},
            ],
        }
        self.rated_users = [
            {"handle": "underdog", "rating": 1400},
            {"handle": "mid_user", "rating": 1600},
            {"handle": "high_rated_1", "rating": 2000},
            {"handle": "high_rated_2", "rating": 2100},
            {"handle": "high_rated_3", "rating": 2200},
        ]

    def fetch_contest_list(self, gym: bool = False) -> list[dict]:
        return list(self.contests)

    def fetch_contest_standings(self, contest_id: int, *, show_unofficial: bool = False) -> dict:
        return self.standings

    def fetch_rated_list(self, *, active_only: bool = True) -> list[dict]:
        return list(self.rated_users)

    def fetch_user_info(self, handle: str) -> dict | None:
        for u in self.rated_users:
            if u["handle"].lower() == handle.lower():
                return u
        return None


def test_rating_predictor_contests_and_elo_direction() -> None:
    clear_rating_predictor_caches()
    fake = FakePredictorClient()
    app.dependency_overrides[get_cf_client] = lambda: fake
    try:
        with TestClient(app) as client:
            # 1) Lists only started/finished contests (excludes BEFORE)
            c_res = client.get("/rating-predictor/contests")
            assert c_res.status_code == 200
            contests = c_res.json()
            assert [c["id"] for c in contests] == [2301]

            # 2) Underdog (1400) placing #1 must gain significant rating
            up_res = client.get("/rating-predictor/predict", params={"contest_id": 2301, "handle": "UNDERDOG"})
            assert up_res.status_code == 200
            up = up_res.json()
            assert up["handle"] == "underdog"
            assert up["old_rating"] == 1400
            assert up["predicted_delta"] > 0
            assert up["predicted_new_rating"] == up["old_rating"] + up["predicted_delta"]
            assert up["performance"] > 1400
            assert any(r["is_target"] and r["handle"] == "underdog" for r in up["nearby_standings"])

            # 3) High-rated (2200) placing last (#5) must lose rating
            down_res = client.get("/rating-predictor/predict", params={"contest_id": 2301, "handle": "high_rated_3"})
            assert down_res.status_code == 200
            down = down_res.json()
            assert down["predicted_delta"] < 0
            assert down["predicted_new_rating"] < 2200

            # 4) Handle not in official standings returns 404
            miss = client.get("/rating-predictor/predict", params={"contest_id": 2301, "handle": "ghost_user"})
            assert miss.status_code == 404
    finally:
        app.dependency_overrides.clear()
        clear_rating_predictor_caches()
