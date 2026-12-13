"""Final encode: cut → reframe → (captions) → H.264/AAC MP4, captioned and clean in one pass."""

import os
from collections.abc import Callable
from pathlib import Path

from . import effects as fx
from . import quality
from . import stream as stream_layout
from .media import run_ffmpeg
from .reframe import CropPlan, sendcmd_script

FONTS_DIR = Path(__file__).resolve().parent.parent / "assets" / "fonts"


def output_size(aspect: str, max_h: int) -> tuple[int, int]:
    """Full 1080p for every aspect (1080x1920 for 9:16), whatever the source resolution. Platforms re-compress
    anything smaller and it looks soft. Low-res sources are upscaled with lanczos plus sharpening
    (quality.upscale_fix). Only an admin export cap below 1080p makes it smaller."""
    w, h = {"9:16": (1080, 1920), "1:1": (1080, 1080), "4:5": (1080, 1350), "16:9": (1920, 1080)}.get(aspect, (1080, 1920))
    if h > max_h:
        f = max_h / h
        w, h = int(w * f), int(h * f)
    return w - w % 2, h - h % 2


def _esc_filter_path(p: Path) -> str:
    s = str(p.resolve()).replace("\\", "/")
    return s.replace(":", r"\:").replace("'", r"\'").replace(",", r"\,")


def _filter_path(p: Path, work: Path) -> str:
    """Path for use *inside* a filtergraph. ffmpeg runs with cwd=work, so files there are referenced by
    a bare relative name. That avoids escaping drive letters (C:) and backslashes on Windows."""
    p, work = p.resolve(), work.resolve()
    try:
        rel = os.path.relpath(p, work).replace("\\", "/")
    except ValueError:  # different drive on Windows
        return _esc_filter_path(p)
    if any(ch in rel for ch in ":',[];="):
        return _esc_filter_path(p)
    return rel


def render(
    src: Path, start: float, end: float, plan: CropPlan, out_w: int, out_h: int,
    out_captioned: Path | None, out_clean: Path | None, ass_file: Path | None, volume: float = 1.0,
    has_audio: bool = True, work: Path | None = None, on_progress: Callable[[float], None] | None = None,
    effects: dict | None = None,
) -> None:
    dur = max(0.1, end - start)
    e = fx.normalize(effects)
    out_dur = fx.output_duration(e, dur)
    look = fx.video_filters(e)
    v_speed, a_speed = fx.speed_filters(e)
    v_fade, a_fade = fx.fade_filters(e, out_dur)
    post = ",".join(p for p in (look, v_speed, v_fade) if p)
    post = ("," + post) if post else ""
    work = (work or src.parent).resolve()
    src = Path(src).resolve()
    out_captioned = Path(out_captioned).resolve() if out_captioned else None
    out_clean = Path(out_clean).resolve() if out_clean else None
    if plan.mode == "stream" and plan.stream and plan.stream.get("cam"):
        vf = stream_layout.filtergraph(plan.stream, plan.src[0], plan.src[1], out_w, out_h) + f",setsar=1{post},format=yuv420p[base]"
    elif plan.mode == "blur":
        sw, sh = plan.src
        pre, sharp = quality.upscale_fix(min(out_w / sw, out_h / sh)) if sw and sh else ("", "")
        vf = (
            f"[0:v]split=2[bgsrc][fgsrc];"
            # the blurred background doesn't need detail: scale it small first (much faster blur), then up
            f"[bgsrc]scale={out_w // 4}:{out_h // 4}:force_original_aspect_ratio=increase,crop={out_w // 4}:{out_h // 4},"
            f"gblur=sigma=7,scale={out_w}:{out_h},eq=brightness=-0.08[bg];"
            f"[fgsrc]{pre}scale={out_w}:{out_h}:force_original_aspect_ratio=decrease:flags={quality.SCALE_FLAGS}{sharp}[fg];"
            f"[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1{post},format=yuv420p[base]"
        )
    else:
        cmd_path = work / "crop.cmd"
        cmd_path.write_text(sendcmd_script(plan) or "0.0 crop@rf x '0';\n")
        x0 = plan.keyframes[0][1] if plan.keyframes else 0
        pre, sharp = quality.upscale_fix(out_h / plan.crop_h) if plan.crop_h else ("", "")
        vf = (
            f"[0:v]sendcmd=f='{_filter_path(cmd_path, work)}',"
            f"crop@rf=w={plan.crop_w}:h={plan.crop_h}:x={x0:.1f}:y=(ih-{plan.crop_h})/2,"
            f"{pre}scale={out_w}:{out_h}:flags={quality.SCALE_FLAGS}{sharp},setsar=1{post},format=yuv420p[base]"
        )
    outputs: list[tuple[str, Path]] = []
    if out_captioned and ass_file:
        fonts = f":fontsdir='{_filter_path(FONTS_DIR, work)}'" if FONTS_DIR.exists() else ""
        if out_clean:
            vf += f";[base]split=2[vclean][vcap0];[vcap0]ass=filename='{_filter_path(ass_file, work)}'{fonts}[vcap]"
            outputs = [("[vcap]", out_captioned), ("[vclean]", out_clean)]
        else:
            vf += f";[base]ass=filename='{_filter_path(ass_file, work)}'{fonts}[vcap]"
            outputs = [("[vcap]", out_captioned)]
    else:
        target = out_clean or out_captioned
        assert target is not None
        outputs = [("[base]", target)]

    # Audio is filtered once inside the graph and split, like the video. Filtering it per output with -af
    # deadlocks ffmpeg 9 when the speed changes and there are two outputs (captioned + clean).
    a_labels: list[str] = []
    if has_audio:
        af = ",".join(p for p in (a_speed, f"volume={volume:.2f}", a_fade) if p)
        a_labels = [f"[aout{i}]" for i in range(len(outputs))]
        vf += f";[0:a:0]{af}" + (f",asplit={len(a_labels)}" if len(a_labels) > 1 else "") + "".join(a_labels)
    args = ["-ss", f"{start:.3f}", "-t", f"{dur:.3f}", "-i", str(src), "-filter_complex", vf]
    for i, (label, path) in enumerate(outputs):
        args += ["-map", label]
        if a_labels:
            args += ["-map", a_labels[i], "-c:a", "aac", "-b:a", "256k", "-ar", "48000"]
        args += [*quality.video_codec_args(), "-movflags", "+faststart", str(path)]
    run_ffmpeg(args, duration=out_dur, on_progress=on_progress, cwd=work)
