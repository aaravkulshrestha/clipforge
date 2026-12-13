"""Personalisation defaults, render versioning and regenerate keeping edits."""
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


def wait_job(c, jid, timeout=600):
    t0 = time.time()
    while time.time() - t0 < timeout:
        j = c.get(f"/api/jobs/{jid}").json()
        if j["status"] in ("done", "failed"):
            return j
        time.sleep(1)
    raise TimeoutError


@pytest.fixture(scope="module")
def c(tmp_path_factory):
    TMP.mkdir(parents=True, exist_ok=True)
    from app.main import app
    with TestClient(app) as client:
        r = client.post("/api/auth/register", json={"email": f"pf{time.time_ns()}@example.com", "password": "password123"})
        assert r.status_code == 200
        yield client


def test_preferences_roundtrip(c):
    me = c.get("/api/auth/me").json()
    assert me["onboarded"] is False and me["preferences"]["framing"] == "face"
    r = c.put("/api/auth/me/preferences", json={"caption_preset": "podcast", "framing": "blur", "aspect": "1:1", "look": "warm",
                                                 "caption_position": "top", "clip_count": 99, "clip_length": "15-30", "theme": "light", "junk": 1})
    assert r.status_code == 200, r.text
    p = r.json()["preferences"]
    assert r.json()["onboarded"] and p["caption_preset"] == "podcast" and p["framing"] == "blur" and p["clip_count"] == 12 and p["theme"] == "light"
    assert "junk" not in p
    # partial update keeps the rest
    p2 = c.put("/api/auth/me/preferences", json={"theme": "dark"}).json()["preferences"]
    assert p2["theme"] == "dark" and p2["framing"] == "blur"


def test_new_clips_use_preferences_and_versions_change(c, tmp_path):
    from app.pipeline.media import ffmpeg_bin
    v = tmp_path / "v.mp4"
    subprocess.run([ffmpeg_bin(), "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=25:duration=40",
                    "-f", "lavfi", "-i", "sine=duration=40", "-shortest", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", str(v)], check=True)
    with v.open("rb") as f:
        p = c.post("/api/projects", data={"title": "P", "duration_preset": "15-30", "max_clips": 1}, files={"file": ("v.mp4", f, "video/mp4")}).json()
    assert wait_job(c, c.post(f"/api/projects/{p['id']}/process", json={"rights_confirmed": True}).json()["id"])["status"] == "done"
    clip = c.get(f"/api/projects/{p['id']}").json()["clips"][0]
    d = c.get(f"/api/clips/{clip['id']}").json()
    assert d["caption_style"]["preset"] == "podcast" and d["caption_style"]["position"] == "top"
    assert d["crop_mode"] == "blur" and d["aspect"] == "1:1" and d["effects"]["look"] == "warm"
    assert d["output_width"] == d["output_height"]  # rendered square
    v0 = d["version"]
    # two quick re-renders always get distinct versions
    c.patch(f"/api/clips/{clip['id']}", json={"aspect": "9:16"})
    assert wait_job(c, c.post(f"/api/clips/{clip['id']}/render").json()["id"])["status"] == "done"
    d1 = c.get(f"/api/clips/{clip['id']}").json()
    assert d1["version"] != v0 and d1["output_height"] > d1["output_width"]
    # regenerate keeps blur + look + aspect, clears manual words
    c.patch(f"/api/clips/{clip['id']}", json={"words": [{"w": "custom", "s": 0.0, "e": 0.5}]})
    assert wait_job(c, c.post(f"/api/clips/{clip['id']}/regenerate").json()["id"])["status"] == "done"
    d2 = c.get(f"/api/clips/{clip['id']}").json()
    assert d2["crop_mode"] == "blur" and d2["effects"]["look"] == "warm" and d2["aspect"] == "9:16"
    assert not d2["words_overridden"] and d2["version"] != d1["version"]
