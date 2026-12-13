"""Intelligent vertical reframing.

Two AI modes, both using OpenCV face detection (YuNet DNN if the model file is present, Haar
cascades otherwise):

* face ("Follow the speaker"): tracks the most prominent face and turns the noisy centres
  into a smooth camera path with a dead-zone (no jitter) and hard cuts when the subject
  changes.
* center ("Smart crop"): a steady, locked-off crop on whoever is speaking. It never pans.
  The position is chosen per shot, so it only moves on a scene cut where the move is hidden.
  When two people share a wide shot that is too wide for the crop, it cuts to the one whose
  mouth is moving.

The path is applied with an ffmpeg `sendcmd`-driven crop so encoding stays fully inside ffmpeg.
"""

import logging
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

log = logging.getLogger("clipforge.reframe")

ASSETS = Path(__file__).resolve().parent.parent / "assets"
YUNET_PATH = ASSETS / "face_detection_yunet_2023mar.onnx"


@dataclass
class CropPlan:
    mode: str  # face | center | blur | manual | stream
    crop_w: int = 0
    crop_h: int = 0
    keyframes: list[tuple[float, float]] = field(default_factory=list)  # (t, x_px of crop left)
    faces_found: int = 0
    samples: int = 0
    stream: dict | None = None  # stream mode: the normalised layout (pipeline/stream.py)
    src: tuple[int, int] = (0, 0)  # source size, needed by the stream layout


