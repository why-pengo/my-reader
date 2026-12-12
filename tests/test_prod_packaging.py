"""The prod-VM packaging contract (#12).

dotfiles' deploy/README.md owns the contract; this file guards the copy of it this repo
has to satisfy. The compose file is read and parsed, never started: make check stays
Docker-free.
"""

from __future__ import annotations

from pathlib import Path

import yaml
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
DEPLOY_YAML = ROOT / "deploy.yaml"
PROD_COMPOSE = ROOT / "docker-compose.prod.yml"


def _services() -> dict:
    return yaml.safe_load(PROD_COMPOSE.read_text())["services"]


def _mounts(service: str) -> list[dict]:
    return [m for m in _services()[service].get("volumes") or [] if isinstance(m, dict)]


def test_deploy_yaml_is_the_exact_prod_contract():
    assert yaml.safe_load(DEPLOY_YAML.read_text()) == {
        "app": "my-reader",
        "port": 14040,
        "upstream": 14041,
        "compose": "docker-compose.prod.yml",
    }


def test_every_service_that_builds_has_a_tagged_my_reader_image():
    built = {name: svc for name, svc in _services().items() if "build" in svc}
    assert set(built) == {"api", "worker"}
    for name, service in built.items():
        assert service.get("image") == f"my-reader-{name}:${{DEPLOY_TAG:?}}"


def test_only_the_api_publishes_a_port_and_only_loopback_14041():
    services = _services()
    assert services["api"].get("ports") == ["127.0.0.1:14041:8000"]
    for name, service in services.items():
        if name != "api":
            assert not service.get("ports"), f"{name} must not publish a port in prod"


def test_the_database_is_on_a_named_volume_and_documents_are_in_deploy_data():
    doc = yaml.safe_load(PROD_COMPOSE.read_text())
    named_volumes = doc.get("volumes") or {}
    for name in ("api", "worker"):
        mounts = _mounts(name)
        database = [m for m in mounts if m.get("target") == "/data"]
        assert len(database) == 1, f"{name} must mount /data once"
        assert database[0].get("type") == "volume"
        assert database[0].get("source") in named_volumes
        documents = [m for m in mounts if m.get("target") == "/data/docs"]
        assert len(documents) == 1, f"{name} must mount /data/docs once"
        assert documents[0].get("type") == "bind"
        assert documents[0].get("source") == "${DEPLOY_DATA:?}/docs"


def test_every_service_restarts_unless_stopped():
    for name, service in _services().items():
        assert service.get("restart") == "unless-stopped", name


def test_every_service_logs_to_the_journal():
    """Prod's Alloy has no Docker socket: it ships only what reaches the journal (#56)."""
    for name, service in _services().items():
        assert service.get("logging") == {"driver": "journald"}, name


def test_the_api_healthcheck_gets_api_health():
    healthcheck = _services()["api"].get("healthcheck")
    assert healthcheck, "api has no healthcheck"
    test = healthcheck.get("test")
    command = " ".join(test) if isinstance(test, list) else str(test)
    assert "http://localhost:8000/api/health" in command


def test_the_prod_image_serves_the_angular_app_and_index_html_for_unknown_non_api_paths(
    monkeypatch, tmp_path
):
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<!doctype html><app-root>prod</app-root>")
    (dist / "main.js").write_text("console.log('prod')")
    monkeypatch.setenv("WEB_DIST", str(dist))

    from my_reader.main import create_app

    with TestClient(create_app()) as client:
        root = client.get("/")
        assert root.status_code == 200
        assert "<app-root>prod</app-root>" in root.text
        asset = client.get("/main.js")
        assert asset.status_code == 200
        assert "console.log('prod')" in asset.text
        unknown = client.get("/read/not-a-route")
        assert unknown.status_code == 200
        assert "<app-root>prod</app-root>" in unknown.text
        api = client.get("/api/not-a-route")
        assert api.status_code == 404
        assert "<app-root>prod</app-root>" not in api.text
        assert client.get("/api/health").status_code == 200


def test_the_api_prod_dockerfile_builds_the_angular_app_into_web_dist():
    build = _services()["api"]["build"]
    dockerfile = build.get("dockerfile", "Dockerfile") if isinstance(build, dict) else "Dockerfile"
    text = (ROOT / dockerfile).read_text()
    assert "ng build" in text
    assert "WEB_DIST" in text
