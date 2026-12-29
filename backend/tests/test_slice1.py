from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.db import init_db
from backend.main import app


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    db_file = tmp_path / "test_tracker.db"
    monkeypatch.setenv("CF_TRACKER_DB_PATH", str(db_file))
    init_db(db_file)
    with TestClient(app) as test_client:
        yield test_client


def test_health_check(client: TestClient) -> None:
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "database": "ok"}


def test_create_and_list_items_both_url_formats(client: TestClient) -> None:
    first = client.post(
        "/items",
        json={
            "url": "https://codeforces.com/contest/1920/problem/c",
            "name": "Partitioning the Array",
            "rating": 1600,
            "root_cause": "math_proof",
            "pitfall_note": "Lupa cek GCD selisih antar elemen yang sejajar modulo k.",
        },
    )
    assert first.status_code == 201
    first_data = first.json()
    assert first_data["contest_id"] == 1920
    assert first_data["problem_index"] == "C"
    assert first_data["code"] == "1920C"
    assert first_data["name"] == "Partitioning the Array"
    assert first_data["rating"] == 1600
    assert first_data["url"] == "https://codeforces.com/contest/1920/problem/C"
    assert first_data["source"] == "manual"
    assert first_data["status"] == "to_upsolve"
    assert first_data["root_cause"] == "math_proof"

    second = client.post(
        "/items",
        json={
            "url": "https://www.codeforces.com/problemset/problem/1955/D/",
            "name": "",
            "rating": None,
            "root_cause": None,
            "pitfall_note": "",
        },
    )
    assert second.status_code == 201
    second_data = second.json()
    assert second_data["contest_id"] == 1955
    assert second_data["problem_index"] == "D"
    assert second_data["name"] == "Problem 1955D"
    assert second_data["rating"] is None
    assert second_data["url"] == "https://codeforces.com/contest/1955/problem/D"

    listed = client.get("/items")
    assert listed.status_code == 200
    items = listed.json()
    assert len(items) == 2
    assert items[0]["code"] == "1955D"
    assert items[1]["code"] == "1920C"


@pytest.mark.parametrize(
    "bad_url",
    [
        "",
        "not-a-url",
        "ftp://codeforces.com/contest/1920/problem/A",
        "https://atcoder.jp/contests/abc300/tasks/abc300_a",
        "https://codeforces.com/contest/1920",
        "https://codeforces.com/contest/abc/problem/A",
        "https://codeforces.com/problemset/problem/1920",
        "https://codeforces.com/contest/0/problem/A",
    ],
)
def test_reject_invalid_urls(client: TestClient, bad_url: str) -> None:
    response = client.post("/items", json={"url": bad_url})
    assert response.status_code == 422


def test_reject_duplicate_problem_across_url_formats(client: TestClient) -> None:
    first = client.post(
        "/items",
        json={"url": "https://codeforces.com/contest/1800/problem/E2"},
    )
    assert first.status_code == 201

    duplicate = client.post(
        "/items",
        json={"url": "https://codeforces.com/problemset/problem/1800/e2"},
    )
    assert duplicate.status_code == 409
    assert "1800E2" in duplicate.json()["detail"]

    listed = client.get("/items")
    assert len(listed.json()) == 1


def test_reject_invalid_root_cause(client: TestClient) -> None:
    response = client.post(
        "/items",
        json={
            "url": "https://codeforces.com/contest/1900/problem/A",
            "root_cause": "random_cause",
        },
    )
    assert response.status_code == 422
