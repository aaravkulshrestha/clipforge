"""Low disk space: big uploads are refused up front with a clear message, not 'error parsing the body'."""
import os
from collections import namedtuple
from pathlib import Path

TMP = Path(os.environ.get("CF_TEST_DIR", "/tmp/cf-test"))
os.environ.setdefault("DATABASE_URL", f"sqlite:///{TMP}/test.db")
os.environ.setdefault("STORAGE_DIR", str(TMP / "storage"))
os.environ.setdefault("WORK_DIR", str(TMP / "work"))
os.environ.setdefault("TRANSCRIBER", "mock")

from fastapi.testclient import TestClient  # noqa: E402

GB = 1024 ** 3
Usage = namedtuple("Usage", "total used free")


def test_space_check(monkeypatch):
    from app import storage

    monkeypatch.setattr(storage.shutil, "disk_usage", lambda _p: Usage(250 * GB, 248 * GB, 2 * GB))
    msg = storage.upload_space_problem(3 * GB)
    assert msg and "3.0 GB video" in msg and "2.0 GB is free" in msg
    assert storage.upload_space_problem(100 * 1024 * 1024) is None


def test_big_upload_refused_before_reading_the_body(monkeypatch):
    TMP.mkdir(parents=True, exist_ok=True)
    from app import storage
    from app.main import app

    monkeypatch.setattr(storage, "upload_space_problem", lambda n: f"no room for {n} bytes")
    with TestClient(app) as c:
        body = b"x" * (21 * 1024 * 1024)
        r = c.post("/api/projects", content=body, headers={"Content-Type": "multipart/form-data; boundary=zz", "Origin": "http://localhost:3000"})
        assert r.status_code == 507 and r.json()["detail"] == f"no room for {len(body)} bytes"
        # the browser must be able to read it (uploads go straight to :8000, cross-origin)
        assert r.headers.get("access-control-allow-origin") == "http://localhost:3000"
