"""Stream layout: the streamer's facecam on top, the gameplay below (30 / 70 by default).

Stored per clip as Clip.stream_layout (all positions are fractions of the source frame):
    {"cam": [x, y, w, h] | None,   # the facecam region shown in the top panel
     "split": 0.30,                # share of the output height given to the facecam
     "game_x": 0.5,                # horizontal centre of the gameplay crop
     "game_fit": "crop" | "fit",   # crop the gameplay to fill, or show it whole over a blurred copy
     "auto": True}                 # True = re-detect on every render; False = the user placed it

Facecam detection (no ML beyond the face detector reframe.py already uses):
  1. Sample ~20 frames across the clip and find faces. A facecam face sits in the same place in nearly
     every frame; faces in the game (cutscenes, NPCs) move around and come and go. So faces are grouped
     by position and the steadiest, most frequent group wins.
  2. Find the overlay rectangle around that face: gameplay changes constantly while the streamer's room
     barely changes, so the cam is the low-change region connected to the face. Its bounding box is the
     overlay. When that doesn't look like a sensible rectangle (green screen, static game menu), a box is
     sized from the face instead (head and shoulders).
  3. Crop that region to the top panel's shape, keeping the face in view.
"""

from __future__ import annotations

import logging
from pathlib import Path

import numpy as np

from . import quality

log = logging.getLogger("clipforge.stream")

DEFAULT_SPLIT = 0.30
SPLIT_RANGE = (0.2, 0.5)
OUT_W, OUT_H = 1080, 1920  # stream clips are always 9:16
_SAMPLES = 20
_DETECT_W = 960  # facecam faces are small: detect at a higher resolution than the talking-head modes
_MAP_W = 320  # resolution of the change map used to find the overlay edges
_STATIC = 9.0  # per-pixel std (grey levels) below which a pixel counts as "not changing"


def panel_aspect(split: float) -> float:
    """Width / height of the top (facecam) panel."""
    return OUT_W / (OUT_H * split)


def _num(v, lo: float, hi: float, default: float) -> float:
    try:
        x = float(v)
    except (TypeError, ValueError):
        return default
    return default if x != x else max(lo, min(hi, x))


def normalize(raw: dict | None, src_w: int = 0, src_h: int = 0) -> dict:
    """A complete, clamped layout. With the source size known, the cam box is forced to the panel shape."""
    raw = raw if isinstance(raw, dict) else {}
    split = round(_num(raw.get("split"), *SPLIT_RANGE, DEFAULT_SPLIT), 3)
    out = {
        "cam": None,
        "split": split,
        "game_x": round(_num(raw.get("game_x"), 0.0, 1.0, 0.5), 4),
        "game_fit": raw.get("game_fit") if raw.get("game_fit") in ("crop", "fit") else "crop",
        "auto": raw.get("auto") is not False,
    }
    cam = raw.get("cam")
    if isinstance(cam, (list, tuple)) and len(cam) == 4:
        try:
            x, y, w, h = (float(v) for v in cam)
        except (TypeError, ValueError):
            x = y = w = h = float("nan")
        if all(v == v for v in (x, y, w, h)) and w > 0.01 and h > 0.01:
            if src_w and src_h:
                x, y, w, h = fit_aspect((x, y, w, h), panel_aspect(split), src_w, src_h)
            w, h = min(1.0, w), min(1.0, h)
            x, y = max(0.0, min(1.0 - w, x)), max(0.0, min(1.0 - h, y))
            out["cam"] = [round(x, 4), round(y, 4), round(w, 4), round(h, 4)]
    return out


def fit_aspect(box: tuple[float, float, float, float], aspect: float, src_w: int, src_h: int) -> tuple[float, float, float, float]:
    """Reshape a box (fractions) to `aspect` (in pixels) around its centre, keeping its area, inside the frame."""
    x, y, w, h = box
    cx, cy = x + w / 2, y + h / 2
    area = (w * src_w) * (h * src_h)
    pw = (area * aspect) ** 0.5
    ph = pw / aspect
    if pw > src_w:
        pw, ph = src_w, src_w / aspect
    if ph > src_h:
        ph, pw = src_h, src_h * aspect
    w, h = pw / src_w, ph / src_h
    return max(0.0, min(1 - w, cx - w / 2)), max(0.0, min(1 - h, cy - h / 2)), w, h


