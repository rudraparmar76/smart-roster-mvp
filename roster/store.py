"""Local SQLite persistence. Business data is seeded once for each database."""

import sqlite3
from contextlib import contextmanager
from pathlib import Path

from .domain import SEED_PATH, decode_seed


SCHEMA = """
CREATE TABLE IF NOT EXISTS catalog (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    source TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS absences (
    day TEXT NOT NULL,
    employee_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('leave', 'comp_off', 'unavailable')),
    PRIMARY KEY (day, employee_id)
);
CREATE TABLE IF NOT EXISTS roster_days (
    day TEXT PRIMARY KEY
);
CREATE TABLE IF NOT EXISTS assignments (
    day TEXT NOT NULL REFERENCES roster_days(day) ON DELETE CASCADE,
    employee_id TEXT NOT NULL,
    allocation_id TEXT NOT NULL,
    PRIMARY KEY (day, employee_id)
);
"""


@contextmanager
def connection(path: Path, *, write: bool = False):
    db = sqlite3.connect(path, timeout=20, isolation_level=None)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    try:
        db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        yield db
        db.commit()
    except BaseException:
        db.rollback()
        raise
    finally:
        db.close()


def initialize(path: Path, seed_path: Path = SEED_PATH):
    path.parent.mkdir(parents=True, exist_ok=True)
    # sqlite3.executescript commits its own DDL. Keep the seed transaction separate.
    setup = sqlite3.connect(path, timeout=20)
    try:
        setup.executescript(SCHEMA)
    finally:
        setup.close()
    with connection(path, write=True) as db:
        if db.execute("SELECT 1 FROM catalog WHERE id = 1").fetchone() is None:
            raw = seed_path.read_text(encoding="utf-8")
            _, absences = decode_seed(raw)
            db.execute("INSERT INTO catalog VALUES (1, ?)", (raw,))
            db.executemany(
                "INSERT INTO absences VALUES (?, ?, ?)",
                [(day.isoformat(), employee, kind) for (day, employee), kind in absences.items()],
            )


def load_catalog(db):
    return decode_seed(db.execute("SELECT source FROM catalog WHERE id = 1").fetchone()[0])[0]
