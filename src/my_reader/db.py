"""SQLite storage: connection handling and schema for the documents and progress tables."""

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from my_reader.config import data_dir

DB_NAME = "my-reader.db"


def db_path() -> Path:
    """Where the single SQLite file lives."""
    return data_dir() / DB_NAME


SCHEMA = """
CREATE TABLE IF NOT EXISTS document (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('pdf', 'markdown')),
    status TEXT NOT NULL CHECK (status IN ('queued', 'converting', 'ready', 'failed')),
    sha256 TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    error TEXT
);
CREATE TABLE IF NOT EXISTS progress (
    document_id TEXT PRIMARY KEY REFERENCES document(id) ON DELETE CASCADE,
    paragraph_index INTEGER NOT NULL DEFAULT 0,
    pdf_page INTEGER NOT NULL DEFAULT 1,
    read_status TEXT NOT NULL DEFAULT 'unread' CHECK (read_status IN ('unread', 'reading', 'finished')),
    view TEXT NOT NULL DEFAULT 'reflow' CHECK (view IN ('reflow', 'pdf')),
    updated_at TEXT NOT NULL
);
"""


@contextmanager
def connect() -> Iterator[sqlite3.Connection]:
    """Yield a connection to the SQLite file, creating the directory and schema as needed."""
    db_path().parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path())
    try:
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        conn.executescript(SCHEMA)
        _migrate(conn)
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _migrate(conn: sqlite3.Connection) -> None:
    """Bring an existing database up to the current schema.

    CREATE TABLE IF NOT EXISTS never alters a table created before a column was added,
    so files written by the old schema are patched here, one column at a time.
    """
    columns = {row[1] for row in conn.execute("PRAGMA table_info(document)")}
    if "error" not in columns:
        # The API and the worker can start together: both read PRAGMA table_info
        # before either has added the column, and the loser's ALTER then fails
        # because the column now exists. Tolerate that; anything else re-raises.
        try:
            conn.execute("ALTER TABLE document ADD COLUMN error TEXT")
        except sqlite3.OperationalError as error:
            if "duplicate column name" not in str(error):
                raise