# ------------------------------------------------------------------------------------------- detection

def pick_facecam(faces: list[list[tuple[float, float, float, float]]]) -> tuple[float, float, float, float] | None:
    """The facecam face (x, y, w, h in px) from per-sample detections: the face that stays put the longest.

    Returns None when no face is steady enough (no facecam, or only faces inside the game)."""
    n = len(faces)
    if not n:
        return None
    groups: list[dict] = []
    for k, fs in enumerate(faces):
        for (x, y, w, h) in sorted(fs, key=lambda f: -f[2] * f[3]):
            cx, cy = x + w / 2, y + h / 2
            best = None
            for g in groups:
                gw = float(np.median(g["w"]))
                if (abs(cx - float(np.median(g["cx"]))) < 0.8 * max(w, gw) and abs(cy - float(np.median(g["cy"]))) < 0.8 * max(h, gw)
                        and 0.6 < w / gw < 1.6 and k not in g["k"]):
                    best = g
                    break
            if best is None:
                best = {"cx": [], "cy": [], "w": [], "h": [], "k": set()}
                groups.append(best)
            best["cx"].append(cx)
            best["cy"].append(cy)
            best["w"].append(w)
            best["h"].append(h)
            best["k"].add(k)
    if not groups:
        return None

    def steadiness(g: dict) -> float:
        return float(np.std(g["cx"]) + np.std(g["cy"])) / max(1.0, float(np.median(g["w"])))

    best = max(groups, key=lambda g: (len(g["k"]), -steadiness(g)))
    if len(best["k"]) < max(3, 0.35 * n) or steadiness(best) > 1.2:
        return None
    w, h = float(np.median(best["w"])), float(np.median(best["h"]))
    return float(np.median(best["cx"])) - w / 2, float(np.median(best["cy"])) - h / 2, w, h


_REACH = {"left": 4.5, "right": 4.5, "up": 3.0, "down": 3.5}  # furthest a cam edge can plausibly be, in face sizes


