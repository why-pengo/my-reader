import pytest
from fastapi.testclient import TestClient

from my_reader.main import app


@pytest.fixture
def data_dir(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    return tmp_path


@pytest.fixture
def client(data_dir):
    with TestClient(app) as c:
        yield c
