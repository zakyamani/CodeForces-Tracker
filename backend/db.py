from __future__ import annotations

import os
import shutil
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

DEFAULT_DB_PATH = Path(__file__).resolve().parent / "cf_tracker.db"

SCHEMA_SQL = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS sync_state (
    handle                  TEXT PRIMARY KEY,
    current_rating          INTEGER,
    last_submission_id      INTEGER NOT NULL DEFAULT 0,
    daily_review_cap        INTEGER NOT NULL DEFAULT 3 CHECK (daily_review_cap BETWEEN 1 AND 20),
    target_rating           INTEGER DEFAULT 1600,
    last_synced_at          TEXT,
    last_catalog_synced_at  TEXT
);

CREATE TABLE IF NOT EXISTS problems (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    platform        TEXT NOT NULL DEFAULT 'codeforces'
                    CHECK (platform IN ('codeforces', 'codeforces_gym', 'atcoder', 'cses', 'tlx', 'other')),
    external_id     TEXT,
    contest_id      INTEGER,
    problem_index   TEXT,
    name            TEXT NOT NULL,
    rating          INTEGER,
    group_name      TEXT,
    time_limit_ms   INTEGER,
    memory_limit_mb INTEGER,
    url             TEXT NOT NULL,
    UNIQUE (platform, external_id)
);

