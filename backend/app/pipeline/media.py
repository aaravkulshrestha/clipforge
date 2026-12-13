import glob
import json
import os
import re
import shutil
import subprocess
import threading
import time
from collections.abc import Callable
from pathlib import Path


class MediaError(RuntimeError):
    pass


# Text from ffmpeg/ffprobe is UTF-8 (titles, metadata); Windows would otherwise decode it as cp1252 and crash.
_TEXT = {"text": True, "encoding": "utf-8", "errors": "replace"}
_found: dict[str, str] = {}


def _candidates(name: str) -> list[str]:
    """Where to look for ffmpeg/ffprobe: env override, PATH, then common install locations.

    A terminal opened before FFmpeg was installed (e.g. via winget) has a stale PATH, so we
    also check the install folders directly instead of failing.
    """
    exe = name + (".exe" if os.name == "nt" else "")
    out = [os.environ.get(f"{name.upper()}_PATH", ""), os.environ.get(f"{name.upper()}_BINARY", "")]
    from ..config import get_settings

    ff_dir = get_settings().ffmpeg_dir or os.environ.get("FFMPEG_DIR", "")
    if ff_dir:
        out += [os.path.join(ff_dir, exe), os.path.join(ff_dir, "bin", exe)]
    out.append(shutil.which(name) or "")
    if os.name == "nt":
        la = os.environ.get("LOCALAPPDATA", "")
        pf = os.environ.get("ProgramFiles", r"C:\Program Files")
        out += [os.path.join(la, "Microsoft", "WinGet", "Links", exe)]
        out += sorted(glob.glob(os.path.join(la, "Microsoft", "WinGet", "Packages", "*FFmpeg*", "**", "bin", exe), recursive=True), reverse=True)
        out += [os.path.join(pf, "ffmpeg", "bin", exe), os.path.join("C:\\", "ffmpeg", "bin", exe),
                os.path.join(os.environ.get("ProgramData", r"C:\ProgramData"), "chocolatey", "bin", exe),
                os.path.join(os.path.expanduser("~"), "scoop", "shims", exe)]
    else:
        out += ["/usr/bin/" + name, "/usr/local/bin/" + name, "/opt/homebrew/bin/" + name]
    return [c for c in out if c]


def find_tool(name: str) -> str | None:
    if name in _found and os.path.isfile(_found[name]):
        return _found[name]
    for c in _candidates(name):
        if os.path.isfile(c):
            _found[name] = c  # only successes are cached, so installing FFmpeg later is picked up
            return c
    return None


def ffmpeg_bin() -> str:
    require_ffmpeg()
    return find_tool("ffmpeg")  # type: ignore[return-value]


def ffprobe_bin() -> str:
    require_ffmpeg()
    return find_tool("ffprobe")  # type: ignore[return-value]


def require_ffmpeg() -> None:
    missing = [n for n in ("ffmpeg", "ffprobe") if not find_tool(n)]
    if missing:
        raise MediaError(
            f"{' and '.join(missing)} not found. Install FFmpeg (Windows: winget install Gyan.FFmpeg) "
            "and restart the backend, or set FFMPEG_DIR in backend/.env to the folder containing ffmpeg."
        )


def probe(path: Path) -> dict:
    out = subprocess.run(
        [ffprobe_bin(), "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
        capture_output=True, **_TEXT,
    )
    if out.returncode != 0:
        raise MediaError("Could not read this file. Is it a valid MP4, MOV or WebM video?")
    data = json.loads(out.stdout)
    v = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), None)
    a = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), None)
    if v is None:
        raise MediaError("No video stream found in this file.")
    fps = 30.0
    rate = v.get("avg_frame_rate") or v.get("r_frame_rate") or "30/1"
    try:
        n, d = rate.split("/")
        fps = float(n) / float(d) if float(d) else 30.0
    except (ValueError, ZeroDivisionError):
        pass
    w, h = int(v.get("width", 0)), int(v.get("height", 0))
    rot = 0
    for sd in v.get("side_data_list", []) or []:
        if "rotation" in sd:
            rot = int(sd["rotation"])
    if abs(rot) in (90, 270):
        w, h = h, w
    return {
        "duration": float(data.get("format", {}).get("duration") or v.get("duration") or 0),
        "width": w,
        "height": h,
        "fps": round(fps, 3) if 1 < fps < 241 else 30.0,
        "has_audio": a is not None,
    }


