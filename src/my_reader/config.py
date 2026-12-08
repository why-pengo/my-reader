"""Settings from the environment."""

import os
from pathlib import Path


def data_dir() -> Path:
    """Where the database and documents live: DATA_DIR, or ./data in dev."""
    return Path(os.environ.get("DATA_DIR", "data")).resolve()


def document_dir(doc_id: str) -> Path:
    """Where a document's stored files live: source.pdf, book.md, images/."""
    return data_dir() / "docs" / doc_id