def _edge(profile: np.ndarray) -> int | None:
    """Index where a still run (the room) gives way to sustained change (the game), or None."""
    if len(profile) < 4:
        return None
    base = float(np.median(profile[: max(2, min(6, len(profile) // 4))]))
    if base >= _STATIC:  # not starting in a still room (green screen, or the person fills the view)
        return None
    jump = max(base * 2.5, base + 8.0)
    for i in range(1, len(profile) - 2):
        if float(np.mean(profile[i:i + 3])) > jump:
            return i
    return None


def overlay_rect(std_map: np.ndarray, face: tuple[float, float, float, float]) -> tuple[int, int, int, int] | None:
    """The facecam overlay (x, y, w, h in map px) around `face` (map px), from a per-pixel change map.

    Gameplay changes all the time; the streamer's room behind them barely does. So walking out from the
    face through the room (beside the head, above it, and beside the body for the bottom), the overlay edge
    is where the change jumps up. Reaching the frame edge counts when it's close (cam in a corner). A side
    with no clear edge (a still sky or menu in the game, a green screen) falls back to a face-sized extent.
    Returns None when no side gave a clear edge."""
    mh, mw = std_map.shape[:2]
    fx, fy, fw, fh = face
    m = 0.5  # start a little away from the face: hair and shoulders move too
    rows = slice(int(max(0, fy)), int(min(mh, fy + fh)) or 1)  # beside the head
    cols = slice(int(max(0, fx)), int(min(mw, fx + fw)) or 1)  # above the head
    side_l = slice(int(max(0, fx - 1.3 * fw)), int(max(1, fx - 0.5 * fw)))  # beside the body, for the bottom edge
    side_r = slice(int(min(mw - 1, fx + 1.5 * fw)), int(min(mw, fx + 2.3 * fw)))
    found = 0

    def walk(direction: str) -> float:
        nonlocal found
        reach = _REACH[direction] * (fw if direction in ("left", "right") else fh)
        if direction == "left":
            a = int(fx - m * fw)
            prof = np.median(std_map[rows, :max(0, a)][:, ::-1], axis=0) if a > 0 else np.zeros(0)
            limit, origin, sign = a, a, -1
        elif direction == "right":
            a = int(fx + fw + m * fw)
            prof = np.median(std_map[rows, min(mw, a):], axis=0) if a < mw else np.zeros(0)
            limit, origin, sign = mw - a, a, 1
        elif direction == "up":
            a = int(fy - m * fh)
            prof = np.median(std_map[:max(0, a), cols][::-1], axis=1) if a > 0 else np.zeros(0)
            limit, origin, sign = a, a, -1
        else:
            a = int(fy + fh + m * fh)
            band = np.concatenate([std_map[min(mh, a):, side_l], std_map[min(mh, a):, side_r]], axis=1)
            prof = np.median(band, axis=1) if a < mh and band.size else np.zeros(0)
            limit, origin, sign = mh - a, a, 1
        i = _edge(prof) if len(prof) else None
        if i is not None and i <= reach:
            found += 1
            return origin + sign * i
        if limit <= reach and (not len(prof) or float(np.median(prof)) < _STATIC):  # still all the way to the frame edge
            found += 1
            return origin + sign * limit
        # no clear edge: a head-and-shoulders extent on this side
        return {"left": fx - 1.4 * fw, "right": fx + 2.4 * fw, "up": fy - 0.7 * fh, "down": fy + 2.3 * fh}[direction]

    x0, x1, y0, y1 = walk("left"), walk("right"), walk("up"), walk("down")
    x0, y0, x1, y1 = max(0.0, x0), max(0.0, y0), min(float(mw), x1), min(float(mh), y1)
    if found == 0 or x1 - x0 < 1.6 * fw or y1 - y0 < 1.4 * fh:
        return None
    return int(round(x0)), int(round(y0)), int(round(x1 - x0)), int(round(y1 - y0))


def cam_box(face: tuple[float, float, float, float], src_w: int, src_h: int, aspect: float,
            rect: tuple[float, float, float, float] | None = None) -> tuple[float, float, float, float]:
    """The top-panel crop (fractions) for a facecam face (px), cut from the overlay `rect` (px) when known."""
    fx, fy, fw, fh = face
    fcx, fcy = fx + fw / 2, fy + fh / 2
    if rect is not None:
        rx, ry, rw, rh = rect
        # stay just inside the overlay so its border (and the game around it) never shows as a sliver
        rx, ry, rw, rh = rx + 0.02 * rw, ry + 0.02 * rh, 0.96 * rw, 0.96 * rh
        if rw / rh > aspect:  # wider than the panel: full height, centred on the face
            h, w = rh, rh * aspect
            x, y = min(max(rx, fcx - w / 2), rx + rw - w), ry
        else:  # taller: full width, face a little above the middle
            w, h = rw, rw / aspect
            x, y = rx, min(max(ry, fcy - 0.45 * h), ry + rh - h)
    else:  # head and shoulders
        h = min(src_h, 2.6 * fh)
        w = h * aspect
        if w > src_w:
            w, h = src_w, src_w / aspect
        x, y = fcx - w / 2, fcy - 0.42 * h
    x, y = max(0.0, min(src_w - w, x)), max(0.0, min(src_h - h, y))
    return x / src_w, y / src_h, w / src_w, h / src_h


def best_game_x(cam: list[float] | None, src_w: int, src_h: int, split: float) -> float:
    """Gameplay crop centre (0..1) closest to the middle that keeps the facecam overlay out of the gameplay panel."""
    gw = min(1.0, src_h * OUT_W / (OUT_H * (1 - split)) / max(1, src_w))
    if cam is None or gw >= 0.999:
        return 0.5
    cx0, cx1 = cam[0], cam[0] + cam[2]

    def overlap(c: float) -> float:
        a, b = c - gw / 2, c + gw / 2
        return max(0.0, min(b, cx1) - max(a, cx0))

    lo, hi = gw / 2, 1 - gw / 2
    cands = [lo + (hi - lo) * i / 40 for i in range(41)]
    return round(min(cands, key=lambda c: (round(overlap(c), 3), abs(c - 0.5))), 4)


def _make_detector():
    from .reframe import _Detector

    return _Detector()


def detect(video: Path, start: float, end: float, src_w: int, src_h: int, split: float = DEFAULT_SPLIT) -> list[float] | None:
    """Facecam box [x, y, w, h] (fractions, panel-shaped) for the clip, or None if there's no facecam."""
    import cv2

    try:
        det = _make_detector()
    except Exception:  # noqa: BLE001
        log.exception("face detector failed to initialise; no facecam detection")
        return None
    if not det.available or not src_w or not src_h:
        return None
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        return None
    scale = _DETECT_W / src_w if src_w > _DETECT_W else 1.0
    mscale = _MAP_W / src_w
    faces: list[list[tuple[float, float, float, float]]] = []
    greys: list[np.ndarray] = []
    dur = max(0.5, end - start)
    try:
        for i in range(_SAMPLES):
            cap.set(cv2.CAP_PROP_POS_MSEC, (start + dur * (i + 0.5) / _SAMPLES) * 1000)
            ok, frame = cap.read()
            if not ok:
                continue
            small = cv2.resize(frame, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale != 1.0 else frame
            faces.append([(x / scale, y / scale, w / scale, h / scale) for (x, y, w, h) in det.faces(small)])
            g = cv2.cvtColor(cv2.resize(frame, (_MAP_W, max(2, round(src_h * mscale))), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
            greys.append(g.astype(np.float32))
    finally:
        cap.release()
    face = pick_facecam(faces)
    if face is None:
        log.info("stream %.1f-%.1f: no steady facecam face in %d samples", start, end, len(faces))
        return None
    rect = None
    if len(greys) >= 6:
        std = np.std(np.stack(greys), axis=0)
        r = overlay_rect(std, tuple(v * mscale for v in face))
        if r is not None:
            rect = tuple(v / mscale for v in r)
    box = cam_box(face, src_w, src_h, panel_aspect(split), rect)
    log.info("stream %.1f-%.1f: facecam at %s (%s)", start, end, [round(v, 3) for v in box], "overlay" if rect else "face-sized")
    return [round(v, 4) for v in box]


# ------------------------------------------------------------------------------------------- render

def filtergraph(layout: dict, src_w: int, src_h: int, out_w: int, out_h: int) -> str:
    """ffmpeg filters from [0:v] to a stacked [stk] (no trailing label handling: the caller appends)."""
    split = layout["split"]
    top_h = int(round(out_h * split / 2) * 2)
    bot_h = out_h - top_h
    x, y, w, h = layout["cam"]
    cw, ch = max(2, int(w * src_w) // 2 * 2), max(2, int(h * src_h) // 2 * 2)
    cx, cy = int(x * src_w), int(y * src_h)
    flags = quality.SCALE_FLAGS
    pre, sharp = quality.upscale_fix(max(out_w / cw, top_h / ch))  # facecams are small: often enlarged 2-3x
    cam = (f"[camsrc]crop={cw}:{ch}:{cx}:{cy},{pre}scale={out_w}:{top_h}:force_original_aspect_ratio=increase:flags={flags}{sharp},"
           f"crop={out_w}:{top_h},setsar=1[cam]")
    if layout["game_fit"] == "fit":
        pre, sharp = quality.upscale_fix(min(out_w / src_w, bot_h / src_h))
        game = (f"[gamesrc]split=2[gbg][gfg];"
                f"[gbg]scale={out_w // 4}:{bot_h // 4}:force_original_aspect_ratio=increase,crop={out_w // 4}:{bot_h // 4},"
                f"gblur=sigma=6,scale={out_w}:{bot_h},eq=brightness=-0.1[gb];"
                f"[gfg]{pre}scale={out_w}:{bot_h}:force_original_aspect_ratio=decrease:flags={flags}{sharp}[gf];"
                f"[gb][gf]overlay=(W-w)/2:(H-h)/2,setsar=1[game]")
    else:
        a = out_w / bot_h
        if src_w / src_h > a:
            gw, gh = int(src_h * a) // 2 * 2, src_h // 2 * 2
        else:
            gw, gh = src_w // 2 * 2, int(src_w / a) // 2 * 2
        gx = int(max(0, min(src_w - gw, layout["game_x"] * src_w - gw / 2)))
        gy = (src_h - gh) // 2
        pre, sharp = quality.upscale_fix(bot_h / gh)
        game = f"[gamesrc]crop={gw}:{gh}:{gx}:{gy},{pre}scale={out_w}:{bot_h}:flags={flags}{sharp},setsar=1[game]"
    return f"[0:v]split=2[camsrc][gamesrc];{cam};{game};[cam][game]vstack=inputs=2"
