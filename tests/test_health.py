from my_reader.config import data_dir


def test_health_returns_ok(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_data_dir_reads_DATA_DIR(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    assert data_dir() == tmp_path.resolve()


def test_generated_routes_are_all_under_api(client):
    # FastAPI 0.165 keeps included routers lazy in app.routes, so the OpenAPI
    # schema is the stable public view of the effective routes.
    paths = set(client.app.openapi()["paths"])
    assert paths, "no routes"
    assert all(path.startswith("/api/") for path in paths), sorted(paths)
    for url in (
        client.app.docs_url,
        client.app.openapi_url,
        client.app.swagger_ui_oauth2_redirect_url,
    ):
        assert url is not None and url.startswith("/api/"), url


def test_redoc_is_off(client):
    assert client.get("/redoc").status_code == 404
