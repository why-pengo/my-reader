"""Settings from the environment."""

import os
from pathlib import Path


def data_dir() -> Path:
    """Where the database and documents live: DATA_DIR, or ./data in dev."""
    return Path(os.environ.get("DATA_DIR", "data")).resolve()
