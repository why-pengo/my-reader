from my_reader.config import data_dir


def test_health_returns_ok(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_data_dir_reads_DATA_DIR(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    assert data_dir() == tmp_path.resolve()


def test_generated_routes_are_all_under_api(client):
    paths = {route.path for route in client.app.routes}
    assert paths, "no routes"
    assert all(path.startswith("/api/") for path in paths), sorted(paths)


def test_redoc_is_off(client):
    assert client.get("/redoc").status_code == 404
