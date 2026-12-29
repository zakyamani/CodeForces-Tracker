from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.db import init_db
from backend.main import app


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    db_file = tmp_path / "test_v3_4.db"
    monkeypatch.setenv("CF_TRACKER_DB_PATH", str(db_file))
    init_db(db_file)
    with TestClient(app) as test_client:
        yield test_client


def test_concept_notes_crud_and_filters(client: TestClient) -> None:
    n1 = client.post(
        "/notes",
        json={
            "title": "Watch out for 1LL overflow in binary search",
            "tag": "binary search",
            "category": "pitfall",
            "content_md": "Always compute mid = l + (r - l) / 2 and cast products to long long.",
        },
    )
    assert n1.status_code == 201
    n1_id = n1.json()["id"]

    n2 = client.post(
        "/notes",
        json={
            "title": "Tree rerooting DP pattern",
            "tag": "dp",
            "category": "pattern",
            "content_md": "First DFS computes subtree answers; second DFS pushes parent contribution.",
        },
    )
    assert n2.status_code == 201

    # Filter by tag
    by_tag = client.get("/notes", params={"tag": "binary search"}).json()
    assert len(by_tag) == 1
    assert by_tag[0]["id"] == n1_id

    # Filter by category
    by_cat = client.get("/notes", params={"category": "pitfall"}).json()
    assert len(by_cat) == 1
    assert by_cat[0]["id"] == n1_id

    # Full-text search
    by_q = client.get("/notes", params={"q": "rerooting"}).json()
    assert len(by_q) == 1
    assert by_q[0]["tag"] == "dp"

    # Update note
    upd = client.put(
        f"/notes/{n1_id}",
        json={"title": "Overflow pitfall in binary search", "category": "pitfall"},
    )
    assert upd.status_code == 200
    assert upd.json()["title"] == "Overflow pitfall in binary search"

    # Delete note
    assert client.delete(f"/notes/{n1_id}").status_code == 204
    assert client.delete(f"/notes/{n1_id}").status_code == 404
    assert len(client.get("/notes").json()) == 1
