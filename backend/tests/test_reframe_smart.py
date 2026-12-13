"""Smart crop ("center" framing): a steady crop on the speaker that only moves on a cut."""
import subprocess

import pytest

from app.pipeline import reframe
from app.pipeline.reframe import _Face

W, CROP = 1920, 608  # 16:9 1080p source → 9:16 crop
FPS = reframe.SMART_FPS


def grid(dur: float) -> list[float]:
    return [i / FPS for i in range(int(dur * FPS))]


def frac(path, t):
    """Centre (fraction of width) the path shows at time t."""
    c = path[0][1]
    for pt, pc in path:
        if pt <= t:
            c = pc
    return c / W


def test_detector_initialises_without_haar():
    # OpenCV 5 removed CascadeClassifier; this used to crash the detector, so every AI framing
    # silently fell back (face → blur, smart → dead centre)
    det = reframe._Detector()
    assert det.available


def test_off_centre_speaker_is_framed_not_the_middle():
    ts = grid(6)
    faces = [[_Face(cx=0.2 * W, w=150)] for _ in ts]
    path = reframe._smart_path(ts, faces, [], 6, W, CROP)
    assert path == [(0.0, pytest.approx(0.2 * W))]


def test_position_is_steady_within_a_shot_and_moves_on_the_cut():
    ts = grid(8)
    # subject drifts a little inside shot 1, then a cut at 4.0s to someone on the right
    faces = [[_Face(cx=(0.30 + 0.01 * (i % 3)) * W, w=150)] if t < 4 else [_Face(cx=0.75 * W, w=150)] for i, t in enumerate(ts)]
    path = reframe._smart_path(ts, faces, [4.0], 8, W, CROP)
    assert len(path) == 2
    assert abs(frac(path, 2) - 0.31) < 0.02 and path[1][0] == 4.0 and abs(frac(path, 6) - 0.75) < 0.01
    kfs = reframe._step_keyframes(path, CROP, W - CROP)
    # a hard step that lands before the first frame of the new shot, never a glide
    assert kfs[-2][1] == kfs[0][1] and 3.99 < kfs[-2][0] < kfs[-1][0] < 4.0


def test_background_extras_do_not_steal_the_frame():
    ts = grid(6)
    faces = [[_Face(cx=0.45 * W, w=240), _Face(cx=0.85 * W, w=40, talk=9.0)] for _ in ts]
    assert abs(frac(reframe._smart_path(ts, faces, [], 6, W, CROP), 3) - 0.45) < 0.01


def test_two_people_close_together_are_framed_as_a_group():
    ts = grid(5)
    faces = [[_Face(cx=0.42 * W, w=90), _Face(cx=0.58 * W, w=90)] for _ in ts]
    assert abs(frac(reframe._smart_path(ts, faces, [], 5, W, CROP), 2) - 0.5) < 0.01


def test_wide_two_shot_locks_onto_whoever_is_talking_and_cuts_between_them():
    ts = grid(12)
    faces = []
    for t in ts:
        left_talks = t < 6
        faces.append([_Face(cx=0.25 * W, w=150, talk=6.0 if left_talks else 0.3),
                      _Face(cx=0.75 * W, w=150, talk=0.3 if left_talks else 6.0)])
    path = reframe._smart_path(ts, faces, [], 12, W, CROP)
    assert abs(frac(path, 3) - 0.25) < 0.01 and abs(frac(path, 9) - 0.75) < 0.01
    assert len(path) == 2 and 5.5 < path[1][0] <= 6.0


def test_brief_mouth_noise_does_not_cause_a_cut():
    ts = grid(8)
    faces = [[_Face(cx=0.25 * W, w=160, talk=5.0), _Face(cx=0.75 * W, w=150, talk=6.0 if abs(t - 4) < 0.3 else 0.0)] for t in ts]
    path = reframe._smart_path(ts, faces, [], 8, W, CROP)
    assert len(path) == 1 and abs(frac(path, 4) - 0.25) < 0.01


def test_faceless_shot_holds_the_previous_framing():
    ts = grid(9)
    faces = [[_Face(cx=0.3 * W, w=150)] if t < 3 or t >= 6 else [] for t in ts]
    path = reframe._smart_path(ts, faces, [3.0, 6.0], 9, W, CROP)
    assert len(path) == 1 and abs(frac(path, 4.5) - 0.3) < 0.01


def test_dissolve_missed_by_ffmpeg_still_allows_a_move_while_no_face_is_on_screen():
    ts = grid(9)
    faces = [[_Face(cx=0.3 * W, w=150)] if t < 3 else [] if t < 5 else [_Face(cx=0.7 * W, w=150)] for t in ts]
    changes = [0.9 if abs(t - 4.0) < 0.01 else 0.05 for t in ts]
    path = reframe._smart_path(ts, faces, [], 9, W, CROP, changes)
    assert len(path) == 2 and 3.0 < path[1][0] < 5.0
    # without a big picture change it's one shot that only *looks* different: no move
    assert len(reframe._smart_path(ts, faces, [], 9, W, CROP, [0.05] * len(ts))) == 1


def test_no_faces_anywhere_falls_back_to_the_centre():
    ts = grid(4)
    assert reframe._smart_path(ts, [[] for _ in ts], [], 4, W, CROP) == [(0.0, W / 2)]


def test_plan_crop_center_on_real_video_without_faces(tmp_path):
    from app.pipeline.media import ffmpeg_bin, scene_cuts

    src = tmp_path / "bars.mp4"
    # 2s of colour bars, then a hard cut to 2s of a test pattern
    subprocess.run([ffmpeg_bin(), "-y", "-loglevel", "error", "-f", "lavfi", "-i", "smptebars=s=640x360:r=25:d=2",
                    "-f", "lavfi", "-i", "testsrc2=s=640x360:r=25:d=2", "-filter_complex", "[0:v][1:v]concat=n=2:v=1[v]",
                    "-map", "[v]", "-pix_fmt", "yuv420p", str(src)], check=True)
    cuts = scene_cuts(src, 0, 4)
    assert len(cuts) == 1 and abs(cuts[0] - 2.0) < 0.05
    plan = reframe.plan_crop(src, 0, 4, 640, 360, "9:16", mode="center")
    assert plan.mode == "center" and plan.samples > 0
    assert plan.keyframes == [(0.0, pytest.approx((640 - plan.crop_w) / 2))]
