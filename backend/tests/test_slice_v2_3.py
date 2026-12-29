from __future__ import annotations

import json
import sqlite3
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from backend.companion import (
    CompanionEventHub,
    MAX_COMPANION_BODY_BYTES,
    create_companion_server,
    parse_multi_platform_url,
    upsert_companion_problem,
    validate_companion_origin,
)
from backend.db import get_connection, init_db


@pytest.mark.parametrize(
    ("raw_url", "expected_platform", "expected_ext_id", "expected_cid", "expected_idx"),
    [
        (
            "https://codeforces.com/contest/1920/problem/c",
            "codeforces",
            "cf:1920:C",
            1920,
            "C",
        ),
        (
            "https://www.codeforces.com/problemset/problem/1955/D",
            "codeforces",
            "cf:1955:D",
            1955,
            "D",
        ),
        (
            "https://codeforces.com/gym/104438/problem/e",
            "codeforces_gym",
            "cfgym:104438:E",
            104438,
            "E",
        ),
        (
            "https://atcoder.jp/contests/abc350/tasks/abc350_d",
            "atcoder",
            "ac:abc350:abc350_d",
            None,
            "ABC350_D",
        ),
        (
            "https://cses.fi/problemset/task/1634",
            "cses",
            "cses:1634",
            None,
            "1634",
        ),
        (
            "https://tlx.toki.id/problems/osn-2023/1A",
            "tlx",
            "tlx:osn-2023:1a",
            None,
            "1A",
        ),
    ],
)
def test_multi_platform_url_parser(
    raw_url: str,
    expected_platform: str,
    expected_ext_id: str,
    expected_cid: int | None,
    expected_idx: str | None,
) -> None:
    parsed = parse_multi_platform_url(raw_url)
    assert parsed.platform == expected_platform
    assert parsed.external_id == expected_ext_id
    assert parsed.contest_id == expected_cid
    assert parsed.problem_index == expected_idx


def test_multi_platform_parser_sha1_fallback() -> None:
    first = parse_multi_platform_url("https://example.org/problems/weird-task-42")
    second = parse_multi_platform_url("https://example.org/problems/weird-task-42")
    assert first.platform == "other"
    assert first.external_id.startswith("other:")
    assert first.external_id == second.external_id
    assert first.contest_id is None
    assert first.problem_index is None


def test_validate_companion_origin() -> None:
    assert validate_companion_origin(None) is True
    assert validate_companion_origin("") is True
    assert validate_companion_origin("chrome-extension://abcdef") is True
    assert validate_companion_origin("moz-extension://123456") is True
    assert validate_companion_origin("https://evil.com") is False
    assert validate_companion_origin("http://evil.com") is False


def test_idempotent_upsert_preserves_sr_state_and_notes(tmp_path: Path) -> None:
    db_file = tmp_path / "test_companion_upsert.db"
    init_db(db_file)

    conn = get_connection(db_file)
    try:
        first = upsert_companion_problem(
            conn,
            {
                "name": "New Friends",
                "group": "AtCoder - ABC350",
                "url": "https://atcoder.jp/contests/abc350/tasks/abc350_d",
                "timeLimit": 2000,
                "memoryLimit": 1024,
                "batch": {"id": "batch-1", "size": 2},
            },
        )
        assert first["created"] is True
        assert first["platform"] == "atcoder"

        # Simulate user adding a pitfall note and SR progress
        conn.execute(
            """
            UPDATE upsolve_items
            SET pitfall_note = 'Use DSU component sizes.',
                sr_repetitions = 3,
                sr_ease_factor = 2.7
            WHERE id = ?
            """,
            (first["item_id"],),
        )
        # Clear one metadata column to verify NULL enrichment works
        conn.execute(
            "UPDATE problems SET memory_limit_mb = NULL WHERE id = ?",
            (first["problem_id"],),
        )
        conn.commit()

        second = upsert_companion_problem(
            conn,
            {
                "name": "New Friends (Renamed)",
                "group": "AtCoder - ABC350",
                "url": "https://atcoder.jp/contests/abc350/tasks/abc350_d",
                "timeLimit": 9999,
                "memoryLimit": 512,
                "batch": {"id": "batch-2", "size": 1},
            },
        )
        assert second["created"] is False
        assert second["item_id"] == first["item_id"]

        item_row = conn.execute(
            "SELECT pitfall_note, sr_repetitions, sr_ease_factor FROM upsolve_items WHERE id = ?",
            (first["item_id"],),
        ).fetchone()
        assert item_row["pitfall_note"] == "Use DSU component sizes."
        assert item_row["sr_repetitions"] == 3
        assert item_row["sr_ease_factor"] == 2.7

        prob_row = conn.execute(
            "SELECT time_limit_ms, memory_limit_mb FROM problems WHERE id = ?",
            (first["problem_id"],),
        ).fetchone()
        assert prob_row["time_limit_ms"] == 2000  # kept non-NULL value
        assert prob_row["memory_limit_mb"] == 512  # enriched previously NULL value
    finally:
        conn.close()


