"""Editing effects applied at render time: looks/colour, speed, fades, manual pan keyframes.

Stored per clip as a JSON dict (Clip.effects). Everything here is validated/normalised in
`normalize()` so the renderer and the API agree on ranges.
"""

from __future__ import annotations

LOOKS: dict[str, str] = {
    # name -> ffmpeg video filter chain (applied after crop/scale, before captions)
    "none": "",
    "warm": "colorbalance=rs=0.08:gs=0.02:bs=-0.08,eq=saturation=1.08",
    "cool": "colorbalance=rs=-0.06:gs=0.0:bs=0.10,eq=saturation=1.02",
    "vivid": "eq=saturation=1.45:contrast=1.08",
    "mono": "hue=s=0,eq=contrast=1.06",
    "cinematic": "eq=contrast=1.14:saturation=0.86,colorbalance=rs=0.05:bs=0.08:rh=0.05:bh=-0.04",
    "vintage": "curves=preset=vintage,eq=saturation=0.9",
    "faded": "eq=contrast=0.88:brightness=0.05:saturation=0.78",
}

# approximate CSS equivalents so the live preview matches the render reasonably closely
LOOKS_CSS: dict[str, str] = {
    "none": "",
    "warm": "sepia(0.18) saturate(1.1)",
    "cool": "hue-rotate(-8deg) saturate(1.02) brightness(1.02)",
    "vivid": "saturate(1.45) contrast(1.08)",
    "mono": "grayscale(1) contrast(1.06)",
    "cinematic": "contrast(1.14) saturate(0.86) sepia(0.08)",
    "vintage": "sepia(0.35) contrast(0.95) saturate(0.9)",
    "faded": "contrast(0.88) brightness(1.05) saturate(0.78)",
}

DEFAULTS = {
    "look": "none",
    "brightness": 0.0,   # -0.3 .. 0.3  (ffmpeg eq brightness)
    "contrast": 1.0,     # 0.6 .. 1.6
    "saturation": 1.0,   # 0 .. 2
    "speed": 1.0,        # 0.5 .. 2
    "fade_in": 0.0,      # seconds
    "fade_out": 0.0,
    "keyframes": [],     # [[t_rel_s, x01], ...] manual pan keyframes (relative to clip start)
}


def _f(v, lo, hi, default):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return default
    if x != x:  # NaN
        return default
    return max(lo, min(hi, x))


def normalize(raw: dict | None, duration: float | None = None) -> dict:
    raw = raw or {}
    out = dict(DEFAULTS)
    look = str(raw.get("look", "none"))
    out["look"] = look if look in LOOKS else "none"
    out["brightness"] = round(_f(raw.get("brightness"), -0.3, 0.3, 0.0), 3)
    out["contrast"] = round(_f(raw.get("contrast"), 0.6, 1.6, 1.0), 3)
    out["saturation"] = round(_f(raw.get("saturation"), 0.0, 2.0, 1.0), 3)
    out["speed"] = round(_f(raw.get("speed"), 0.5, 2.0, 1.0), 2)
    out["fade_in"] = round(_f(raw.get("fade_in"), 0.0, 3.0, 0.0), 2)
    out["fade_out"] = round(_f(raw.get("fade_out"), 0.0, 3.0, 0.0), 2)
    kfs = []
    for item in raw.get("keyframes") or []:
        try:
            t, x = float(item[0]), float(item[1])
        except (TypeError, ValueError, IndexError):
            continue
        if t < 0 or (duration is not None and t > duration + 0.01):
            continue
        kfs.append([round(t, 3), round(max(0.0, min(1.0, x)), 4)])
    kfs.sort(key=lambda k: k[0])
    # drop duplicate times (keep the last one set)
    dedup: dict[float, list] = {}
    for k in kfs:
        dedup[k[0]] = k
    out["keyframes"] = list(dedup.values())[:60]
    return out


def is_default(e: dict) -> bool:
    n = normalize(e)
    return all(n[k] == DEFAULTS[k] for k in DEFAULTS)


def video_filters(e: dict) -> str:
    """Colour/look part of the video chain. Empty string when nothing to do."""
    e = normalize(e)
    parts = []
    if LOOKS.get(e["look"]):
        parts.append(LOOKS[e["look"]])
    if e["brightness"] != 0 or e["contrast"] != 1 or e["saturation"] != 1:
        parts.append(f"eq=brightness={e['brightness']:.3f}:contrast={e['contrast']:.3f}:saturation={e['saturation']:.3f}")
    return ",".join(parts)


def speed_filters(e: dict) -> tuple[str, str]:
    """(video, audio) filters for playback speed."""
    s = normalize(e)["speed"]
    if abs(s - 1.0) < 1e-3:
        return "", ""
    v = f"setpts=PTS/{s:.3f}"
    # atempo accepts 0.5..100 per stage; chain stages for very slow speeds
    a_parts, rem = [], s
    while rem < 0.5:
        a_parts.append("atempo=0.5")
        rem /= 0.5
    a_parts.append(f"atempo={rem:.3f}")
    return v, ",".join(a_parts)


def fade_filters(e: dict, out_duration: float) -> tuple[str, str]:
    e = normalize(e)
    v, a = [], []
    if e["fade_in"] > 0:
        d = min(e["fade_in"], out_duration / 2)
        v.append(f"fade=t=in:st=0:d={d:.2f}")
        a.append(f"afade=t=in:st=0:d={d:.2f}")
    if e["fade_out"] > 0:
        d = min(e["fade_out"], out_duration / 2)
        st = max(0.0, out_duration - d)
        v.append(f"fade=t=out:st={st:.2f}:d={d:.2f}")
        a.append(f"afade=t=out:st={st:.2f}:d={d:.2f}")
    return ",".join(v), ",".join(a)


def output_duration(e: dict, src_duration: float) -> float:
    return src_duration / normalize(e)["speed"]


def retime_words(words: list[dict], speed: float) -> list[dict]:
    if abs(speed - 1.0) < 1e-3:
        return words
    return [{**w, "s": round(w["s"] / speed, 3), "e": round(w["e"] / speed, 3)} for w in words]
