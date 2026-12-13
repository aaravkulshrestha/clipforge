"""Object storage abstraction: local filesystem or any S3-compatible service."""

import errno
import os
import shutil
from pathlib import Path
from typing import Protocol

from .config import get_settings


class Storage(Protocol):
    def put_file(self, local_path: Path, key: str) -> str: ...
    def move_file(self, local_path: Path, key: str) -> str: ...
    def fetch(self, key: str, dest: Path) -> Path: ...
    def local_path(self, key: str) -> Path | None: ...
    def presigned_url(self, key: str, filename: str | None = None) -> str | None: ...
    def delete(self, key: str) -> None: ...
    def delete_prefix(self, prefix: str) -> None: ...


class LocalStorage:
    def __init__(self, root: Path):
        self.root = root.resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def _p(self, key: str) -> Path:
        p = (self.root / key).resolve()
        if not str(p).startswith(str(self.root)):
            raise ValueError("invalid key")
        return p

    def put_file(self, local_path: Path, key: str) -> str:
        dst = self._p(key)
        dst.parent.mkdir(parents=True, exist_ok=True)
        if Path(local_path).resolve() != dst:
            shutil.copyfile(local_path, dst)
        return key

    def move_file(self, local_path: Path, key: str) -> str:
        """Like put_file but consumes the local file: a rename on the same drive (instant, no extra space)."""
        dst = self._p(key)
        dst.parent.mkdir(parents=True, exist_ok=True)
        if Path(local_path).resolve() != dst:
            try:
                os.replace(local_path, dst)  # same drive: rename, overwriting an older source
            except OSError as e:
                if e.errno != errno.EXDEV:  # only fall back to copying across drives
                    raise
                shutil.copyfile(local_path, dst)
                Path(local_path).unlink(missing_ok=True)
        return key

    def fetch(self, key: str, dest: Path) -> Path:
        src = self._p(key)
        if not src.exists():
            raise FileNotFoundError(key)
        return src  # no copy needed locally

    def local_path(self, key: str) -> Path | None:
        p = self._p(key)
        return p if p.exists() else None

    def presigned_url(self, key: str, filename: str | None = None) -> str | None:
        return None

    def delete(self, key: str) -> None:
        p = self._p(key)
        if p.exists():
            p.unlink()

    def delete_prefix(self, prefix: str) -> None:
        p = self._p(prefix)
        if p.is_dir():
            shutil.rmtree(p, ignore_errors=True)


class S3Storage:
    def __init__(self):
        import boto3

        s = get_settings()
        self.bucket = s.s3_bucket
        self.client = boto3.client(
            "s3",
            endpoint_url=s.s3_endpoint_url or None,
            region_name=s.s3_region or None,
            aws_access_key_id=s.s3_access_key_id or None,
            aws_secret_access_key=s.s3_secret_access_key or None,
        )

    def put_file(self, local_path: Path, key: str) -> str:
        self.client.upload_file(str(local_path), self.bucket, key)
        return key

    def move_file(self, local_path: Path, key: str) -> str:
        self.put_file(local_path, key)
        Path(local_path).unlink(missing_ok=True)
        return key

    def fetch(self, key: str, dest: Path) -> Path:
        dest.parent.mkdir(parents=True, exist_ok=True)
        if not dest.exists():
            self.client.download_file(self.bucket, key, str(dest))
        return dest

    def local_path(self, key: str) -> Path | None:
        return None

    def presigned_url(self, key: str, filename: str | None = None) -> str | None:
        params = {"Bucket": self.bucket, "Key": key}
        if filename:
            params["ResponseContentDisposition"] = f'attachment; filename="{filename}"'
        return self.client.generate_presigned_url("get_object", Params=params, ExpiresIn=3600)

    def delete(self, key: str) -> None:
        self.client.delete_object(Bucket=self.bucket, Key=key)

    def delete_prefix(self, prefix: str) -> None:
        paginator = self.client.get_paginator("list_objects_v2")
        for page in paginator.paginate(Bucket=self.bucket, Prefix=prefix):
            objs = [{"Key": o["Key"]} for o in page.get("Contents", [])]
            if objs:
                self.client.delete_objects(Bucket=self.bucket, Delete={"Objects": objs})


GB = 1024 ** 3
_MARGIN = GB // 2  # keep this much free so the OS, the database and renders don't run out either


def _size(n: float) -> str:
    return f"{n / GB:.1f} GB" if n >= GB else f"{max(1, round(n / 1024 ** 2))} MB"


def upload_space_problem(upload_bytes: int) -> str | None:
    """Whether the server's disk(s) can take an upload of this size, as a user-facing message (None = fine).

    Receiving an upload needs it twice at the peak: the web server's temporary copy (system temp
    folder) plus the app's own copy in work_dir, which is then moved into storage.
    """
    import tempfile
    from collections import defaultdict

    s = get_settings()
    need: dict[str, int] = defaultdict(int)
    drives: dict[str, Path] = {}
    for d in (Path(tempfile.gettempdir()), s.work_dir.resolve()):
        anchor = d.resolve().anchor or str(d.resolve())
        need[anchor] += upload_bytes
        drives[anchor] = d
    for anchor, n in need.items():
        try:
            free = shutil.disk_usage(drives[anchor]).free
        except OSError:
            continue
        if free < n + _MARGIN:
            return (f"Not enough free disk space on the server for this {_size(upload_bytes)} video: about "
                    f"{_size(n + _MARGIN)} is needed on {anchor} but only {_size(free)} is free. "
                    "Free up space on that drive (or use a shorter/smaller video) and try again.")
    return None


_storage: Storage | None = None


def get_storage() -> Storage:
    global _storage
    if _storage is None:
        s = get_settings()
        _storage = S3Storage() if s.storage_backend == "s3" else LocalStorage(s.storage_dir)
    return _storage