def test_companion_http_listener_security_and_ingestion(tmp_path: Path) -> None:
    db_file = tmp_path / "test_companion_http.db"
    init_db(db_file)

    hub = CompanionEventHub()
    server = create_companion_server(lambda: get_connection(db_file), hub, port=0)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        url = f"http://127.0.0.1:{port}/"
        payload = json.dumps(
            {
                "name": "Minimizing Coins",
                "group": "CSES - Dynamic Programming",
                "url": "https://cses.fi/problemset/task/1634",
                "timeLimit": 1000,
                "memoryLimit": 512,
                "batch": {"id": "cses-b1", "size": 1},
            }
        ).encode("utf-8")

        # 1) Reject Origin: https://evil.com with 403
        evil_req = urllib.request.Request(
            url,
            data=payload,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "Origin": "https://evil.com",
            },
        )
        with pytest.raises(urllib.error.HTTPError) as exc_info:
            urllib.request.urlopen(evil_req, timeout=5)
        assert exc_info.value.code == 403

        # 2) Reject oversized payload (> 1 MB) with 413
        big_req = urllib.request.Request(
            url,
            data=b"{" + b" " * MAX_COMPANION_BODY_BYTES + b"}",
            method="POST",
            headers={"Content-Type": "application/json"},
        )
        with pytest.raises(urllib.error.HTTPError) as big_exc:
            urllib.request.urlopen(big_req, timeout=5)
        assert big_exc.value.code == 413

        # 3) Accept valid local POST with no Origin
        ok_req = urllib.request.Request(
            url,
            data=payload,
            method="POST",
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(ok_req, timeout=5) as resp:
            assert resp.status == 200
            body = json.loads(resp.read().decode("utf-8"))
            assert body["platform"] == "cses"
            assert body["external_id"] == "cses:1634"
            assert body["created"] is True
            assert hub.total_captured == 1
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2.0)


def test_legacy_v1_db_migrates_with_backup_and_passes_fk_check(tmp_path: Path) -> None:
    legacy_db = tmp_path / "legacy_tracker.db"
    conn = sqlite3.connect(str(legacy_db))
    conn.executescript(
        """
        PRAGMA foreign_keys = ON;
        CREATE TABLE problems (
            id              INTEGER PRIMARY KEY AUTOINCREMENT,
            contest_id      INTEGER NOT NULL,
            problem_index   TEXT NOT NULL,
            name            TEXT NOT NULL,
            rating          INTEGER,
            url             TEXT NOT NULL,
            UNIQUE (contest_id, problem_index)
        );
        CREATE TABLE upsolve_items (
            id                    INTEGER PRIMARY KEY AUTOINCREMENT,
            problem_id            INTEGER NOT NULL UNIQUE,
            source                TEXT NOT NULL CHECK (source IN ('auto_contest', 'auto_practice', 'manual')),
            status                TEXT NOT NULL DEFAULT 'to_upsolve',
            root_cause            TEXT,
            pitfall_note          TEXT NOT NULL DEFAULT '',
            contest_attempted_at  TEXT,
            first_ac_at           TEXT,
            sr_repetitions        INTEGER NOT NULL DEFAULT 0,
            sr_interval_days      REAL NOT NULL DEFAULT 0,
            sr_ease_factor        REAL NOT NULL DEFAULT 2.5,
            sr_lapses             INTEGER NOT NULL DEFAULT 0,
            last_reviewed_at      TEXT,
            next_due_at           TEXT,
            priority_boost        INTEGER NOT NULL DEFAULT 0,
            created_at            TEXT NOT NULL,
            updated_at            TEXT NOT NULL,
            FOREIGN KEY (problem_id) REFERENCES problems(id) ON DELETE CASCADE
        );
        INSERT INTO problems (contest_id, problem_index, name, rating, url)
        VALUES (1920, 'C', 'Partitioning the Array', 1600, 'https://codeforces.com/contest/1920/problem/C');
        INSERT INTO upsolve_items (problem_id, source, created_at, updated_at)
        VALUES (1, 'manual', '2026-12-29T00:00:00Z', '2026-12-29T00:00:00Z');
        """
    )
    conn.commit()
    conn.close()

    init_db(legacy_db)

    backups = list(tmp_path.glob("legacy_tracker.backup.*.db"))
    assert len(backups) == 1

    migrated = get_connection(legacy_db)
    try:
        assert migrated.execute("PRAGMA foreign_key_check;").fetchall() == []
        row = migrated.execute("SELECT platform, external_id, contest_id, problem_index FROM problems WHERE id = 1").fetchone()
        assert row["platform"] == "codeforces"
        assert row["external_id"] == "cf:1920:C"
        assert row["contest_id"] == 1920
        assert row["problem_index"] == "C"

        # Verify 'companion' source is now accepted by CHECK constraint
        migrated.execute(
            """
            INSERT INTO problems (platform, external_id, name, url)
            VALUES ('atcoder', 'ac:abc300:abc300_a', 'N-choice question', 'https://atcoder.jp/contests/abc300/tasks/abc300_a')
            """
        )
        migrated.execute(
            """
            INSERT INTO upsolve_items (problem_id, source, created_at, updated_at)
            VALUES (2, 'companion', '2026-12-29T00:00:00Z', '2026-12-29T00:00:00Z')
            """
        )
        migrated.commit()
    finally:
        migrated.close()
