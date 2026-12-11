from datetime import datetime, timezone
from sqlite3 import Connection, Row
from uuid import uuid4


class ApiError(Exception):
    def __init__(self, status_code: int, code: str, message: str):
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


def ok(data):
    return {"ok": True, "data": data}


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid4().hex}"


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


def require_project(conn: Connection, project_id: str) -> Row:
    row = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
    if row is None:
        raise ApiError(404, "PROJECT_NOT_FOUND", "找不到这个项目。")
    return row


def asset_dict(row: Row) -> dict:
    asset = {key: row[key] for key in row.keys() if key != "file_path"}
    asset["is_adopted"] = bool(asset["is_adopted"])
    asset["url"] = f"/api/v1/assets/{asset['id']}/file"
    return asset
