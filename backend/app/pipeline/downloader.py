"""YouTube → MP4 downloader (separate from the clipping pipeline).

Uses yt-dlp. Since yt-dlp 2025.11 YouTube needs the `yt-dlp-ejs` package (installed by
`pip install "yt-dlp[default]"`) plus a JavaScript runtime: Deno (preferred) or Node.js 22.6+.
Output is always an H.264/AAC MP4 where YouTube offers one, so it plays everywhere and can be
uploaded straight into a Clip Farm project.
"""

import logging
import os
import shutil
import sys
import time
from pathlib import Path

from ..config import get_settings
from ..db import session_scope
from ..jobs import update
from ..models import Job
from ..storage import get_storage
from . import media

log = logging.getLogger("clipforge.downloader")

QUALITIES = {"best": 2160, "1080": 1080, "720": 720, "480": 480}
# Highest resolution first (a 9:16 cut from 1440p/4K is far sharper than one from 1080p), then frame rate,
# then the most compatible codec at that size: H.264 > VP9 > AV1 (YouTube only serves H.264 up to 1080p).
FORMAT_SORT = ["res", "fps", "+vcodec"]


def extra_site() -> Path:
    """Where "Set up now" installs yt-dlp: outside the project folder, so `uvicorn --reload`
    (which watches backend/, including .venv) doesn't restart the server mid-install."""
    base = os.environ.get("CLIPFARM_PKG_DIR") or str(Path.home() / ".clipfarm")
    return Path(base) / f"pylib-py{sys.version_info.major}{sys.version_info.minor}"


def _ensure_path() -> None:
    p = str(extra_site())
    if os.path.isdir(p) and p not in sys.path:
        sys.path.append(p)  # appended: packages already in the venv keep priority


_ensure_path()


def yt_dlp_version() -> str | None:
    _ensure_path()
    try:
        import yt_dlp

        return yt_dlp.version.__version__
    except Exception:  # noqa: BLE001
        return None


def ejs_installed() -> bool:
    _ensure_path()
    try:
        import yt_dlp_ejs  # noqa: F401

        return True
    except ImportError:
        return False


def _node_ok(path: str) -> bool:
    import subprocess

    try:
        out = subprocess.run([path, "--version"], capture_output=True, text=True, timeout=10).stdout.strip().lstrip("v")
        major, minor = (int(x) for x in out.split(".")[:2])
        return (major, minor) >= (22, 6)
    except Exception:  # noqa: BLE001
        return False


def _which(name: str, extra: list[str]) -> str | None:
    p = shutil.which(name)
    if p:
        return p
    for c in extra:
        if c and os.path.isfile(c):
            return c
    return None


def js_runtime() -> tuple[str, str] | None:
    """(runtime, path) for the first usable JS runtime: Deno, then Node.js >= 22.6, then Bun."""
    home = os.path.expanduser("~")
    exe = ".exe" if os.name == "nt" else ""
    la = os.environ.get("LOCALAPPDATA", "")
    pf = os.environ.get("ProgramFiles", "")
    deno = _which("deno", [os.path.join(home, ".deno", "bin", "deno" + exe), os.path.join(la, "Microsoft", "WinGet", "Links", "deno.exe")])
    if deno:
        return "deno", deno
    node = _which("node", [os.path.join(pf, "nodejs", "node.exe")])
    if node and _node_ok(node):
        return "node", node
    bun = _which("bun", [os.path.join(home, ".bun", "bin", "bun" + exe)])
    if bun:
        return "bun", bun
    return None


def status() -> dict:
    rt = js_runtime()
    ff = media.find_tool("ffmpeg")
    enabled = get_settings().youtube_downloader
    version = yt_dlp_version()
    problems = []
    if not version:
        problems.append('yt-dlp is not installed. Run: pip install "yt-dlp[default]"')
    elif not ejs_installed():
        problems.append('yt-dlp-ejs is missing. Run: pip install -U "yt-dlp[default]"')
    if not rt:
        problems.append("No JavaScript runtime found. Install Deno (winget install DenoLand.Deno) or Node.js 22.6+.")
    if not ff:
        problems.append("FFmpeg not found (needed to merge video and audio).")
    return {"enabled": enabled, "yt_dlp": version, "js_runtime": rt[0] if rt else None,
            "ffmpeg": bool(ff), "ready": enabled and not problems, "problems": problems}


