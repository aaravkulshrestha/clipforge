"""End-to-end API test. Needs ffmpeg. Set CF_TEST_VIDEO / CF_TEST_SRT to real files, else a synthetic video is generated."""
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
os.environ.setdefault("LLM_BASE_URL", "")

from fastapi.testclient import TestClient  # noqa: E402


@pytest.fixture(scope="module")
def client():
    import shutil
    if not os.environ.get("CF_TEST_KEEP"):  # keep when an external Celery worker already opened the DB
        shutil.rmtree(TMP, ignore_errors=True)
    TMP.mkdir(parents=True, exist_ok=True)
    from app.main import app
    with TestClient(app) as c:
        yield c


@pytest.fixture(scope="module")
def video() -> Path:
    v = os.environ.get("CF_TEST_VIDEO")
    if v:
        return Path(v)
    p = TMP / "synthetic.mp4"
    from app.pipeline.media import ffmpeg_bin

    subprocess.run([ffmpeg_bin(), "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=25:duration=70",
                    "-f", "lavfi", "-i", "sine=frequency=330:duration=70", "-shortest", "-c:v", "libx264", "-preset",
                    "ultrafast", "-c:a", "aac", str(p)], check=True)
    return p


def wait_job(c, job_id, timeout=600):
    t0 = time.time()
    while time.time() - t0 < timeout:
        j = c.get(f"/api/jobs/{job_id}").json()
        if j["status"] in ("done", "failed"):
            return j
        time.sleep(1)
    raise TimeoutError(job_id)


def test_full_flow(client, video):
    c = client
    assert c.get("/api/health").json()["ok"]
    r = c.post("/api/auth/register", json={"email": "a@example.com", "password": "password123", "name": "A"})
    assert r.status_code == 200, r.text
    assert r.json()["is_admin"]  # first user becomes admin
    assert c.get("/api/auth/me").status_code == 200

    # validation
    assert c.post("/api/projects", data={"youtube_url": "https://example.com/x"}).status_code == 400
    bad = c.post("/api/projects", files={"file": ("a.txt", b"hello", "text/plain")})
    assert bad.status_code == 400

    # youtube metadata-only project cannot process
    yt = c.post("/api/projects", data={"youtube_url": "https://youtu.be/dQw4w9WgXcQ"}).json()
    r = c.post(f"/api/projects/{yt['id']}/process", json={"rights_confirmed": True})
    assert r.status_code == 400 and "does not download" in r.json()["detail"]

    files = {"file": (video.name, video.open("rb"), "video/mp4")}
    srt = os.environ.get("CF_TEST_SRT")
    if srt:
        files["captions"] = (Path(srt).name, open(srt, "rb"), "text/plain")
    r = c.post("/api/projects", data={"title": "Test", "duration_preset": "15-30", "max_clips": 3}, files=files)
    assert r.status_code == 200, r.text
    p = r.json()
    assert p["has_source"] and p["duration_s"] > 60

    assert c.post(f"/api/projects/{p['id']}/process", json={"rights_confirmed": False}).status_code == 400
    job = c.post(f"/api/projects/{p['id']}/process", json={"rights_confirmed": True}).json()
    j = wait_job(c, job["id"])
    assert j["status"] == "done", j
    p = c.get(f"/api/projects/{p['id']}").json()
    assert p["status"] == "ready" and p["clips"], p
    clip = p["clips"][0]
    assert clip["status"] == "ready", clip
    assert 15 <= clip["duration_s"] <= 31

    full = c.get(f"/api/clips/{clip['id']}").json()
    assert full["words"]
    vid = c.get(f"/api/clips/{clip['id']}/file?variant=captioned&download=true")
    assert vid.status_code == 200 and len(vid.content) > 10000
    assert "attachment" in vid.headers["content-disposition"]
    assert c.get(f"/api/clips/{clip['id']}/file?variant=clean").status_code == 200
    assert c.get(f"/api/clips/{clip['id']}/captions.srt").status_code == 200

    # edit + re-render
    r = c.patch(f"/api/clips/{clip['id']}", json={"title": "Edited", "end_s": clip["start_s"] + 12, "crop_x": 0.8,
                                                   "aspect": "1:1", "caption_style": {"preset": "podcast", "font_size": 70}})
    assert r.status_code == 200, r.text
    j = wait_job(c, c.post(f"/api/clips/{clip['id']}/render").json()["id"])
    assert j["status"] == "done", j
    full = c.get(f"/api/clips/{clip['id']}").json()
    assert full["output_width"] == full["output_height"]

    st = c.get("/api/stats").json()
    assert st["clips_generated"] >= 1
    assert c.get("/api/admin/overview").status_code == 200
    assert c.delete(f"/api/projects/{p['id']}").json()["ok"]
    assert c.get(f"/api/projects/{p['id']}").status_code == 404


def test_isolation_and_quota(client):
    c = client
    c.post("/api/auth/logout")
    assert c.get("/api/projects").status_code == 401
    r = c.post("/api/auth/register", json={"email": "b@example.com", "password": "password123"})
    assert not r.json()["is_admin"]
    assert c.get("/api/admin/overview").status_code == 403
    assert c.get("/api/stats").json()["quota"]["minutes_remaining"] == 30
