"""Output quality shared by every render: scaler, upscale clean-up and the H.264 encode settings."""

from ..config import get_settings

# Sharp, accurate resize with full-resolution chroma (default bicubic smears colour edges and fine text).
SCALE_FLAGS = "lanczos+accurate_rnd+full_chroma_int"

_PRESETS = ("ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow", "slower", "veryslow")


def upscale_fix(factor: float) -> tuple[str, str]:
    """Filters to wrap around a resize that enlarges the picture by `factor`.

    Returns (before, after): `before` ends with a comma and `after` starts with one, so both drop straight
    into a chain. A 9:16 cut from a 1080p video is enlarged ~1.8x, and a small facecam even more, so edges go
    soft. Light luma-only sharpening after the resize restores them. Very low-res sources also get a mild
    spatial denoise first, so compression blocks aren't blown up and sharpened. Nothing when barely enlarged.
    """
    if factor < 1.12:
        return "", ""
    amount = 0.35 if factor < 1.5 else 0.55 if factor < 2.2 else 0.7
    before = "hqdn3d=1.5:1.2:0:0," if factor >= 2.0 else ""
    return before, f",unsharp=5:5:{amount}:5:5:0"


def video_codec_args() -> list[str]:
    """libx264 at high quality.

    `slow` + CRF 18 is visually transparent at 1080p. aq-mode 3 keeps dark scenes and flat gradients free of
    banding and blocking. The outputs are tagged BT.709 so phones and platforms don't guess the colours wrong.
    """
    s = get_settings()
    preset = s.render_preset if s.render_preset in _PRESETS else "slow"
    crf = min(30, max(12, int(s.render_crf)))
    return ["-c:v", "libx264", "-preset", preset, "-crf", str(crf), "-profile:v", "high",
            "-x264-params", "aq-mode=3", "-pix_fmt", "yuv420p",
            "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"]
