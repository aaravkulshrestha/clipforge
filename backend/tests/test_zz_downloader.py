"""YouTube→MP4 downloader: API validation + a real yt-dlp download from a local HTTP server
(YouTube itself isn't reachable from CI, so the generic extractor stands in for it)."""
import http.server
import os
import threading
import time
from functools import partial
from pathlib import Path

import pytest

# same env defaults as test_e2e.py, so both modules can share one test database in a single run
TMP = Path(os.environ.get("CF_TEST_DIR", "/tmp/cf-test"))
os.environ.setdefault("DATABASE_URL", f"sqlite:///{TMP}/test.db")
os.environ.setdefault("STORAGE_DIR", str(TMP / "storage"))
os.environ.setdefault("WORK_DIR", str(TMP / "work"))
os.environ.setdefault("TRANSCRIBER", "mock")

from fastapi.testclient import TestClient  # noqa: E402


@pytest.fixture(scope="module")
def client():
    TMP.mkdir(parents=True, exist_ok=True)
    from app.main import app
    with TestClient(app) as c:
        r = c.post("/api/auth/register", json={"email": f"dl{time.time_ns()}@example.com", "password": "password123"})
        assert r.status_code == 200, r.text
        yield c


def test_validation(client):
    st = client.get("/api/downloads/status").json()
    assert "ready" in st and "problems" in st
    assert client.post("/api/downloads", json={"url": "https://vimeo.com/1"}).status_code == 400
    assert client.post("/api/downloads", json={"url": "https://youtu.be/dQw4w9WgXcQ", "quality": "8k"}).status_code == 400
    assert client.get("/api/downloads/doesnotexist").status_code == 404
    assert client.get("/api/downloads").json() == [] or isinstance(client.get("/api/downloads").json(), list)


def test_download_pipeline(client, tmp_path):
    from app.pipeline import downloader
    if downloader.status()["problems"]:
        pytest.skip("downloader prerequisites missing: " + "; ".join(downloader.status()["problems"]))
    from app.db import session_scope
    from app.jobs import run_job
    from app.models import Job
    from app.pipeline.media import ffmpeg_bin
    import subprocess

    src = tmp_path / "sample.mp4"
    subprocess.run([ffmpeg_bin(), "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25:duration=8",
                    "-f", "lavfi", "-i", "sine=duration=8", "-shortest", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", str(src)], check=True)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), partial(http.server.SimpleHTTPRequestHandler, directory=str(tmp_path)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        me = client.get("/api/auth/me").json()
        with session_scope() as db:
            j = Job(user_id=me["id"], kind="download", source_url=f"http://127.0.0.1:{srv.server_port}/sample.mp4", options={"quality": "720"})
            db.add(j)
            db.flush()
            jid = j.id
        run_job(jid)
        d = client.get(f"/api/downloads/{jid}").json()
        assert d["status"] == "done", d
        assert d["has_file"] and d["filename"].endswith(".mp4") and d["bytes"] > 1000
        f = client.get(f"/api/downloads/{jid}/file")
        assert f.status_code == 200 and "attachment" in f.headers["content-disposition"] and len(f.content) == d["bytes"]
        assert any(x["id"] == jid for x in client.get("/api/downloads").json())
        assert client.delete(f"/api/downloads/{jid}").json()["ok"]
        assert client.get(f"/api/downloads/{jid}").status_code == 404
    finally:
        srv.shutdown()