class _Detector:
    def __init__(self):
        import cv2

        self.cv2 = cv2
        self.yunet = None
        if YUNET_PATH.exists() and hasattr(cv2, "FaceDetectorYN"):
            try:
                self.yunet = cv2.FaceDetectorYN.create(str(YUNET_PATH), "", (320, 320), 0.7, 0.3, 50)
            except Exception:  # noqa: BLE001
                self.yunet = None
        self.front = self._cascade("haarcascade_frontalface_default.xml")
        self.profile = self._cascade("haarcascade_profileface.xml")

    def _cascade(self, name: str):
        """Bundled XML first (OpenCV 5 wheels no longer ship cascades), then cv2.data.

        OpenCV 5 also dropped CascadeClassifier from the main module; without it we rely on YuNet alone."""
        cv2 = self.cv2
        if not hasattr(cv2, "CascadeClassifier"):
            return None
        for d in (ASSETS, Path(getattr(getattr(cv2, "data", None), "haarcascades", "") or "/nonexistent")):
            p = d / name
            if p.exists():
                try:
                    c = cv2.CascadeClassifier(str(p))
                except Exception:  # noqa: BLE001
                    continue
                if not c.empty():
                    return c
        return None

    @property
    def available(self) -> bool:
        return self.yunet is not None or self.front is not None

    def faces(self, frame) -> list[tuple[float, float, float, float]]:
        cv2 = self.cv2
        h, w = frame.shape[:2]
        if self.yunet is not None:
            self.yunet.setInputSize((w, h))
            _, res = self.yunet.detect(frame)
            if res is not None:
                return [(float(r[0]), float(r[1]), float(r[2]), float(r[3])) for r in res]
            return []
        if self.front is None:
            return []
        gray = cv2.equalizeHist(cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY))
        min_sz = max(24, h // 14)
        found = list(self.front.detectMultiScale(gray, 1.15, 6, minSize=(min_sz, min_sz)))
        if not found and self.profile is not None:
            found = list(self.profile.detectMultiScale(gray, 1.15, 6, minSize=(min_sz, min_sz)))
            if not found:
                flipped = cv2.flip(gray, 1)
                found = [(w - x - fw, y, fw, fh) for (x, y, fw, fh) in self.profile.detectMultiScale(flipped, 1.15, 6, minSize=(min_sz, min_sz))]
        return [tuple(map(float, f)) for f in found]


def target_aspect(aspect: str) -> float:
    return {"9:16": 9 / 16, "1:1": 1.0, "4:5": 4 / 5, "16:9": 16 / 9}.get(aspect, 9 / 16)


def crop_box(src_w: int, src_h: int, aspect: str) -> tuple[int, int]:
    a = target_aspect(aspect)
    if src_w / src_h > a:
        cw, ch = int(round(src_h * a)), src_h
    else:
        cw, ch = src_w, int(round(src_w / a))
    return cw - cw % 2, ch - ch % 2


def _smooth_path(times: list[float], centers: list[float | None], frame_w: int) -> list[tuple[float, float]]:
    """Return (t, centre_px) keyframes; None centres are filled by hold/interpolation."""
    arr = np.array([np.nan if c is None else c for c in centers], dtype=float)
    if np.all(np.isnan(arr)):
        return []
    # fill gaps: interpolate inside, hold at edges
    idx = np.arange(len(arr))
    good = ~np.isnan(arr)
    arr = np.interp(idx, idx[good], arr[good])
    # median filter (k=5) to kill single-frame false positives
    k = 2
    med = np.array([np.median(arr[max(0, i - k): i + k + 1]) for i in range(len(arr))])

    dead = 0.07 * frame_w
    cut = 0.28 * frame_w
    out: list[tuple[float, float]] = []
    cur = float(med[0])
    pending: list[int] = []  # indices of consecutive samples far from the current framing
    following = False  # hysteresis: start moving past the dead-zone, keep moving until nearly centred
    for i, (t, target) in enumerate(zip(times, med)):
        delta = target - cur
        if abs(delta) > cut:
            pending.append(i)
            if len(pending) >= 3:  # sustained ~1s: the subject really moved → hard cut where it started
                t0 = times[pending[0]]
                while out and out[-1][0] >= t0:
                    out.pop()
                out.append((t0, cur))
                cur = float(med[i])
                out.append((t0 + 0.001, cur))
                out.extend((times[j], cur) for j in pending[1:])
                pending = []
                following = False
            else:
                out.append((t, cur))
            continue
        pending = []
        if abs(delta) > dead:
            following = True
        elif abs(delta) < dead * 0.25:
            following = False
        if following:
            cur += delta * 0.5  # ease toward subject
        out.append((t, cur))
    return out


def plan_crop(video: Path, start: float, end: float, src_w: int, src_h: int, aspect: str,
              mode: str = "face", manual_center: float | None = None, sample_fps: float = 3.0) -> CropPlan:
    cw, ch = crop_box(src_w, src_h, aspect)
    if cw >= src_w and ch >= src_h:
        return CropPlan(mode="center", crop_w=cw, crop_h=ch, keyframes=[(0.0, 0.0)])
    max_x = src_w - cw
    if mode == "blur":
        return CropPlan(mode="blur", crop_w=cw, crop_h=ch)
    if mode == "manual" or manual_center is not None:
        c = (manual_center if manual_center is not None else 0.5) * src_w
        x = float(np.clip(c - cw / 2, 0, max_x))
        return CropPlan(mode="manual", crop_w=cw, crop_h=ch, keyframes=[(0.0, x)])
    if mode == "center":
        return _plan_smart(video, start, end, src_w, cw, ch)

    import cv2

    try:
        det = _Detector()
    except Exception:  # noqa: BLE001
        log.exception("face detector failed to initialise")
        det = None
    if det is None or not det.available:
        log.warning("no face detector available; using blurred fill")
        return CropPlan(mode="blur", crop_w=cw, crop_h=ch)
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        return CropPlan(mode="center", crop_w=cw, crop_h=ch, keyframes=[(0.0, max_x / 2)])
    times, centers = [], []
    scale = 640 / max(src_w, 1) if src_w > 640 else 1.0
    t = start
    step = 1.0 / sample_fps
    prev_c = None
    found = 0
    while t < end:
        cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
        ok, frame = cap.read()
        if not ok:
            break
        if scale != 1.0:
            frame = cv2.resize(frame, None, fx=scale, fy=scale)
        faces = det.faces(frame)
        c = None
        if faces:
            found += 1
            # prominence = area, with a stickiness bonus for the face nearest the current track
            def score(f):
                fx, fy, fw, fh = f
                cx = (fx + fw / 2) / scale
                stick = 1.0 if prev_c is None else 1.0 + 0.6 * (1 - min(1.0, abs(cx - prev_c) / (0.3 * src_w)))
                return fw * fh * stick
            fx, fy, fw, fh = max(faces, key=score)
            c = (fx + fw / 2) / scale
            prev_c = c
        times.append(t - start)
        centers.append(c)
        t += step
    cap.release()

    path = _smooth_path(times, centers, src_w)
    if not path:
        log.info("no faces found in %.1f-%.1f, using blurred fill", start, end)
        return CropPlan(mode="blur", crop_w=cw, crop_h=ch, faces_found=0, samples=len(times))
    kfs = [(tt, float(np.clip(cx - cw / 2, 0, max_x))) for tt, cx in path]
    # drop keyframes in the middle of a hold; keep the corners so cuts stay instant and holds stay put
    thinned = [kfs[0]]
    for i in range(1, len(kfs) - 1):
        moved_in = abs(kfs[i][1] - kfs[i - 1][1]) > 1.5
        moves_out = abs(kfs[i + 1][1] - kfs[i][1]) > 1.5
        if moved_in or moves_out:
            thinned.append(kfs[i])
    if len(kfs) > 1:
        thinned.append(kfs[-1])
    return CropPlan(mode="face", crop_w=cw, crop_h=ch, keyframes=thinned, faces_found=found, samples=len(times))


# ------------------------------------------------------------------------------------------- smart crop

SMART_FPS = 4.0  # face samples per second; frames are read sequentially, so this is cheap
_TALK_MIN = 1.2  # mouth-motion (grey levels) needed to call someone "speaking" in a sample
_TALK_RATIO = 1.5  # ...and it must beat the next face by this much
_SWITCH_MIN_S = 1.0  # a different speaker must talk this long before we cut to them
_STILL_MAX = 6.0  # whole-frame change (grey levels) above which mouth motion is ignored
_TALK_MIN_FACE = 22  # px at 640 wide: smaller mouths are too few pixels to read
_SIDEKICK = 0.35  # people with less than this share of the main person's presence are background
_SOFT_CUT = 0.5  # histogram (Bhattacharyya) change that marks a dissolve/fade ffmpeg's cut detector misses
_SOFT_GAP_S = 0.6  # ...but only trusted inside a stretch this long with no faces, so a move is never seen


@dataclass
class _Face:
    cx: float  # centre x, source px
    w: float  # width, source px
    talk: float = 0.0  # mouth motion minus upper-face motion (0 = not speaking / unknown)


def _mouth_motion(a, b, box: tuple[float, float, float, float]) -> float:
    """How much the mouth changed between two grey frames ~0.1 s apart, minus the change in the
    upper face, so head turns and camera moves don't count as talking."""
    x, y, w, h = box
    hh, ww = a.shape[:2]

    def diff(y0: float, y1: float, x0: float, x1: float) -> float:
        r = (slice(max(0, int(y + y0 * h)), min(hh, int(y + y1 * h))), slice(max(0, int(x + x0 * w)), min(ww, int(x + x1 * w))))
        pa, pb = a[r], b[r]
        if pa.size < 4 or pa.shape != pb.shape:
            return 0.0
        return float(np.mean(np.abs(pa.astype(np.int16) - pb.astype(np.int16))))

    return max(0.0, diff(0.62, 0.95, 0.25, 0.75) - diff(0.15, 0.45, 0.2, 0.8))


def _sample_faces(video: Path, start: float, end: float, src_w: int, det: "_Detector") -> tuple[list[float], list[list[_Face]], list[float]]:
    """Faces at ~SMART_FPS, as (times from clip start, faces per sample, picture change vs the previous
    sample). Reads frames in order (one seek), which is several times faster than seeking per sample
    on long-GOP video."""
    cv2 = det.cv2
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        return [], [], []
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    fps = fps if 1 < fps < 241 else 30.0
    gap = max(1, round(fps * 0.1))  # second frame for mouth motion
    scale = 640 / src_w if src_w > 640 else 1.0
    step = 1.0 / SMART_FPS
    times: list[float] = []
    faces: list[list[_Face]] = []
    changes: list[float] = []
    prev_hist = None

    def prep(frame):
        return cv2.resize(frame, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale != 1.0 else frame

    try:
        cap.set(cv2.CAP_PROP_POS_MSEC, start * 1000)
        nxt = 0.0
        while True:
            if not cap.grab():
                break
            t = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000 - start
            if t >= end - start:
                break
            if t + 0.5 / fps < nxt:
                continue
            ok, frame = cap.retrieve()
            if not ok:
                break
            nxt = t + step
            small = prep(frame)
            boxes = det.faces(small)
            talk = [0.0] * len(boxes)
            if len(boxes) >= 2:  # talking only matters when there's someone to choose between
                ok_b = all(cap.grab() for _ in range(gap))
                ok_b, frame_b = cap.retrieve() if ok_b else (False, None)
                if ok_b:
                    ga = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
                    gb = cv2.cvtColor(prep(frame_b), cv2.COLOR_BGR2GRAY)
                    # during a dissolve, flash or whip pan everything changes, so mouth motion means nothing
                    if float(np.mean(cv2.absdiff(ga, gb))) < _STILL_MAX:
                        talk = [_mouth_motion(ga, gb, bx) if bx[2] >= _TALK_MIN_FACE else 0.0 for bx in boxes]
            hsv = cv2.cvtColor(cv2.resize(small, (160, 90), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2HSV)
            hist = cv2.calcHist([hsv], [0, 1, 2], None, [12, 6, 6], [0, 180, 0, 256, 0, 256])
            cv2.normalize(hist, hist, 1, 0, cv2.NORM_L1)
            changes.append(0.0 if prev_hist is None else float(cv2.compareHist(prev_hist, hist, cv2.HISTCMP_BHATTACHARYYA)))
            prev_hist = hist
            times.append(t)
            faces.append([_Face(cx=(x + w / 2) / scale, w=w / scale, talk=tk) for (x, _y, w, _h), tk in zip(boxes, talk)])
    finally:
        cap.release()
    return times, faces, changes


def _shot_plan(samples: list[tuple[float, list[_Face]]], shot_start: float, src_w: int, crop_w: int) -> list[tuple[float, float | None]]:
    """Steady framing for one shot: [(t, centre_px)], centre None when the shot has no faces."""
    # 1. link faces across samples into people (tracks) by horizontal position
    tracks: list[dict] = []
    near = 0.12 * src_w
    for t, fs in samples:
        used: set[int] = set()
        for f in sorted(fs, key=lambda f: -f.w):
            best = min((k for k in range(len(tracks)) if k not in used), default=None,
                       key=lambda k: abs(np.median(tracks[k]["cx"]) - f.cx))
            if best is None or abs(np.median(tracks[best]["cx"]) - f.cx) > near:
                tracks.append({"cx": [], "w": [], "talk": {}})
                best = len(tracks) - 1
            used.add(best)
            tr = tracks[best]
            tr["cx"].append(f.cx)
            tr["w"].append(f.w)
            tr["talk"][t] = f.talk
    if not tracks:
        return [(shot_start, None)]
    # 2. the main person is the one on screen longest and biggest; extras in the background and
    #    one-off false detections are dropped
    for tr in tracks:
        tr["c"], tr["mw"] = float(np.median(tr["cx"])), float(np.median(tr["w"]))
        tr["presence"] = float(sum(tr["w"]))  # screen time × size
    tracks.sort(key=lambda tr: -tr["presence"])
    people = [tr for tr in tracks if tr["presence"] >= _SIDEKICK * tracks[0]["presence"]]
    if len(people) == 1:
        return [(shot_start, people[0]["c"])]
    # 3. everyone fits in the crop with some breathing room → frame the group, no cutting needed
    lo = min(tr["c"] - 0.8 * tr["mw"] for tr in people)
    hi = max(tr["c"] + 0.8 * tr["mw"] for tr in people)
    if hi - lo <= 0.92 * crop_w:
        return [(shot_start, (lo + hi) / 2)]
    # 4. too wide: lock onto whoever is speaking, cutting (never panning) when the speaker changes.
    #    Without a clear, sustained speaker we stay on the main person.
    runs: list[list] = []  # [person, first_t, last_t]
    for t, _fs in samples:
        here = sorted(((tr["talk"][t], k) for k, tr in enumerate(people) if t in tr["talk"]), reverse=True)
        if len(here) < 2 or here[0][0] < _TALK_MIN or here[0][0] < _TALK_RATIO * here[1][0]:
            continue
        k = here[0][1]
        if runs and runs[-1][0] == k:
            runs[-1][2] = t
        else:
            runs.append([k, t, t])
    held = [r for r in runs if r[2] - r[1] >= _SWITCH_MIN_S - 0.5 / SMART_FPS]
    if not held:
        # nobody talked long enough to justify a cut, so start on whoever was seen talking most
        votes: dict[int, int] = {}
        for k, t0, t1 in runs:
            votes[k] = votes.get(k, 0) + 1 + round((t1 - t0) * SMART_FPS)
        best = max(votes, key=lambda k: votes[k], default=0)
        return [(shot_start, people[best if votes.get(best, 0) >= 2 else 0]["c"])]
    out: list[tuple[float, float | None]] = [(shot_start, people[held[0][0]]["c"])]
    for k, t0, _t1 in held[1:]:
        c = people[k]["c"]
        if c != out[-1][1]:
            out.append((max(out[-1][0] + 0.05, t0 - 0.15), c))  # cut just before they start talking
    return out


def _soft_cuts(times: list[float], faces: list[list[_Face]], changes: list[float], cuts: list[float]) -> list[float]:
    """Shot changes ffmpeg misses (dissolves, fades through titles): a big picture change inside a
    stretch with no faces on screen. Moving the crop there can't be seen."""
    out: list[float] = []
    seen = [i for i, fs in enumerate(faces) if fs]
    for a, b in zip(seen, seen[1:]):
        if times[b] - times[a] < _SOFT_GAP_S or any(times[a] < c <= times[b] for c in cuts):
            continue
        i = max(range(a + 1, b + 1), key=lambda j: changes[j])
        if changes[i] >= _SOFT_CUT:
            out.append(round((times[i - 1] + times[i]) / 2, 3))
    return out


def _smart_path(times: list[float], faces: list[list[_Face]], cuts: list[float], dur: float,
                src_w: int, crop_w: int, changes: list[float] | None = None) -> list[tuple[float, float]]:
    """[(t, centre_px)] step path for the whole clip: one steady position per shot (moves happen on scene
    cuts, where they are invisible) plus speaker cuts inside wide multi-person shots."""
    if changes:
        cuts = sorted([*cuts, *_soft_cuts(times, faces, changes, cuts)])
    bounds = [0.0, *[c for c in cuts if 0 < c < dur], dur]
    raw: list[tuple[float, float | None]] = []
    for s0, s1 in zip(bounds, bounds[1:]):
        pad = 0.06  # don't let a sample from the neighbouring shot leak in
        samples = [(t, fs) for t, fs in zip(times, faces) if s0 + pad <= t < s1 - pad]
        raw.extend(_shot_plan(samples, s0, src_w, crop_w) if samples else [(s0, None)])
    # shots with no faces hold the neighbouring framing instead of jumping around
    known = [c for _, c in raw if c is not None]
    if not known:
        return [(0.0, src_w / 2)]
    out: list[tuple[float, float]] = []
    prev = known[0]
    for t, c in raw:
        c = prev if c is None else c
        if not out or abs(c - out[-1][1]) > 0.02 * src_w:  # ignore tiny shifts: steadiness beats precision
            out.append((t, c))
        prev = out[-1][1]
    out[0] = (0.0, out[0][1])
    return out


def _step_keyframes(path: list[tuple[float, float]], crop_w: int, max_x: int) -> list[tuple[float, float]]:
    """Centre path → crop-left keyframes that hold, then jump (never glide) at each change."""
    kfs = [(0.0, float(np.clip(path[0][1] - crop_w / 2, 0, max_x)))]
    for t, c in path[1:]:
        x = float(np.clip(c - crop_w / 2, 0, max_x))
        if abs(x - kfs[-1][1]) < 1:
            continue
        # the jump lands just before the first frame of the new shot: hold, then step within 2 ms
        t0 = max(kfs[-1][0] + 0.002, t - 0.004)
        kfs += [(t0, kfs[-1][1]), (t0 + 0.002, x)]
    return kfs


def _plan_smart(video: Path, start: float, end: float, src_w: int, crop_w: int, crop_h: int) -> CropPlan:
    max_x = src_w - crop_w
    centred = CropPlan(mode="center", crop_w=crop_w, crop_h=crop_h, keyframes=[(0.0, max_x / 2)])
    if max_x <= 0:
        return centred
    try:
        det = _Detector()
    except Exception:  # noqa: BLE001
        log.exception("face detector failed to initialise; smart crop falls back to the centre")
        return centred
    if not det.available:
        log.warning("no face detector available; smart crop falls back to the centre")
        return centred
    from . import media

    dur = end - start
    with ThreadPoolExecutor(1) as pool:  # ffmpeg finds scene cuts while OpenCV looks for faces
        cuts_f = pool.submit(media.scene_cuts, video, start, dur)
        times, faces, changes = _sample_faces(video, start, end, src_w, det)
        try:
            cuts = cuts_f.result()
        except Exception:  # noqa: BLE001
            log.warning("scene detection failed; treating the clip as one shot", exc_info=True)
            cuts = []
    path = _smart_path(times, faces, cuts, dur, src_w, crop_w, changes)
    kfs = _step_keyframes(path, crop_w, max_x)
    found = sum(1 for fs in faces if fs)
    log.info("smart crop %.1f-%.1f: %d shots, faces in %d/%d samples, %d positions",
             start, end, len(cuts) + 1, found, len(times), len(path))
    return CropPlan(mode="center", crop_w=crop_w, crop_h=crop_h, keyframes=kfs, faces_found=found, samples=len(times))


def sendcmd_script(plan: CropPlan) -> str:
    """ffmpeg sendcmd file: each interval linearly interpolates crop x to the next keyframe."""
    k = plan.keyframes
    if not k:
        return ""
    lines = []
    for i, (t, x) in enumerate(k):
        if i + 1 < len(k):
            t1, x1 = k[i + 1]
            dt = max(1e-3, t1 - t)
            if abs(x1 - x) < 1 or dt < 0.01:
                expr = f"{x:.1f}"
            else:
                expr = f"{x:.1f}+({x1 - x:.1f})*(t-{t:.3f})/{dt:.3f}"
        else:
            expr = f"{x:.1f}"
        lines.append(f"{t:.3f} crop@rf x '{expr}';")
    return "\n".join(lines) + "\n"
