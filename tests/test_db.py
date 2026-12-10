"""The SQLite schema and its migrations."""

from my_reader import db
from my_reader.db import connect


class _StaleSchema:
    """Wraps a real sqlite3 connection but reports the pre-migration table."""

    def __init__(self, conn):
        self._conn = conn

    def execute(self, sql, *params):
        if "table_info" in sql.lower():
            return [
                (0, "id", "TEXT", 0, None, 1),
                (1, "title", "TEXT", 1, None, 0),
            ]
        return self._conn.execute(sql, *params)


def test_migrate_tolerates_an_error_column_added_by_another_process(data_dir):
    """Two processes starting together both see the column missing, and the
    second ALTER raises ``sqlite3.OperationalError: duplicate column name:
    error``; the migration must tolerate that instead of crashing."""
    with connect() as conn:
        db._migrate(_StaleSchema(conn))
        columns = [row[1] for row in conn.execute("PRAGMA table_info(document)")]
        assert "error" in columns
