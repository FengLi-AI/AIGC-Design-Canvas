import pytest
from fastapi.testclient import TestClient

from app.main import create_app


@pytest.fixture
def app(tmp_path):
    return create_app(tmp_path / "storage")


@pytest.fixture
def client(app):
    with TestClient(app) as session:
        yield session


@pytest.fixture
def project_id(client):
    return client.post("/api/v1/projects", json={"name": "展厅测试"}).json()["data"]["id"]