def _format(quality: str) -> str:
    h = QUALITIES.get(quality)
    cap = f"[height<={h}]" if h else ""
    # Highest SDR resolution under the cap (FORMAT_SORT ranks the candidates) with AAC audio, merged into MP4.
    # HDR is skipped: it would come out washed-out after the SDR clip render.
    return "/".join([
        f"bv*{cap}[dynamic_range=SDR]+ba[ext=m4a]",
        f"bv*{cap}[dynamic_range=SDR]+ba",
        f"bv*{cap}+ba",
        f"b{cap}",
        "b",
    ])


def run_download(job_id: str) -> None:
    import yt_dlp

    s = get_settings()
    with session_scope() as db:
        job = db.get(Job, job_id)
        url, user_id = job.source_url, job.user_id
        quality = (job.options or {}).get("quality", "best")
    if not s.youtube_downloader:
        raise RuntimeError("The YouTube downloader is turned off on this server.")
    st = status()
    if st["problems"]:
        raise RuntimeError(" ".join(st["problems"]))

    work = (s.work_dir / "downloads" / job_id).resolve()
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir(parents=True, exist_ok=True)
    rt = js_runtime()
    last = {"t": 0.0, "file": None, "n": 0}

    def hook(d: dict) -> None:
        if d.get("status") != "downloading":
            return
        fn = d.get("filename")
        if fn != last["file"]:  # video stream, then audio stream
            last["file"], last["n"] = fn, last["n"] + 1
        now = time.monotonic()
        if now - last["t"] < 1.0:
            return
        last["t"] = now
        total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
        got = d.get("downloaded_bytes") or 0
        frac = min(1.0, got / total) if total else 0.0
        part = "video" if last["n"] <= 1 else "audio"
        span = (8, 80) if last["n"] <= 1 else (80, 92)
        mb = f"{got / 1048576:.0f} of {total / 1048576:.0f} MB" if total else f"{got / 1048576:.0f} MB"
        update(job_id, stage="downloading", progress=span[0] + (span[1] - span[0]) * frac,
               message=f"Downloading {part}… {int(frac * 100)}% ({mb})")

    def pp_hook(d: dict) -> None:
        if d.get("status") == "started":
            update(job_id, stage="merging", progress=93, message="Merging video and audio into MP4")

    opts = {
        "format": _format(quality),
        "format_sort": FORMAT_SORT,
        "merge_output_format": "mp4",
        "outtmpl": str(work / "%(id)s.%(ext)s"),
        "paths": {"home": str(work), "temp": str(work)},
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "windowsfilenames": True,
        "progress_hooks": [hook],
        "postprocessor_hooks": [pp_hook],
        "postprocessors": [{"key": "FFmpegVideoRemuxer", "preferedformat": "mp4"}],
        "ffmpeg_location": os.path.dirname(media.find_tool("ffmpeg") or ""),
        "retries": 5,
        "fragment_retries": 5,
        "socket_timeout": 30,
    }
    if rt:
        opts["js_runtimes"] = {rt[0]: {"path": rt[1]}}

    update(job_id, stage="fetching_info", progress=3, message="Reading video information")
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False)
            if info.get("_type") == "playlist":
                raise RuntimeError("That link is a playlist. Paste a link to a single video.")
            title = (info.get("title") or "video").strip()
            with session_scope() as db:
                j = db.get(Job, job_id)
                j.output_name = f"{media.safe_filename(title)}.mp4"
                j.options = {**(j.options or {}), "title": title, "duration": info.get("duration"),
                             "thumbnail": info.get("thumbnail"), "video_id": info.get("id")}
            update(job_id, stage="downloading", progress=6, message="Starting download")
            ydl.process_ie_result(info, download=True)
    except yt_dlp.utils.DownloadError as e:
        msg = str(e).replace("ERROR: ", "").strip()
        msg = msg.split("; please report this issue")[0].split(" please report this issue")[0]
        low = msg.lower()
        if "sign in to confirm" in low:
            msg = "YouTube asked to confirm you're not a bot. Try again later or from a different network."
        elif "private video" in low or "video unavailable" in low:
            msg = "This video is private, removed or not available in your country."
        elif "unable to connect" in low or "timed out" in low or "getaddrinfo" in low or "proxy" in low:
            msg = "Couldn't reach YouTube. Check your internet connection and try again. (" + msg[:200] + ")"
        raise RuntimeError(msg[:500]) from None

    outs = sorted(work.glob("*.mp4"), key=lambda p: p.stat().st_size, reverse=True)
    if not outs:
        raise RuntimeError("Download finished but no MP4 was produced.")
    out = outs[0]
    update(job_id, stage="saving", progress=97, message="Saving file")
    key = get_storage().put_file(out, f"downloads/{user_id}/{job_id}.mp4")
    size = out.stat().st_size
    shutil.rmtree(work, ignore_errors=True)
    with session_scope() as db:
        j = db.get(Job, job_id)
        j.output_key, j.output_bytes = key, size
        j.message = f"Ready · {size / 1048576:.1f} MB"


