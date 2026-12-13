"""Custom templates: CRUD, validation, apply to a project, default for new clips."""
import os
import subprocess
import time
from pathlib import Path

import pytest

TMP = Path(os.environ.get("CF_TEST_DIR", "/tmp/cf-test"))
os.environ.setdefault("DATABASE_URL", f"sqlite:///{TMP}/test.db")
os.environ.setdefault("STORAGE_DIR", str(TMP / "storage"))
os.environ.setdefault("WORK_DIR", str(TMP / "work"))
os.environ.setdefault("TRANSCRIBER", "mock")

from fastapi.testclient import TestClient  # noqa: E402

STYLE = {"preset": "podcast", "font_size": 70, "text_color": "#FF00AA", "highlight_color": "#00ff00", "position": "top",
         "y_offset": 12, "words_per_line": 3, "bold": True, "background": True, "bg_opacity": 0.5}


def wait_job(c, jid, timeout=600):
    t0 = time.time()
    while time.time() - t0 < timeout:
        j = c.get(f"/api/jobs/{jid}").json()
        if j["status"] in ("done", "failed"):
            return j
        time.sleep(1)
    raise TimeoutError


@pytest.fixture(scope="module")
def c():
    TMP.mkdir(parents=True, exist_ok=True)
    from app.main import app
    with TestClient(app) as client:
        # the first account on a fresh database is an admin (unlimited); make sure we test as a normal user
        for i in range(2):
            r = client.post("/api/auth/register", json={"email": f"tpl{i}{time.time_ns()}@example.com", "password": "password123"})
            assert r.status_code == 200
            if not r.json().get("is_admin"):
                break
            client.post("/api/auth/logout")
        yield client


def test_create_list_update_delete(c):
    r = c.post("/api/templates", json={"name": "  My brand ", "caption_style": {**STYLE, "font_size": 9999, "text_color": "red", "evil": 1},
                                       "grade": {"look": "warm", "contrast": 9}, "aspect": "4:5", "framing": "nope"})
    assert r.status_code == 200, r.text
    t = r.json()
    st = t["caption_style"]
    assert t["name"] == "My brand" and st["preset"] == "podcast" and st["font_size"] == 160  # clamped
    assert st["text_color"] == "#F4F4F5" and "evil" not in st  # invalid colour → preset's, unknown keys dropped
    assert st["highlight_color"] == "#00FF00" and st["position"] == "top" and st["words_per_line"] == 3
    assert t["grade"]["look"] == "warm" and t["grade"]["contrast"] == 1.6 and t["aspect"] == "4:5" and t["framing"] is None
    assert any(x["id"] == t["id"] for x in c.get("/api/templates").json())

    r = c.patch(f"/api/templates/{t['id']}", json={"name": "Renamed", "framing": "center", "clear": ["grade"]})
    assert r.status_code == 200 and r.json()["name"] == "Renamed" and r.json()["framing"] == "center" and r.json()["grade"] is None
    assert c.delete(f"/api/templates/{t['id']}").status_code == 200
    assert c.patch(f"/api/templates/{t['id']}", json={"name": "x"}).status_code == 404


def test_premium_styles_are_gated(c):
    if c.get("/api/auth/me").json().get("is_admin"):
        pytest.skip("admin accounts are unlimited")
    r = c.post("/api/templates", json={"name": "Fancy", "caption_style": {"preset": "creator"}})
    assert r.status_code == 402


def test_default_template_and_apply_to_project(c, tmp_path):
    t = c.post("/api/templates", json={"name": "Default", "caption_style": STYLE, "captions_enabled": True,
                                       "grade": {"look": "cinematic"}, "aspect": "1:1", "framing": "blur"}).json()
    r = c.put("/api/auth/me/preferences", json={"template_id": t["id"]})
    assert r.status_code == 200 and r.json()["preferences"]["template_id"] == t["id"]
    assert c.put("/api/auth/me/preferences", json={"template_id": "0" * 32}).status_code == 404  # not yours / missing

    from app.pipeline.media import ffmpeg_bin
    v = tmp_path / "v.mp4"
    subprocess.run([ffmpeg_bin(), "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=25:duration=40",
                    "-f", "lavfi", "-i", "sine=duration=40", "-shortest", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", str(v)], check=True)
    with v.open("rb") as f:
        p = c.post("/api/projects", data={"title": "T", "duration_preset": "15-30", "max_clips": 1}, files={"file": ("v.mp4", f, "video/mp4")}).json()
    assert wait_job(c, c.post(f"/api/projects/{p['id']}/process", json={"rights_confirmed": True}).json()["id"])["status"] == "done"
    clip = c.get(f"/api/clips/{c.get(f'/api/projects/{p['id']}').json()['clips'][0]['id']}").json()
    # new clips start from the default template
    assert clip["caption_style"]["text_color"] == "#FF00AA" and clip["caption_style"]["position"] == "top"
    assert clip["effects"]["look"] == "cinematic" and clip["aspect"] == "1:1" and clip["crop_mode"] == "blur"

    # apply another template to the whole project and re-render
    t2 = c.post("/api/templates", json={"name": "Clean", "caption_style": {"preset": "minimal"}, "captions_enabled": False}).json()
    r = c.post(f"/api/templates/{t2['id']}/apply", json={"project_id": p["id"], "render": True})
    assert r.status_code == 200 and r.json()["updated"] == 1 and r.json()["rendering"] == 1
    deadline = time.time() + 300
    while time.time() < deadline:
        d = c.get(f"/api/clips/{clip['id']}").json()
        if d["status"] != "rendering":
            break
        time.sleep(1)
    assert d["status"] == "ready", d
    # caption parts replaced; parts the template doesn't carry (look, shape, framing) are kept
    assert d["caption_style"]["preset"] == "minimal" and d["captions_enabled"] is False
    assert d["effects"]["look"] == "cinematic" and d["aspect"] == "1:1" and d["crop_mode"] == "blur"

    # deleting the default template clears it from preferences
    c.delete(f"/api/templates/{t['id']}")
    assert c.get("/api/auth/me").json()["preferences"]["template_id"] is None