STALL_S = 180  # no progress output for this long = ffmpeg is hung


def run_ffmpeg(args: list[str], duration: float | None = None, on_progress: Callable[[float], None] | None = None,
               cwd: Path | None = None) -> None:
    """Run ffmpeg, optionally reporting 0..1 progress parsed from -progress output."""
    cmd = [ffmpeg_bin(), "-hide_banner", "-y", "-nostdin", "-progress", "pipe:1", "-loglevel", "error", *args]
    kw = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=str(cwd) if cwd else None, **_TEXT, **kw)
    assert proc.stdout and proc.stderr
    err_chunks: list[str] = []
    # drain stderr concurrently so a chatty ffmpeg can never block on a full pipe
    t = threading.Thread(target=lambda: err_chunks.append(proc.stderr.read()), daemon=True)  # type: ignore[union-attr]
    t.start()
    # Watchdog: -progress prints every ~0.5 s while ffmpeg works. Silence for STALL_S means it has
    # deadlocked (seen with split filter graphs feeding two outputs), which would otherwise hold a
    # worker thread forever and leave the clip "rendering" for good.
    last = [time.monotonic()]
    stalled = threading.Event()
    done = threading.Event()

    def watch() -> None:
        while not done.wait(5):
            if time.monotonic() - last[0] > STALL_S:
                stalled.set()
                proc.kill()
                return

    threading.Thread(target=watch, daemon=True).start()
    try:
        for line in proc.stdout:
            last[0] = time.monotonic()
            if on_progress and duration and line.startswith("out_time_ms="):
                try:
                    on_progress(min(1.0, int(line.split("=")[1]) / 1e6 / duration))
                except ValueError:
                    pass
        code = proc.wait()
    finally:
        done.set()
    t.join(timeout=5)
    err = "".join(err_chunks)
    if stalled.is_set():
        raise MediaError(f"FFmpeg stopped responding for {STALL_S}s and was stopped. Try rendering again.")
    if code != 0:
        raise MediaError(f"FFmpeg failed: {err.strip()[-800:]}")


def extract_audio(src: Path, dst: Path) -> Path:
    run_ffmpeg(["-i", str(src), "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", str(dst)])
    return dst


def thumbnail(src: Path, dst: Path, at: float, width: int = 640) -> Path:
    run_ffmpeg(["-ss", f"{max(0, at):.2f}", "-i", str(src), "-frames:v", "1", "-vf", f"scale={width}:-2", "-q:v", "4", str(dst)])
    return dst


_PTS = re.compile(r"Parsed_showinfo.*?pts_time:\s*([0-9.]+)")


def scene_cuts(src: Path, start: float, dur: float, threshold: float = 0.3) -> list[float]:
    """Shot-change times in seconds from `start`.

    Uses the same `-ss` input seek as the render, so the times line up frame-exactly with the
    render's crop timeline (each time is the first frame of the new shot).
    """
    cmd = [ffmpeg_bin(), "-hide_banner", "-nostdin", "-nostats", "-ss", f"{start:.3f}", "-t", f"{dur:.3f}", "-i", str(src),
           "-an", "-sn", "-vf", f"scale=192:-2,select='gt(scene,{threshold})',showinfo", "-f", "null", "-"]
    kw = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}
    out = subprocess.run(cmd, capture_output=True, timeout=max(60.0, dur * 4), **_TEXT, **kw)
    if out.returncode != 0:
        raise MediaError(f"Scene detection failed: {out.stderr.strip()[-300:]}")
    return sorted({round(float(m), 3) for m in _PTS.findall(out.stderr) if 0 < float(m) < dur})


_safe = re.compile(r"[^A-Za-z0-9._-]+")


def safe_filename(name: str, fallback: str = "video") -> str:
    name = _safe.sub("_", name).strip("._")
    return name[:120] or fallback