def cleanup(job: Job) -> None:
    if job.output_key:
        try:
            get_storage().delete(job.output_key)
        except Exception:  # noqa: BLE001
            log.exception("could not delete download %s", job.id)
    shutil.rmtree(get_settings().work_dir / "downloads" / job.id, ignore_errors=True)


def describe(job: Job) -> dict:
    o = job.options or {}
    return {
        "id": job.id, "url": job.source_url, "quality": o.get("quality", "best"), "title": o.get("title"),
        "duration": o.get("duration"), "thumbnail": o.get("thumbnail"), "video_id": o.get("video_id"),
        "status": job.status, "stage": job.stage, "progress": round(job.progress or 0, 1), "message": job.message,
        "error": job.error, "filename": job.output_name, "bytes": job.output_bytes, "has_file": bool(job.output_key),
        "created_at": job.created_at.isoformat() if job.created_at else None,
    }


# ---------------------------------------------------------------- one-click setup

def run_setup(job_id: str) -> None:
    """Install yt-dlp (+ejs) into this Python and make sure a JS runtime exists. Runs as a background job."""
    import subprocess
    import sys

    def step(progress: float, msg: str) -> None:
        update(job_id, stage="setup", progress=progress, message=msg)

    step(5, "Installing yt-dlp (this can take a minute)")
    target = extra_site()
    target.mkdir(parents=True, exist_ok=True)
    # Detached from our console/process group: a server restart (Ctrl+C) can't cancel the install.
    kw: dict = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {"start_new_session": True}
    cmd = [sys.executable, "-m", "pip", "install", "--upgrade", "--target", str(target),
           "--no-warn-script-location", "--disable-pip-version-check", "yt-dlp[default]"]
    r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", **kw)
    if r.returncode != 0:
        tail = [ln for ln in (r.stderr or r.stdout).strip().splitlines() if ln.strip()][-3:]
        raise RuntimeError("pip could not install yt-dlp: " + " ".join(tail)[:400])
    # make the fresh install importable in this running process
    import importlib

    _ensure_path()
    importlib.invalidate_caches()
    for m in ("yt_dlp", "yt_dlp_ejs"):
        sys.modules.pop(m, None)
        try:
            importlib.import_module(m)
        except Exception as e:  # noqa: BLE001
            log.warning("import %s after install failed: %s", m, e)

    step(60, "Checking for a JavaScript runtime")
    if js_runtime() is None:
        if os.name == "nt" and shutil.which("winget"):
            step(65, "Installing Deno with winget")
            r = subprocess.run(["winget", "install", "--id", "DenoLand.Deno", "-e", "--source", "winget",
                                "--accept-package-agreements", "--accept-source-agreements"],
                               capture_output=True, text=True, encoding="utf-8", errors="replace")
            if r.returncode not in (0, -1978335189):  # 0x8A15002B = already installed
                raise RuntimeError("winget could not install Deno. Install it manually: https://deno.com (then restart the backend).")
        elif shutil.which("brew"):
            step(65, "Installing Deno with Homebrew")
            subprocess.run(["brew", "install", "deno"], capture_output=True, text=True)
        else:
            raise RuntimeError("yt-dlp is installed, but no JavaScript runtime was found. Install Deno from https://deno.com or Node.js 22.6+, then restart the backend.")
    st = status()
    if st["problems"]:
        raise RuntimeError("Setup finished but something is still missing: " + " ".join(st["problems"]))
    update(job_id, progress=100, message="Downloader ready")
