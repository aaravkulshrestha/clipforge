"""Stream projects through the API: upload a stream VOD, get facecam-over-gameplay clips, adjust the layout."""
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

W, H = 1280, 720
CAM = (900, 420, 340, 260)  # webcam overlay, bottom-right


def wait_job(c, jid, timeout=600):
    t0 = time.time()
    while time.time() - t0 < timeout:
        j = c.get(f"/api/jobs/{jid}").json()
        if j["status"] in ("done", "failed"):
            return j
        time.sleep(1)
    raise TimeoutError


class _FakeDetector:
    available = True

    def faces(self, frame):
        s = frame.shape[1] / W
        return [((CAM[0] + 140) * s, (CAM[1] + 60) * s, 70 * s, 80 * s)]


@pytest.fixture(scope="module")
def c():
    TMP.mkdir(parents=True, exist_ok=True)
    from app.main import app
    with TestClient(app) as client:
        r = client.post("/api/auth/register", json={"email": f"streamer{time.time_ns()}@example.com", "password": "password123"})
        assert r.status_code == 200
        yield client


def test_stream_project_end_to_end(c, tmp_path, monkeypatch):
    from app.pipeline import stream
    from app.pipeline.media import ffmpeg_bin, probe

    monkeypatch.setattr(stream, "_make_detector", _FakeDetector)  # YuNet can't see a face in a flat colour block
    v = tmp_path / "vod.mp4"
    x, y, w, h = CAM
    subprocess.run([ffmpeg_bin(), "-y", "-loglevel", "error",
                    "-f", "lavfi", "-i", f"testsrc2=size={W}x{H}:rate=25:duration=40,scroll=h=0.011:v=0.007",
                    "-f", "lavfi", "-i", f"color=c=0x2a6e4f:s={w}x{h}:r=25:d=40",
                    "-f", "lavfi", "-i", "sine=frequency=330:duration=40",
                    "-filter_complex", f"[0:v][1:v]overlay={x}:{y},format=yuv420p[v]", "-map", "[v]", "-map", "2:a",
                    "-shortest", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", str(v)], check=True)
    assert c.post("/api/projects", data={"content_type": "podcast"}, files={"file": ("v.mp4", b"x", "video/mp4")}).status_code == 400
    r = c.post("/api/projects", data={"title": "GTA stream", "duration_preset": "15-30", "max_clips": 2, "content_type": "stream"},
               files={"file": (v.name, v.open("rb"), "video/mp4")})
    assert r.status_code == 200, r.text
    p = r.json()
    assert p["content_type"] == "stream"
    job = c.post(f"/api/projects/{p['id']}/process", json={"rights_confirmed": True}).json()
    assert wait_job(c, job["id"])["status"] == "done"
    clips = c.get(f"/api/projects/{p['id']}").json()["clips"]
    assert clips
    for cl in clips:
        assert cl["status"] == "ready", cl["error"]
        assert cl["crop_mode"] == "stream" and cl["aspect"] == "9:16"
        st = cl["caption_style"]
        assert st["position"] == "bottom" or (st["position"] == "middle" and st["y_offset"] == -16)  # on the seam
        lay = cl["stream_layout"]
        assert lay["auto"] and lay["split"] == 0.3 and lay["cam"] is not None
        cx, cy, cw, ch = lay["cam"]
        assert cx * W >= x - 8 and (cx + cw) * W <= x + w + 8 and cy * H >= y - 8 and (cy + ch) * H <= y + h + 8
        assert cl["output_width"] * 16 == cl["output_height"] * 9

    one = clips[0]
    # place the facecam by hand, change the split and fit the whole gameplay: kept as-is (auto off)
    r = c.patch(f"/api/clips/{one['id']}", json={"stream_layout": {"cam": [0.7, 0.58, 0.26, 0.2], "split": 0.35,
                                                                    "game_fit": "fit", "auto": False}, "aspect": "1:1"})
    assert r.status_code == 200, r.text
    assert r.json()["aspect"] == "9:16"  # stream clips are always vertical
    lay = r.json()["stream_layout"]
    assert lay["auto"] is False and lay["split"] == 0.35 and lay["game_fit"] == "fit"
    assert wait_job(c, c.post(f"/api/clips/{one['id']}/render").json()["id"])["status"] == "done"
    after = c.get(f"/api/clips/{one['id']}").json()
    assert after["stream_layout"]["cam"] == lay["cam"] and after["stream_layout"]["auto"] is False
    from app.storage import get_storage
    from app.models import Clip
    from app.db import session_scope

    with session_scope() as db:
        key = db.get(Clip, one["id"]).output_clean_key
    info = probe(get_storage().local_path(key))
    assert info["width"] * 16 == info["height"] * 9

    # the editor's "find facecam" button
    r = c.post(f"/api/clips/{one['id']}/detect-facecam")
    assert r.status_code == 200 and r.json()["found"] and r.json()["auto"]
    # Redo AI hands the facecam back to detection but keeps the user's split and fit
    c.post(f"/api/clips/{one['id']}/regenerate")
    lay2 = c.get(f"/api/clips/{one['id']}").json()["stream_layout"]
    assert lay2["auto"] is True and lay2["split"] == 0.35 and lay2["game_fit"] == "fit"
    for _ in range(120):
        if c.get(f"/api/clips/{one['id']}").json()["status"] != "rendering":
            break
        time.sleep(1)
