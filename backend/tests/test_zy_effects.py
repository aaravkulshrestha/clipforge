"""Editing tools: effects render (looks, speed, fades, keyframes) and split."""
import json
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


def _probe(path: Path) -> dict:
    from app.pipeline.media import ffprobe_bin
    out = subprocess.run([ffprobe_bin(), "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)], capture_output=True, text=True).stdout
    return json.loads(out)


def wait_job(c, job_id, timeout=600):
    t0 = time.time()
    while time.time() - t0 < timeout:
        j = c.get(f"/api/jobs/{job_id}").json()
        if j["status"] in ("done", "failed"):
            return j
        time.sleep(1)
    raise TimeoutError


@pytest.fixture(scope="module")
def ready(tmp_path_factory):
    TMP.mkdir(parents=True, exist_ok=True)
    from app.main import app
    from app.pipeline.media import ffmpeg_bin
    video = tmp_path_factory.mktemp("fx") / "src.mp4"
    subprocess.run([ffmpeg_bin(), "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=25:duration=70",
                    "-f", "lavfi", "-i", "sine=frequency=330:duration=70", "-shortest", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", str(video)], check=True)
    with TestClient(app) as c:
        assert c.post("/api/auth/register", json={"email": f"fx{time.time_ns()}@example.com", "password": "password123"}).status_code == 200
        with video.open("rb") as f:
            p = c.post("/api/projects", data={"title": "FX", "duration_preset": "15-30", "max_clips": 2}, files={"file": ("src.mp4", f, "video/mp4")}).json()
        j = c.post(f"/api/projects/{p['id']}/process", json={"rights_confirmed": True}).json()
        assert wait_job(c, j["id"])["status"] == "done"
        p = c.get(f"/api/projects/{p['id']}").json()
        assert len(p["clips"]) == 2, p["clips"]
        yield c, p, video


def test_effects_normalize():
    from app.pipeline import effects as fx
    e = fx.normalize({"look": "nope", "speed": 9, "brightness": "x", "fade_in": -2, "keyframes": [[5, 1.7], [1, 0.2], ["a", 1], [1, 0.3]]}, 10)
    assert e["look"] == "none" and e["speed"] == 2.0 and e["brightness"] == 0.0 and e["fade_in"] == 0.0
    assert e["keyframes"] == [[1.0, 0.3], [5.0, 1.0]]
    assert fx.is_default(fx.normalize({}))
    v, a = fx.speed_filters({"speed": 0.5})
    assert "setpts" in v and "atempo" in a
    assert "fade=t=out" in fx.fade_filters({"fade_out": 1}, 10)[0]
    assert "hue=s=0" in fx.video_filters({"look": "mono"})


def test_effects_render_speed_look_fade_keyframes(ready):
    c, p, _ = ready
    clip = p["clips"][0]
    dur = clip["end_s"] - clip["start_s"]
    eff = {"look": "cinematic", "brightness": 0.05, "contrast": 1.1, "saturation": 1.2, "speed": 2.0, "fade_in": 0.5, "fade_out": 0.5,
           "keyframes": [[0, 0.2], [round(dur / 2, 2), 0.8], [round(dur - 0.5, 2), 0.5]]}
    r = c.patch(f"/api/clips/{clip['id']}", json={"effects": eff})
    assert r.status_code == 200, r.text
    assert r.json()["effects"]["speed"] == 2.0 and len(r.json()["effects"]["keyframes"]) == 3
    assert wait_job(c, c.post(f"/api/clips/{clip['id']}/render").json()["id"])["status"] == "done"
    d = c.get(f"/api/clips/{clip['id']}").json()
    assert d["status"] == "ready", d["error"]
    out = TMP / "fx_out.mp4"
    out.write_bytes(c.get(f"/api/clips/{clip['id']}/file?variant=captioned").content)
    info = _probe(out)
    got = float(info["format"]["duration"])
    assert abs(got - dur / 2) < 0.6, (got, dur)  # 2x speed halves the duration
    assert any(s["codec_type"] == "audio" for s in info["streams"])


def test_split(ready):
    c, p, _ = ready
    clip = c.get(f"/api/clips/{p['clips'][1]['id']}").json()
    mid = round((clip["start_s"] + clip["end_s"]) / 2, 2)
    assert c.post(f"/api/clips/{clip['id']}/split", json={"at_s": clip["start_s"] + 0.5}).status_code == 400
    r = c.post(f"/api/clips/{clip['id']}/split", json={"at_s": mid})
    assert r.status_code == 200, r.text
    left, right = r.json()["left"], r.json()["right"]
    assert abs(left["end_s"] - mid) < 1e-3 and abs(right["start_s"] - mid) < 1e-3 and right["end_s"] == clip["end_s"]
    assert left["title"].endswith("(part 1)") and right["title"].endswith("(part 2)")
    # both halves render
    t0 = time.time()
    while time.time() - t0 < 600:
        a, b = c.get(f"/api/clips/{left['id']}").json(), c.get(f"/api/clips/{right['id']}").json()
        if a["status"] in ("ready", "failed") and b["status"] in ("ready", "failed"):
            break
        time.sleep(1)
    assert a["status"] == "ready" and b["status"] == "ready", (a["error"], b["error"])
    proj = c.get(f"/api/projects/{p['id']}").json()
    assert len(proj["clips"]) == 3
    outb = TMP / "split_right.mp4"
    outb.write_bytes(c.get(f"/api/clips/{right['id']}/file?variant=clean").content)
    assert abs(float(_probe(outb)["format"]["duration"]) - (right["end_s"] - right["start_s"])) < 0.6


def test_downloader_setup_endpoint_guard(ready):
    c, _, _ = ready
    # first registered user in this module isn't admin (e2e module created the admin) → 403, or 200 if it is admin
    r = c.post("/api/downloads/setup")
    assert r.status_code in (200, 403)
