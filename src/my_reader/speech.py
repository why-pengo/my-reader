"""Read-aloud proxy (#60): a status endpoint and cached audio in front of a Kokoro service."""

import hashlib
import json
import time
import urllib.error
import urllib.request
from pathlib import Path

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field

from my_reader.config import speech_dir, tts_url, tts_voice

router = APIRouter(prefix="/api/speech", tags=["speech"])

HEALTH_TTL_SECONDS = 30.0
HEALTH_TIMEOUT_SECONDS = 2.0
SPEECH_TIMEOUT_SECONDS = 30.0

# Base URL -> (monotonic stamp, healthy); the tests rewrite these timestamps.
_health_cache: dict[str, tuple[float, bool]] = {}


class SpeechUnavailable(Exception):
    """The TTS service could not be reached, or answered too slowly."""


class StatusOut(BaseModel):
    available: bool
    voice: str | None


class SpeechIn(BaseModel):
    text: str = Field(min_length=1, max_length=1000)


def check_health(url: str, timeout: float) -> bool:
    """True when the full health URL answers 200; False for a non-200 answer."""
    try:
        with urllib.request.urlopen(url, timeout=timeout) as response:
            return response.status == 200
    except urllib.error.HTTPError:
        return False
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        raise SpeechUnavailable(str(error)) from error


def _healthy(url: str) -> bool:
    """Whether the service at the base URL is healthy, cached for HEALTH_TTL_SECONDS."""
    cached = _health_cache.get(url)
    if cached is not None and time.monotonic() - cached[0] < HEALTH_TTL_SECONDS:
        return cached[1]
    try:
        healthy = check_health(f"{url}/health", HEALTH_TIMEOUT_SECONDS)
    except SpeechUnavailable:
        healthy = False
    _health_cache[url] = (time.monotonic(), healthy)
    return healthy


def fetch_speech(url: str, payload: dict, timeout: float) -> bytes:
    """POST the payload to the full speech URL and return the audio bytes."""
    request = urllib.request.Request(
        url,
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.read()
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        raise SpeechUnavailable(str(error)) from error


def _cache_path(text: str, voice: str) -> Path:
    """The cache file for this text and voice: sha256 of voice + text, as .mp3."""
    digest = hashlib.sha256(f"{voice}\x00{text}".encode("utf-8")).hexdigest()
    return speech_dir() / f"{digest}.mp3"


@router.get("/status", response_model=StatusOut)
def get_status() -> StatusOut:
    url = tts_url()
    if url is None or not _healthy(url):
        return StatusOut(available=False, voice=None)
    return StatusOut(available=True, voice=tts_voice())


@router.post("", response_class=Response)
def post_speech(body: SpeechIn) -> Response:
    url = tts_url()
    if url is None:
        raise HTTPException(status_code=503, detail="tts is not configured")
    voice = tts_voice()
    path = _cache_path(body.text, voice)
    if path.is_file():
        return Response(content=path.read_bytes(), media_type="audio/mpeg")
    payload = {
        "model": "kokoro",
        "input": body.text,
        "voice": voice,
        "response_format": "mp3",
    }
    try:
        audio = fetch_speech(f"{url}/v1/audio/speech", payload, SPEECH_TIMEOUT_SECONDS)
    except SpeechUnavailable as error:
        raise HTTPException(status_code=503, detail="tts service unavailable") from error
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(audio)
    return Response(content=audio, media_type="audio/mpeg")
