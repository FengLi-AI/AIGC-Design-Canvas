import json
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path

from app.template_data import TEMPLATES
from app.model_endpoints import PRESETS
from app.services.runninghub_presets import DEFAULT_WORKFLOWS, WORKFLOW_IDS


SCHEMA = """
CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    cover_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS templates (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL,
    execution_mode TEXT NOT NULL DEFAULT 'mock', runninghub_id TEXT,
    field_mappings_json TEXT NOT NULL DEFAULT '{}', ui_schema_json TEXT NOT NULL,
    builtin_routing INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS model_endpoints (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, provider_type TEXT NOT NULL
        CHECK(provider_type IN ('openai_images','openai_chat_image','gemini_native')),
    base_url TEXT NOT NULL DEFAULT '', api_key TEXT NOT NULL DEFAULT '', model_name TEXT NOT NULL DEFAULT '',
    supports_reference_image INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY, client_request_id TEXT NOT NULL UNIQUE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    template_id TEXT NOT NULL REFERENCES templates(id), source_node_id TEXT,
    parent_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
    params_json TEXT NOT NULL, execution_mode TEXT NOT NULL, binding_json TEXT NOT NULL,
    phase TEXT NOT NULL, provider_base_url TEXT, model_id TEXT,
    status TEXT NOT NULL CHECK(status IN ('queued','running','succeeded','failed')),
    progress INTEGER NOT NULL DEFAULT 0, remote_task_id TEXT, error_message TEXT,
    cost_info_json TEXT NOT NULL DEFAULT '{}', output_asset_ids_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS tasks_by_project ON tasks(project_id, created_at);
CREATE TABLE IF NOT EXISTS assets (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('upload','mask','output')),
    file_path TEXT NOT NULL UNIQUE, width INTEGER NOT NULL, height INTEGER NOT NULL, mime_type TEXT NOT NULL,
    source_task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
    parent_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL, is_adopted INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS assets_by_project ON assets(project_id, created_at);
CREATE TABLE IF NOT EXISTS canvas_states (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, revision INTEGER NOT NULL,
    viewport_json TEXT NOT NULL, nodes_json TEXT NOT NULL, edges_json TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pending_file_deletes (file_path TEXT PRIMARY KEY);
"""


def initialize_templates(conn: sqlite3.Connection):
    columns = {row["name"] for row in conn.execute("PRAGMA table_info(templates)")}
    if "builtin_routing" not in columns:
        # v1.1 had no ownership flag. Only the four untouched, unbound
        # defaults should acquire built-in routes; existing bindings win.
        conn.execute("ALTER TABLE templates ADD COLUMN builtin_routing INTEGER NOT NULL DEFAULT 1")
        conn.execute("UPDATE templates SET builtin_routing=0")
        for row in conn.execute(
            """SELECT id, field_mappings_json FROM templates
               WHERE execution_mode='mock' AND COALESCE(TRIM(runninghub_id),'')=''"""
        ).fetchall():
            if row["id"] in DEFAULT_WORKFLOWS and json.loads(row["field_mappings_json"]) == {}:
                conn.execute("UPDATE templates SET builtin_routing=1 WHERE id=?", (row["id"],))
    for key, name, category, description, fields in TEMPLATES:
        primary = WORKFLOW_IDS[DEFAULT_WORKFLOWS[key]]
        conn.execute(
            """INSERT INTO templates (id, name, category, description, ui_schema_json,
                       execution_mode, runninghub_id, builtin_routing)
               VALUES (?, ?, ?, ?, ?, 'runninghub_workflow', ?, 1)
               ON CONFLICT(id) DO UPDATE SET description=excluded.description,
                   execution_mode=excluded.execution_mode, runninghub_id=excluded.runninghub_id,
                   ui_schema_json=excluded.ui_schema_json
               WHERE templates.builtin_routing=1""",
            (key, name, category, description, json.dumps({"fields": fields}, ensure_ascii=False), primary),
        )


class Database:
    def __init__(self, path: Path):
        self.path = path

    def connect(self):
        conn = sqlite3.connect(self.path, timeout=10, isolation_level=None)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")
        return conn

    @contextmanager
    def read(self):
        conn = self.connect()
        try:
            conn.execute("BEGIN")
            yield conn
        finally:
            conn.close()

    @contextmanager
    def write(self):
        conn = self.connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            yield conn
            conn.commit()
        except BaseException:
            conn.rollback()
            raise
        finally:
            conn.close()

    def initialize(self):
        # New DB/WAL files may hold API keys. Restrict v1.0 databases before
        # migrating them; SQLite inherits the database mode for new sidecars.
        fd = os.open(self.path, os.O_RDWR | os.O_CREAT, 0o600)
        try:
            if os.name == "posix":
                os.fchmod(fd, 0o600)
                for suffix in ("-wal", "-shm", "-journal"):
                    try:
                        self.path.with_name(self.path.name + suffix).chmod(0o600)
                    except FileNotFoundError:
                        pass
        finally:
            os.close(fd)
        conn = self.connect()
        try:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.executescript(SCHEMA)
        finally:
            conn.close()
        with self.write() as db:
            columns = {row["name"] for row in db.execute("PRAGMA table_info(tasks)")}
            if "model_id" not in columns:
                db.execute("ALTER TABLE tasks ADD COLUMN model_id TEXT")
            db.executemany(
                """INSERT INTO model_endpoints
                   (id, name, provider_type, base_url, model_name, supports_reference_image)
                   VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING""",
                PRESETS,
            )
            initialize_templates(db)