CREATE TABLE IF NOT EXISTS problem_tags (
    problem_id  INTEGER NOT NULL,
    tag         TEXT NOT NULL,
    PRIMARY KEY (problem_id, tag),
    FOREIGN KEY (problem_id) REFERENCES problems(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS cf_submissions (
    submission_id           INTEGER PRIMARY KEY,
    problem_id              INTEGER NOT NULL,
    handle                  TEXT NOT NULL,
    verdict                 TEXT,
    participant_type        TEXT,
    programming_language    TEXT,
    time_consumed_ms        INTEGER,
    memory_consumed_bytes   INTEGER,
    relative_time_seconds   INTEGER,
    passed_test_count       INTEGER,
    submitted_at            TEXT NOT NULL,
    FOREIGN KEY (problem_id) REFERENCES problems(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS upsolve_items (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    problem_id            INTEGER NOT NULL UNIQUE,
    source                TEXT NOT NULL CHECK (source IN ('auto_contest', 'auto_practice', 'manual', 'companion')),
    status                TEXT NOT NULL DEFAULT 'to_upsolve'
                          CHECK (status IN ('to_upsolve', 'reviewing', 'mastered', 'archived')),
    root_cause            TEXT CHECK (
                          root_cause IS NULL OR root_cause IN (
                              'observation', 'edge_case', 'implementation',
                              'algorithm_gap', 'math_proof', 'time_management'
                          )),
    pitfall_note          TEXT NOT NULL DEFAULT '',
    contest_attempted_at  TEXT,
    first_ac_at           TEXT,

    sr_repetitions        INTEGER NOT NULL DEFAULT 0 CHECK (sr_repetitions >= 0),
    sr_interval_days      REAL NOT NULL DEFAULT 0 CHECK (sr_interval_days >= 0),
    sr_ease_factor        REAL NOT NULL DEFAULT 2.5 CHECK (sr_ease_factor >= 1.3),
    sr_lapses             INTEGER NOT NULL DEFAULT 0 CHECK (sr_lapses >= 0),
    last_reviewed_at      TEXT,
    next_due_at           TEXT,

    priority_boost        INTEGER NOT NULL DEFAULT 0,
    created_at            TEXT NOT NULL,
    updated_at            TEXT NOT NULL,
    FOREIGN KEY (problem_id) REFERENCES problems(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS problem_hints (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    upsolve_item_id  INTEGER NOT NULL,
    hint_order       INTEGER NOT NULL CHECK (hint_order >= 1),
    hint_type        TEXT NOT NULL CHECK (
                     hint_type IN ('observation', 'key_idea', 'complexity', 'solution_outline')),
    content          TEXT NOT NULL,
    UNIQUE (upsolve_item_id, hint_order),
    FOREIGN KEY (upsolve_item_id) REFERENCES upsolve_items(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS review_logs (
    id                     INTEGER PRIMARY KEY AUTOINCREMENT,
    upsolve_item_id        INTEGER NOT NULL,
    reviewed_at            TEXT NOT NULL,
    review_mode            TEXT NOT NULL CHECK (review_mode IN ('mental', 'full_code')),
    quality_raw            INTEGER NOT NULL CHECK (quality_raw BETWEEN 0 AND 5),
    quality_eff            INTEGER NOT NULL CHECK (quality_eff BETWEEN 0 AND 5),
    hints_used             INTEGER NOT NULL DEFAULT 0 CHECK (hints_used >= 0),
    used_solution_outline  INTEGER NOT NULL DEFAULT 0 CHECK (used_solution_outline IN (0, 1)),
    solve_minutes          INTEGER CHECK (solve_minutes IS NULL OR solve_minutes >= 0),
    prev_interval_days     REAL NOT NULL,
    new_interval_days      REAL NOT NULL,
    prev_ease_factor       REAL NOT NULL,
    new_ease_factor        REAL NOT NULL,
    prev_repetitions       INTEGER,
    prev_lapses            INTEGER,
    prev_next_due_at       TEXT,
    prev_status            TEXT,
    reverted_at            TEXT,
    notes                  TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (upsolve_item_id) REFERENCES upsolve_items(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS cf_catalog_problems (
    contest_id      INTEGER NOT NULL,
    problem_index   TEXT NOT NULL,
    name            TEXT NOT NULL,
    rating          INTEGER,
    solved_count    INTEGER NOT NULL DEFAULT 0,
    url             TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    PRIMARY KEY (contest_id, problem_index)
);

CREATE TABLE IF NOT EXISTS cf_catalog_tags (
    contest_id      INTEGER NOT NULL,
    problem_index   TEXT NOT NULL,
    tag             TEXT NOT NULL,
    PRIMARY KEY (contest_id, problem_index, tag),
    FOREIGN KEY (contest_id, problem_index)
        REFERENCES cf_catalog_problems(contest_id, problem_index) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS recommendations (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    contest_id      INTEGER NOT NULL,
    problem_index   TEXT NOT NULL,
    mode            TEXT NOT NULL CHECK (mode IN ('weakness_attack', 'speed_drill', 'stretch', 'mashup')),
    score           REAL NOT NULL,
    reasons_json    TEXT NOT NULL DEFAULT '[]',
    status          TEXT NOT NULL DEFAULT 'suggested'
                    CHECK (status IN ('suggested', 'accepted', 'skipped', 'snoozed', 'completed')),
    skip_reason     TEXT,
    snooze_until    TEXT,
    created_at      TEXT NOT NULL,
    resolved_at     TEXT,
    FOREIGN KEY (contest_id, problem_index)
        REFERENCES cf_catalog_problems(contest_id, problem_index)
);

CREATE TABLE IF NOT EXISTS training_sessions (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    title           TEXT NOT NULL,
    session_type    TEXT NOT NULL CHECK (session_type IN ('speed_drill', 'mashup', 'virtual_contest')),
    duration_min    INTEGER NOT NULL,
    started_at      TEXT,
    ended_at        TEXT,
    problem_refs    TEXT NOT NULL,
    reflection      TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS concept_notes (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    title           TEXT NOT NULL,
    tag             TEXT NOT NULL,
    category        TEXT NOT NULL CHECK (category IN ('pattern', 'lemma', 'pitfall', 'template')),
    content_md      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_upsolve_due ON upsolve_items(status, next_due_at);
CREATE INDEX IF NOT EXISTS idx_problem_tags_tag ON problem_tags(tag);
CREATE INDEX IF NOT EXISTS idx_subs_problem_verdict ON cf_submissions(problem_id, verdict, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_review_logs_item_time ON review_logs(upsolve_item_id, reviewed_at DESC);
CREATE INDEX IF NOT EXISTS idx_problems_contest_index ON problems(contest_id, problem_index);
CREATE INDEX IF NOT EXISTS idx_catalog_rating ON cf_catalog_problems(rating);
CREATE INDEX IF NOT EXISTS idx_catalog_tags_tag ON cf_catalog_tags(tag);
CREATE INDEX IF NOT EXISTS idx_recs_status_problem ON recommendations(status, contest_id, problem_index);
"""

REVIEW_LOGS_V2_1_COLUMNS: tuple[tuple[str, str], ...] = (
    ("prev_repetitions", "INTEGER"),
    ("prev_lapses", "INTEGER"),
    ("prev_next_due_at", "TEXT"),
    ("prev_status", "TEXT"),
    ("reverted_at", "TEXT"),
)

SYNC_STATE_V3_1_COLUMNS: tuple[tuple[str, str], ...] = (
    ("target_rating", "INTEGER DEFAULT 1600"),
    ("last_catalog_synced_at", "TEXT"),
)

CF_SUBMISSIONS_V3_1_COLUMNS: tuple[tuple[str, str], ...] = (
    ("relative_time_seconds", "INTEGER"),
    ("passed_test_count", "INTEGER"),
)


def _ensure_table_columns(
    conn: sqlite3.Connection,
    table_name: str,
    columns: tuple[tuple[str, str], ...],
) -> None:
    existing = {
        str(row["name"])
        for row in conn.execute(f"PRAGMA table_info({table_name})").fetchall()
    }
    for col_name, col_type in columns:
        if col_name not in existing:
            conn.execute(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_type}")


def _ensure_review_logs_columns(conn: sqlite3.Connection) -> None:
    _ensure_table_columns(conn, "review_logs", REVIEW_LOGS_V2_1_COLUMNS)


def _ensure_v3_1_columns(conn: sqlite3.Connection) -> None:
    _ensure_table_columns(conn, "sync_state", SYNC_STATE_V3_1_COLUMNS)
    _ensure_table_columns(conn, "cf_submissions", CF_SUBMISSIONS_V3_1_COLUMNS)


def _backup_db_file(db_path: Path) -> Path | None:
    if not db_path.exists() or db_path.stat().st_size == 0:
        return None
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    backup_path = db_path.with_name(f"{db_path.stem}.backup.{timestamp}.db")
    shutil.copy2(db_path, backup_path)
    return backup_path


def _needs_multi_platform_migration(conn: sqlite3.Connection) -> bool:
    problem_cols = {
        str(row["name"])
        for row in conn.execute("PRAGMA table_info(problems)").fetchall()
    }
    if problem_cols and "platform" not in problem_cols:
        return True

    upsolve_sql_row = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'upsolve_items'"
    ).fetchone()
    if upsolve_sql_row and upsolve_sql_row["sql"] and "'companion'" not in str(upsolve_sql_row["sql"]):
        return True

    return False


def _migrate_multi_platform(conn: sqlite3.Connection, db_path: Path) -> None:
    if not _needs_multi_platform_migration(conn):
        # Backfill external_id for any legacy row that happens to be missing it.
        conn.execute(
            """
            UPDATE problems
            SET external_id = 'cf:' || contest_id || ':' || UPPER(problem_index)
            WHERE external_id IS NULL
              AND contest_id IS NOT NULL
              AND problem_index IS NOT NULL
            """
        )
        return

    _backup_db_file(db_path)

    conn.execute("PRAGMA foreign_keys = OFF;")
    try:
        conn.execute("BEGIN TRANSACTION;")

        problem_cols = {
            str(row["name"])
            for row in conn.execute("PRAGMA table_info(problems)").fetchall()
        }
        if problem_cols and "platform" not in problem_cols:
            conn.execute(
                """
                CREATE TABLE problems_new (
                    id              INTEGER PRIMARY KEY AUTOINCREMENT,
                    platform        TEXT NOT NULL DEFAULT 'codeforces'
                                    CHECK (platform IN ('codeforces', 'codeforces_gym', 'atcoder', 'cses', 'tlx', 'other')),
                    external_id     TEXT,
                    contest_id      INTEGER,
                    problem_index   TEXT,
                    name            TEXT NOT NULL,
                    rating          INTEGER,
                    group_name      TEXT,
                    time_limit_ms   INTEGER,
                    memory_limit_mb INTEGER,
                    url             TEXT NOT NULL,
                    UNIQUE (platform, external_id)
                )
                """
            )
            conn.execute(
                """
                INSERT INTO problems_new (
                    id, platform, external_id, contest_id, problem_index,
                    name, rating, group_name, time_limit_ms, memory_limit_mb, url
                )
                SELECT
                    id,
                    'codeforces',
                    'cf:' || contest_id || ':' || UPPER(problem_index),
                    contest_id,
                    problem_index,
                    name,
                    rating,
                    NULL,
                    NULL,
                    NULL,
                    url
                FROM problems
                """
            )
            conn.execute("DROP TABLE problems;")
            conn.execute("ALTER TABLE problems_new RENAME TO problems;")
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_problems_contest_index ON problems(contest_id, problem_index);"
            )

        upsolve_sql_row = conn.execute(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'upsolve_items'"
        ).fetchone()
        if upsolve_sql_row and upsolve_sql_row["sql"] and "'companion'" not in str(upsolve_sql_row["sql"]):
            conn.execute(
                """
                CREATE TABLE upsolve_items_new (
                    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
                    problem_id            INTEGER NOT NULL UNIQUE,
                    source                TEXT NOT NULL CHECK (source IN ('auto_contest', 'auto_practice', 'manual', 'companion')),
                    status                TEXT NOT NULL DEFAULT 'to_upsolve'
                                          CHECK (status IN ('to_upsolve', 'reviewing', 'mastered', 'archived')),
                    root_cause            TEXT CHECK (
                                          root_cause IS NULL OR root_cause IN (
                                              'observation', 'edge_case', 'implementation',
                                              'algorithm_gap', 'math_proof', 'time_management'
                                          )),
                    pitfall_note          TEXT NOT NULL DEFAULT '',
                    contest_attempted_at  TEXT,
                    first_ac_at           TEXT,
                    sr_repetitions        INTEGER NOT NULL DEFAULT 0 CHECK (sr_repetitions >= 0),
                    sr_interval_days      REAL NOT NULL DEFAULT 0 CHECK (sr_interval_days >= 0),
                    sr_ease_factor        REAL NOT NULL DEFAULT 2.5 CHECK (sr_ease_factor >= 1.3),
                    sr_lapses             INTEGER NOT NULL DEFAULT 0 CHECK (sr_lapses >= 0),
                    last_reviewed_at      TEXT,
                    next_due_at           TEXT,
                    priority_boost        INTEGER NOT NULL DEFAULT 0,
                    created_at            TEXT NOT NULL,
                    updated_at            TEXT NOT NULL,
                    FOREIGN KEY (problem_id) REFERENCES problems(id) ON DELETE CASCADE
                )
                """
            )
            conn.execute(
                """
                INSERT INTO upsolve_items_new (
                    id, problem_id, source, status, root_cause, pitfall_note,
                    contest_attempted_at, first_ac_at,
                    sr_repetitions, sr_interval_days, sr_ease_factor, sr_lapses,
                    last_reviewed_at, next_due_at, priority_boost, created_at, updated_at
                )
                SELECT
                    id, problem_id, source, status, root_cause, pitfall_note,
                    contest_attempted_at, first_ac_at,
                    sr_repetitions, sr_interval_days, sr_ease_factor, sr_lapses,
                    last_reviewed_at, next_due_at, priority_boost, created_at, updated_at
                FROM upsolve_items
                """
            )
            conn.execute("DROP TABLE upsolve_items;")
            conn.execute("ALTER TABLE upsolve_items_new RENAME TO upsolve_items;")
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_upsolve_due ON upsolve_items(status, next_due_at);"
            )

        fk_errors = conn.execute("PRAGMA foreign_key_check;").fetchall()
        if fk_errors:
            raise sqlite3.IntegrityError(f"Foreign key check failed after migration: {fk_errors}")

        conn.execute("COMMIT;")
    except Exception:
        conn.execute("ROLLBACK;")
        raise
    finally:
        conn.execute("PRAGMA foreign_keys = ON;")


def get_db_path() -> Path:
    env_path = os.getenv("CF_TRACKER_DB_PATH")
    if env_path:
        return Path(env_path)
    return DEFAULT_DB_PATH


def get_connection(db_path: Path | None = None) -> sqlite3.Connection:
    target = db_path or get_db_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA busy_timeout = 5000;")
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db(db_path: Path | None = None) -> None:
    target = db_path or get_db_path()
    conn = get_connection(target)
    try:
        conn.executescript(SCHEMA_SQL)
        _ensure_review_logs_columns(conn)
        _ensure_v3_1_columns(conn)
        _migrate_multi_platform(conn, target)
        conn.commit()
    finally:
        conn.close()
