from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from threading import Barrier

import pytest
from PIL import Image, PngImagePlugin

from app.routers.projects import cleanup_deleted_files

API = "/api/v1"


def png(mode="L"):
    # Exercise both pixel channels and ancillary chunks lost by re-encoding.
    image = Image.new(mode, (13, 7), color=91)
    if mode == "RGBA":
        image.putpixel((5, 2), (29, 194, 81, 39))
    else:
        image.putpixel((5, 2), 147)
    info = PngImagePlugin.PngInfo()
    info.add_text("note", "original mask metadata")
    payload = BytesIO()
    image.save(payload, format="PNG", pnginfo=info)
    return payload.getvalue()


def upload(client, project_id, body, *, kind="upload", parent=None):
    form = {"project_id": project_id, "kind": kind}
    if parent:
        form["parent_asset_id"] = parent
    return client.post(
        f"{API}/assets/upload", data=form,
        files={"file": ("untrusted-name.jpg", body, "image/jpeg")},
    )


@pytest.mark.parametrize("mode", ["RGBA", "L"])
def test_png_mask_preserves_original_bytes_and_metadata(client, app, project_id, mode):
    original = png(mode)
    response = upload(client, project_id, original, kind="mask")
    assert response.is_success, response.text
    asset = response.json()["data"]
    assert (asset["width"], asset["height"], asset["kind"]) == (13, 7, "mask")
    file = client.get(asset["url"])
    assert file.headers["content-type"] == "image/png"
    assert "immutable" in file.headers["cache-control"]
    assert file.content == original
    assert list((app.state.storage / "masks").glob("*.png"))[0].read_bytes() == original


def test_invalid_images_and_cross_project_references(client, app, project_id):
    other = client.post(f"{API}/projects", json={"name": "另一个项目"}).json()["data"]["id"]
    parent = upload(client, other, png()).json()["data"]["id"]
    response = upload(client, project_id, png(), kind="mask", parent=parent)
    assert response.status_code == 422
    assert not list((app.state.storage / "masks").iterdir())
    cover = client.patch(f"{API}/projects/{project_id}", json={"cover_asset_id": parent})
    assert cover.status_code == 422

    jpeg = BytesIO()
    Image.new("RGB", (2, 2)).save(jpeg, format="JPEG")
    for body in (jpeg.getvalue(), b"invalid image", png()[:43]):
        rejected = upload(client, project_id, body, kind="mask")
        assert rejected.status_code == 422
        assert rejected.json()["ok"] is False
    assert client.get(f"{API}/projects/{project_id}/assets").json()["data"] == []


def test_project_crud_asset_filters_and_file_cleanup(client, app, project_id):
    created = upload(client, project_id, png()).json()["data"]
    mask = upload(client, project_id, png(), kind="mask", parent=created["id"]).json()["data"]
    assert mask["parent_asset_id"] == created["id"]
    response = client.patch(f"{API}/assets/{created['id']}", json={"is_adopted": True})
    assert response.json()["data"]["is_adopted"] is True

    projects = client.get(f"{API}/projects").json()["data"]
    assert projects[0]["cover_url"] == created["url"]
    assert projects[0]["image_count"] == 1
    project = client.patch(f"{API}/projects/{project_id}", json={"name": "平面", "cover_asset_id": created["id"]})
    assert project.json()["data"]["name"] == "平面"
    assets = client.get(f"{API}/projects/{project_id}/assets", params={"kind": "upload", "is_adopted": True})
    assert [item["id"] for item in assets.json()["data"]] == [created["id"]]
    assets = client.get(f"{API}/projects/{project_id}/assets", params={"kind": "mask", "is_adopted": False})
    assert [item["id"] for item in assets.json()["data"]] == [mask["id"]]

    assert client.delete(f"{API}/projects/{project_id}").is_success
    assert client.get(created["url"]).status_code == 404
    assert client.get(f"{API}/projects/{project_id}/canvas").status_code == 404
    assert not list((app.state.storage / "masks").iterdir())
    assert not list((app.state.storage / "uploads").iterdir())


def test_interrupted_file_cleanup_can_resume(client, app, project_id, monkeypatch):
    from app.routers import projects

    created = upload(client, project_id, png()).json()["data"]
    with monkeypatch.context() as patch:
        patch.setattr(projects, "cleanup_deleted_files", lambda db, storage: None)
        assert client.delete(f"{API}/projects/{project_id}").is_success
    assert client.get(created["url"]).status_code == 404
    assert list((app.state.storage / "uploads").iterdir())
    cleanup_deleted_files(app.state.db, app.state.storage)
    assert not list((app.state.storage / "uploads").iterdir())


def test_project_with_active_task_survives_delete(client, project_id):
    task = client.post(
        f"{API}/tasks",
        json={
            "client_request_id": "project-deletion",
            "template_id": "concept_generate",
            "project_id": project_id,
            "inputs": {"prompt": "展厅海报"},
        },
    )
    assert task.is_success, task.text
    result = client.delete(f"{API}/projects/{project_id}")
    assert result.status_code == 409
    assert client.get(f"{API}/projects/{project_id}/tasks").json()["data"][0]["id"] == task.json()["data"]["id"]


def test_canvas_concurrent_saves_and_empty_overwrite(client, project_id):
    url = f"{API}/projects/{project_id}/canvas"
    first = client.get(url).json()["data"]
    assert first["revision"] == 0 and first["nodes"] == []
    barrier = Barrier(2)

    def save(node_id):
        body = {"expected_revision": 0, "viewport": {"zoom": 2, "x": 0, "y": 1}, "nodes": [{"id": node_id}], "edges": []}
        barrier.wait(timeout=5)
        return client.put(url, json=body)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(save, ["节点甲", "节点乙"]))
    assert sorted(result.status_code for result in results) == [200, 409]
    saved = client.get(url).json()["data"]
    assert saved == next(result for result in results if result.is_success).json()["data"]
    assert saved["revision"] == 1
    empty = client.put(url, json={"expected_revision": 1, "viewport": saved["viewport"], "nodes": [], "edges": []})
    assert empty.status_code == 409
    assert client.get(url).json()["data"] == saved
