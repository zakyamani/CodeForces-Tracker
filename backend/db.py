from __future__ import annotations

import os
import sqlite3
from pathlib import Path

DEFAULT_DB_PATH = Path(__file__).resolve().parent / "cf_tracker.db"

SCHEMA_SQL = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS sync_state (
    handle              TEXT PRIMARY KEY,
    current_rating      INTEGER,
    last_submission_id  INTEGER NOT NULL DEFAULT 0,
    daily_review_cap    INTEGER NOT NULL DEFAULT 3 CHECK (daily_review_cap BETWEEN 1 AND 20),
    last_synced_at      TEXT
);

CREATE TABLE IF NOT EXISTS problems (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    contest_id      INTEGER NOT NULL,
    problem_index   TEXT NOT NULL,
    name            TEXT NOT NULL,
    rating          INTEGER,
    url             TEXT NOT NULL,
    UNIQUE (contest_id, problem_index)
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
    submitted_at            TEXT NOT NULL,
    FOREIGN KEY (problem_id) REFERENCES problems(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS upsolve_items (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    problem_id            INTEGER NOT NULL UNIQUE,
    source                TEXT NOT NULL CHECK (source IN ('auto_contest', 'auto_practice', 'manual')),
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
    notes                  TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (upsolve_item_id) REFERENCES upsolve_items(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_upsolve_due ON upsolve_items(status, next_due_at);
CREATE INDEX IF NOT EXISTS idx_problem_tags_tag ON problem_tags(tag);
CREATE INDEX IF NOT EXISTS idx_subs_problem_verdict ON cf_submissions(problem_id, verdict, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_review_logs_item_time ON review_logs(upsolve_item_id, reviewed_at DESC);
"""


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
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db(db_path: Path | None = None) -> None:
    conn = get_connection(db_path)
    try:
        conn.executescript(SCHEMA_SQL)
        conn.commit()
    finally:
        conn.close()
