"""Settings from the environment."""

import os
from pathlib import Path


def data_dir() -> Path:
    """Where the database and documents live: DATA_DIR, or ./data in dev."""
    return Path(os.environ.get("DATA_DIR", "data")).resolve()


def document_dir(doc_id: str) -> Path:
    """Where a document's stored files live: source.pdf, book.md, images/."""
    return data_dir() / "docs" / doc_id


def web_dist() -> Path | None:
    """The built Angular app served by the API in prod: WEB_DIST, or None in dev."""
    raw = os.environ.get("WEB_DIST")
    return Path(raw).resolve() if raw else None


def tts_url() -> str | None:
    """The TTS service's base URL; unset or blank means read-aloud is off."""
    raw = os.environ.get("TTS_URL", "").strip()
    return raw.rstrip("/") if raw else None


def tts_voice() -> str:
    """The Kokoro voice every request uses: TTS_VOICE, default af_heart."""
    return os.environ.get("TTS_VOICE", "").strip() or "af_heart"


def speech_dir() -> Path:
    """Where cached speech audio lives: DATA_DIR/speech."""
    return data_dir() / "speech"
