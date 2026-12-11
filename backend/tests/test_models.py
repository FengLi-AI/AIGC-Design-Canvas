import os
import sqlite3
from stat import S_IMODE

import pytest

from app.db import Database
from app.routers import models as model_routes
from app.services.task_manager import read_task

URL = "/api/v1/models"
SECRET = "synthetic-unit-test-secret-7890"


def config(**overrides):
    return {
        "name": "本地测试渠道", "provider_type": "openai_images", "base_url": "http://127.0.0.1:8765/v1",
        "api_key": SECRET, "model_name": "test-image", "supports_reference_image": True, "enabled": True,
        **overrides,
    }


def test_presets_custom_crud_and_restart(client, app):
    initial = client.get(URL).json()["data"]
    assert [m["id"] for m in initial] == ["nano_banana", "seedream", "gpt_image", "flux_pro"]
    assert all(m["api_key"] == "" and not m["is_configured"] for m in initial)
    assert client.delete(f"{URL}/gpt_image").status_code == 409
    assert client.post(f"{URL}/gpt_image/test").status_code == 400

    url = f"{URL}/studio"
    created = client.put(url, json=config()).json()["data"]
    assert created["is_configured"] and created["api_key"].endswith("7890")
    assert SECRET not in str(created)
    for changes in ({"enabled": False}, {"name": "更新", "api_key": created["api_key"]}):
        saved = client.put(url, json=changes).json()["data"]
        assert saved["api_key"] == created["api_key"]
    app.state.db.initialize()
    saved = client.get(URL).json()["data"][-1]
    assert saved["id"] == "studio" and saved["enabled"] is False and saved["is_configured"]
    with app.state.db.read() as conn:
        assert conn.execute("SELECT api_key FROM model_endpoints WHERE id='studio'").fetchone()[0] == SECRET
    assert client.put(url, json={"api_key": ""}).json()["data"]["is_configured"] is False
    assert client.delete(url).json()["data"]["id"] == "studio"
    app.state.db.initialize()
    assert {m["id"] for m in client.get(URL).json()["data"]} == {m["id"] for m in initial}
    assert client.delete(url).status_code == 404


def test_url_validation_and_key_rotation(client):
    url = f"{URL}/studio"
    for bad_url in ("not a url", "https://secret@proxy.example/v1", "https://example.org/v1?key=private", "http://remote.example/v1"):
        assert client.put(url, json=config(base_url=bad_url)).status_code == 422
    assert client.put(url, json={"base_url": "https://api.example.org"}).status_code == 422
    assert client.put(url, json=config(provider_type="unknown")).status_code == 422

    assert client.put(url, json=config()).is_success
    assert client.put(url, json={"base_url": "http://127.0.0.1:8765/other"}).is_success
    rejected = client.put(url, json={"base_url": "https://different.example.org/v1"})
    assert rejected.status_code == 422 and SECRET not in rejected.text
    changed = client.put(url, json={"base_url": "https://different.example.org/v1", "api_key": "replacement-3141"})
    assert changed.is_success and changed.json()["data"]["api_key"].endswith("3141")
    stale = client.put(url, json={"api_key": "****7890"})
    assert stale.status_code == 422


def test_test_endpoint_reads_only_model_metadata(client, monkeypatch):
    called = []

    class ReadOnlyClient:
        def __init__(self, endpoint):
            assert endpoint["api_key"] == SECRET

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def test(self):
            called.append("metadata")
            return {"connected": True, "model_name": "test-image", "provider_type": "openai_images",
                    "message": "已读取模型元数据。", "api_key": SECRET}

    monkeypatch.setattr(model_routes, "CommercialClient", ReadOnlyClient)
    assert client.put(f"{URL}/studio", json=config(enabled=False)).is_success
    response = client.post(f"{URL}/studio/test")
    assert response.json()["data"] == {
        "connected": True,
        "detail": {"model_name": "test-image", "provider_type": "openai_images", "message": "已读取模型元数据。"},
    }
    assert SECRET not in response.text
    assert called == ["metadata"]


def test_bound_custom_channel_delete_requires_unbinding(client, app):
    url = f"{URL}/studio"
    assert client.put(url, json=config()).is_success
    with app.state.db.write() as conn:
        conn.execute(
            """UPDATE templates SET execution_mode='model_api',runninghub_id='studio'
               WHERE id='concept_generate'"""
        )
    assert client.delete(url).status_code == 409
    with app.state.db.write() as conn:
        conn.execute("UPDATE templates SET execution_mode='mock',runninghub_id=NULL WHERE id='concept_generate'")
    assert client.delete(url).is_success


def test_upgrade_old_tasks_table_is_repeatable_and_retains_data(tmp_path):
    path = tmp_path / "app.db"
    # Use the stored shape of a completed v1.0 task. Its historical response
    # and client request uniqueness must still work after the new column arrives.
    with sqlite3.connect(path) as conn:
        conn.execute(
            """CREATE TABLE tasks (
                id TEXT PRIMARY KEY, client_request_id TEXT NOT NULL UNIQUE, project_id TEXT NOT NULL,
                template_id TEXT NOT NULL, source_node_id TEXT, parent_asset_id TEXT,
                params_json TEXT NOT NULL, execution_mode TEXT NOT NULL, binding_json TEXT NOT NULL,
                phase TEXT NOT NULL, provider_base_url TEXT, status TEXT NOT NULL, progress INTEGER,
                remote_task_id TEXT, error_message TEXT, cost_info_json TEXT,
                output_asset_ids_json TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"""
        )
        conn.execute(
            """INSERT INTO tasks VALUES ('old-task','original-request','old-project','concept_generate',
                NULL,NULL,'{"prompt":"旧海报"}','mock','{}','done',NULL,'succeeded',100,
                NULL,NULL,'{}','[]','2026-12-07','2026-12-07')"""
        )
    db = Database(path)
    db.initialize()
    db.initialize()
    with db.read() as conn:
        historical = read_task(conn, "old-task")
        assert historical["model_id"] is None and historical["inputs"] == {"prompt": "旧海报"}
        assert historical["status"] == "succeeded" and historical["client_request_id"] == "original-request"
        assert conn.execute("SELECT COUNT(*) FROM model_endpoints").fetchone()[0] == 4
    with pytest.raises(sqlite3.IntegrityError, match="tasks.client_request_id"), db.write() as conn:
        conn.execute(
            """INSERT INTO tasks (id, client_request_id, project_id, template_id, params_json, execution_mode,
                   binding_json, phase, status, created_at, updated_at)
               SELECT 'new-task', client_request_id, project_id, template_id, params_json, execution_mode,
                   binding_json, phase, status, created_at, updated_at FROM tasks WHERE id='old-task'"""
        )
    if os.name == "posix":
        assert S_IMODE(path.stat().st_mode) == 0o600
