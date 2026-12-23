"""The speech proxy contract (#60): a status endpoint and an audio endpoint in front of
a Kokoro-compatible TTS service. The service itself is faked at the two module seams
(speech.check_health and speech.fetch_speech): tests never touch the network, and the
30-second health cache is exercised by rewriting its timestamps, never by sleeping.
"""

import time
from pathlib import Path

import pytest
import yaml

from my_reader import speech

ROOT = Path(__file__).resolve().parents[1]
AUDIO = b"ID3\x04fake-mp3-bytes"


@pytest.fixture(autouse=True)
def clear_health_cache():
    """The health cache is module state shared across tests."""
    speech._health_cache.clear()
    yield
    speech._health_cache.clear()


@pytest.fixture
def tts(monkeypatch):
    """A healthy fake TTS service at http://tts.test, recording every call."""
    monkeypatch.setenv("TTS_URL", "http://tts.test")
    monkeypatch.delenv("TTS_VOICE", raising=False)
    calls = {"health": [], "speech": []}

    def fake_check_health(url, timeout):
        calls["health"].append((url, timeout))
        return True

    def fake_fetch_speech(url, payload, timeout):
        calls["speech"].append((url, payload, timeout))
        return AUDIO

    monkeypatch.setattr(speech, "check_health", fake_check_health)
    monkeypatch.setattr(speech, "fetch_speech", fake_fetch_speech)
    return calls


def test_speech_status_reports_unavailable_when_tts_url_is_unset(client, monkeypatch):
    monkeypatch.delenv("TTS_URL", raising=False)
    response = client.get("/api/speech/status")
    assert response.status_code == 200
    assert response.json() == {"available": False, "voice": None}


def test_speech_status_reports_available_with_the_voice_when_health_answers_200(
    client, tts, monkeypatch
):
    monkeypatch.setenv("TTS_VOICE", "af_bella")
    response = client.get("/api/speech/status")
    assert response.status_code == 200
    assert response.json() == {"available": True, "voice": "af_bella"}
    assert tts["health"] == [("http://tts.test/health", 2.0)]


def test_speech_status_reports_unavailable_when_health_errors_or_takes_longer_than_2_seconds(
    client, monkeypatch
):
    # (a) The health check itself fails (connection error or timeout): unavailable.
    monkeypatch.setenv("TTS_URL", "http://tts-a.test")

    def timed_out(url, timeout):
        raise speech.SpeechUnavailable("timed out")

    monkeypatch.setattr(speech, "check_health", timed_out)
    response = client.get("/api/speech/status")
    assert response.status_code == 200
    assert response.json()["available"] is False
    assert response.json()["voice"] is None

    # (b) A non-200 health answer (the fake returns False): unavailable, and the
    # timeout handed to the seam is the 2-second cap. A second TTS_URL keeps the
    # 30-second cache from interfering between the two phases.
    monkeypatch.setenv("TTS_URL", "http://tts-b.test")
    recorded = []

    def unhealthy(url, timeout):
        recorded.append((url, timeout))
        return False

    monkeypatch.setattr(speech, "check_health", unhealthy)
    response = client.get("/api/speech/status")
    assert response.status_code == 200
    assert response.json()["available"] is False
    assert recorded, "check_health was never called"
    assert recorded[0][1] == 2.0


def test_speech_status_reuses_its_last_health_result_for_30_seconds(client, tts):
    assert client.get("/api/speech/status").status_code == 200
    assert client.get("/api/speech/status").status_code == 200
    assert len(tts["health"]) == 1

    # 29 seconds old: inside the TTL, the cached result is reused.
    speech._health_cache["http://tts.test"] = (time.monotonic() - 29, True)
    assert client.get("/api/speech/status").status_code == 200
    assert len(tts["health"]) == 1

    # 31 seconds old: past the TTL, the health check runs again.
    speech._health_cache["http://tts.test"] = (time.monotonic() - 31, True)
    assert client.get("/api/speech/status").status_code == 200
    assert len(tts["health"]) == 2


def test_posting_text_returns_audio_mpeg_from_the_tts_service(client, tts, data_dir):
    response = client.post("/api/speech", json={"text": "Hello there."})
    assert response.status_code == 200
    assert response.headers["content-type"] == "audio/mpeg"
    assert response.content == AUDIO

    assert len(tts["speech"]) == 1
    url, payload, timeout = tts["speech"][0]
    assert url == "http://tts.test/v1/audio/speech"
    assert payload == {
        "model": "kokoro",
        "input": "Hello there.",
        "voice": "af_heart",
        "response_format": "mp3",
    }
    assert timeout > 0
    assert len(list((data_dir / "speech").glob("*.mp3"))) == 1


def test_posting_the_same_text_and_voice_again_is_served_from_the_cache(client, tts):
    first = client.post("/api/speech", json={"text": "Cached sentence."})
    second = client.post("/api/speech", json={"text": "Cached sentence."})
    assert first.status_code == 200
    assert second.status_code == 200
    assert first.content == AUDIO
    assert second.content == AUDIO
    assert len(tts["speech"]) == 1


def test_posting_the_same_text_with_a_different_voice_calls_the_tts_service_again(
    client, tts, monkeypatch
):
    first = client.post("/api/speech", json={"text": "Same words."})
    monkeypatch.setenv("TTS_VOICE", "am_onyx")
    second = client.post("/api/speech", json={"text": "Same words."})
    assert first.status_code == 200
    assert second.status_code == 200
    assert len(tts["speech"]) == 2
    assert tts["speech"][1][1]["voice"] == "am_onyx"


def test_posting_returns_503_when_tts_url_is_unset_or_the_service_fails_and_422_for_empty_or_long_text(
    client, tts, monkeypatch
):
    # (a) No TTS_URL at all: there is no service to call.
    monkeypatch.delenv("TTS_URL", raising=False)
    assert client.post("/api/speech", json={"text": "hi"}).status_code == 503

    # (b) The service is down: fetch_speech raises SpeechUnavailable.
    monkeypatch.setenv("TTS_URL", "http://tts.test")

    def down(url, payload, timeout):
        raise speech.SpeechUnavailable("down")

    monkeypatch.setattr(speech, "fetch_speech", down)
    assert client.post("/api/speech", json={"text": "hi"}).status_code == 503

    # (c) and (d): empty and over-long text are rejected with 422.
    assert client.post("/api/speech", json={"text": ""}).status_code == 422
    assert client.post("/api/speech", json={"text": "x" * 1001}).status_code == 422

    # (e) The boundary is allowed: exactly 1000 characters.
    monkeypatch.setattr(speech, "fetch_speech", lambda url, payload, timeout: AUDIO)
    assert client.post("/api/speech", json={"text": "x" * 1000}).status_code == 200


def test_prod_compose_passes_tts_url_to_the_api_empty_by_default():
    compose = yaml.safe_load((ROOT / "docker-compose.prod.yml").read_text())
    assert compose["services"]["api"]["environment"]["TTS_URL"] == "${TTS_URL:-}"
