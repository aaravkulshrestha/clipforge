"""Stream layout: facecam (top 30%) over gameplay (bottom 70%), plus stream-tuned clip picking."""
import random
import subprocess

import numpy as np
import pytest

from app.pipeline import captions, highlights, media, render, stream
from app.pipeline.reframe import CropPlan
from app.pipeline.signals import Signals

W, H = 640, 360
# where the synthetic facecam overlay sits (bottom-right corner, like most streams)
CAM = (440, 210, 180, 130)  # x, y, w, h px


def test_normalize_clamps_and_forces_panel_shape():
    lay = stream.normalize({"cam": [0.9, 0.9, 0.3, 0.1], "split": 0.9, "game_x": 3, "game_fit": "zoom", "auto": False}, 1920, 1080)
    assert lay["split"] == 0.5 and lay["game_x"] == 1.0 and lay["game_fit"] == "crop" and lay["auto"] is False
    x, y, w, h = lay["cam"]
    assert x + w <= 1.0001 and y + h <= 1.0001
    assert (w * 1920) / (h * 1080) == pytest.approx(stream.panel_aspect(0.5), rel=0.02)
    assert stream.normalize(None) == {"cam": None, "split": 0.3, "game_x": 0.5, "game_fit": "crop", "auto": True}
    assert stream.normalize({"cam": ["a", 1, 2, 3]})["cam"] is None


def test_facecam_face_is_the_steady_one_not_game_characters():
    rng = random.Random(4)
    faces = []
    for k in range(20):
        fs = [(1560 + rng.uniform(-8, 8), 830 + rng.uniform(-6, 6), 90, 100)]  # the streamer, every frame
        if k % 3 == 0:  # GTA characters: big, all over the place, now and then
            fs.append((rng.uniform(200, 1200), rng.uniform(100, 600), 220, 250))
        faces.append(fs)
    x, y, w, h = stream.pick_facecam(faces)
    assert abs(x - 1560) < 12 and abs(y - 830) < 12 and w == pytest.approx(90)


def test_no_facecam_when_faces_only_come_and_go():
    rng = random.Random(1)
    faces = [[(rng.uniform(0, 1600), rng.uniform(0, 800), 150, 170)] if k % 4 == 0 else [] for k in range(20)]
    assert stream.pick_facecam(faces) is None
    assert stream.pick_facecam([]) is None


def test_overlay_found_from_the_change_map():
    rng = np.random.default_rng(0)
    std = rng.uniform(25, 60, (180, 320)).astype(np.float32)  # gameplay: always changing
    std[100:170, 220:310] = rng.uniform(1, 4, (70, 90))  # the streamer's room: still
    std[115:150, 250:275] = 30  # ...except the person
    r = stream.overlay_rect(std, (252, 115, 20, 24))
    assert r is not None
    x, y, w, h = r
    assert abs(x - 220) <= 3 and abs(y - 100) <= 3 and abs(w - 90) <= 4 and abs(h - 70) <= 4


def test_overlay_does_not_bleed_into_a_still_game_scene():
    rng = np.random.default_rng(1)
    std = rng.uniform(25, 60, (180, 320)).astype(np.float32)
    std[0:100, :] = rng.uniform(1, 4, (100, 320))  # a still sky across the whole top of the game
    std[100:170, 220:310] = rng.uniform(1, 4, (70, 90))  # the room
    std[115:150, 250:275] = 30
    x, y, w, h = stream.overlay_rect(std, (252, 115, 20, 24))
    assert abs(x - 220) <= 3 and abs(x + w - 310) <= 3 and abs(y + h - 170) <= 3  # the edges that are visible
    assert y >= 115 - 3.1 * 24  # the top stops at a face-sized reach instead of running up the sky
    # nothing changes anywhere (a paused menu): never more than a face-sized reach on any side
    r = stream.overlay_rect(np.full((180, 320), 2.0, np.float32), (150, 100, 20, 24))
    if r is not None:
        x, y, w, h = r
        assert x >= 150 - 4.6 * 20 and x + w <= 170 + 4.6 * 20 and y >= 100 - 3.1 * 24


def test_cam_box_fits_inside_overlay_and_keeps_the_face():
    a = stream.panel_aspect(0.3)
    face = (1600, 800, 80, 90)
    rect = (1480, 720, 400, 300)
    x, y, w, h = stream.cam_box(face, 1920, 1080, a, rect)
    px, py, pw, ph = x * 1920, y * 1080, w * 1920, h * 1080
    assert pw / ph == pytest.approx(a, rel=0.01)
    assert px >= 1480 - 0.5 and py >= 720 - 0.5 and px + pw <= 1880.5 and py + ph <= 1020.5
    assert px <= 1600 and px + pw >= 1680 and py <= 800 and py + ph >= 890  # face inside
    # without an overlay: head-and-shoulders box around the face, inside the frame
    x, y, w, h = stream.cam_box((1800, 950, 80, 90), 1920, 1080, a)
    assert 0 <= x and x + w <= 1.0001 and 0 <= y and y + h <= 1.0001


def test_gameplay_crop_moves_off_the_facecam():
    # a big cam on the centre-right would show up in a centred gameplay crop: slide the crop left
    gx = stream.best_game_x([0.55, 0.6, 0.3, 0.3], 1920, 1080, 0.3)
    assert gx < 0.5
    gw = 1080 * 1080 / (1920 * 0.7) / 1920
    assert gx + gw / 2 <= 0.55 + 1e-3
    assert stream.best_game_x([0.8, 0.75, 0.18, 0.2], 1920, 1080, 0.3) == 0.5  # corner cam: centre is already clear
    assert stream.best_game_x(None, 1920, 1080, 0.3) == 0.5


@pytest.fixture(scope="module")
def stream_video(tmp_path_factory):
    """Moving 'gameplay' with a still 'webcam' overlay in the bottom-right corner and a moving 'person' in it."""
    out = tmp_path_factory.mktemp("stream") / "vod.mp4"
    x, y, w, h = CAM
    graph = (
        f"[0:v][1:v]overlay={x}:{y}[a];"
        f"[a][2:v]overlay=x='{x + 70}+8*sin(t*5)':y='{y + 35}+4*sin(t*7)',format=yuv420p[v]"
    )
    subprocess.run([
        "ffmpeg", "-y", "-loglevel", "error",
        # gameplay: the test pattern scrolling diagonally, like a camera that keeps moving
        "-f", "lavfi", "-i", f"testsrc2=s={W}x{H}:r=25:d=6,scroll=h=0.013:v=0.009",
        "-f", "lavfi", "-i", f"color=c=0x2a6e4f:s={w}x{h}:r=25:d=6",
        "-f", "lavfi", "-i", "color=c=0xe0b090:s=36x60:r=25:d=6",
        "-f", "lavfi", "-i", "sine=f=330:d=6",
        "-filter_complex", graph, "-map", "[v]", "-map", "3:a", "-c:v", "libx264", "-g", "25", "-c:a", "aac", "-shortest", str(out),
    ], check=True)
    return out


class _FakeDetector:
    """Stands in for YuNet (which can't see a face in a flat colour block): reports the 'person' in the overlay."""
    available = True

    def faces(self, frame):
        s = frame.shape[1] / W
        return [((CAM[0] + 70) * s, (CAM[1] + 35) * s, 36 * s, 40 * s)]


def test_detect_finds_the_overlay_in_a_real_video(stream_video, monkeypatch):
    monkeypatch.setattr(stream, "_make_detector", _FakeDetector)
    box = stream.detect(stream_video, 0.5, 5.5, W, H)
    assert box is not None
    x, y, w, h = (box[0] * W, box[1] * H, box[2] * W, box[3] * H)
    cx, cy, cw, ch = CAM
    # inside the overlay (a couple of px of slack for scaling) and covering most of its width
    assert x >= cx - 4 and y >= cy - 4 and x + w <= cx + cw + 4 and y + h <= cy + ch + 4
    assert w >= 0.85 * cw


def test_stream_render_stacks_facecam_over_gameplay(stream_video, tmp_path):
    # the facecam box as detection would produce it: panel-shaped, cut from inside the overlay
    box = stream.cam_box((CAM[0] + 70, CAM[1] + 35, 36, 40), W, H, stream.panel_aspect(0.3), CAM)
    lay = stream.normalize({"cam": list(box)}, W, H)
    out_w, out_h = render.output_size("9:16", 1920)
    assert (out_w, out_h) == (1080, 1920)  # always full 1080p, even from a small source
    out = tmp_path / "clip.mp4"
    plan = CropPlan(mode="stream", stream=lay, src=(W, H))
    render.render(stream_video, 1.0, 4.0, plan, out_w, out_h, None, out, None, work=tmp_path)
    info = media.probe(out)
    assert (info["width"], info["height"]) == (out_w, out_h) and info["has_audio"]
    frame = tmp_path / "f.png"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-ss", "1", "-i", str(out), "-frames:v", "1", str(frame)], check=True)
    import cv2

    img = cv2.imread(str(frame))
    top_h = int(round(out_h * 0.3 / 2) * 2)
    # top panel = the green webcam room; the seam row below it is gameplay (testsrc2), which is not that green
    room = img[top_h // 6: top_h // 3, : out_w // 5].reshape(-1, 3).mean(axis=0)  # BGR
    assert abs(room[0] - 0x4f) < 25 and abs(room[1] - 0x6e) < 25 and abs(room[2] - 0x2a) < 25
    game = img[top_h + 20: top_h + 60].reshape(-1, 3).mean(axis=0)
    assert np.abs(game - room).max() > 25


def test_stream_render_fit_mode(stream_video, tmp_path):
    lay = stream.normalize({"cam": [CAM[0] / W, CAM[1] / H, CAM[2] / W, CAM[3] / H], "game_fit": "fit", "split": 0.35}, W, H)
    out = tmp_path / "fit.mp4"
    render.render(stream_video, 0.0, 2.0, CropPlan(mode="stream", stream=lay, src=(W, H)), 404, 720, None, out, None, work=tmp_path,
                  effects={"look": "vivid", "speed": 1.5})
    info = media.probe(out)
    assert (info["width"], info["height"]) == (404, 720)
    assert info["duration"] == pytest.approx(2.0 / 1.5, abs=0.15)


# ------------------------------------------------------------------ captions

WORDS = [{"w": "no", "s": 0.0, "e": 0.3}, {"w": "way", "s": 0.3, "e": 0.6}, {"w": "bro", "s": 0.6, "e": 1.0}]


def test_trendy_presets_exist_and_use_bundled_fonts():
    for name in ("vice", "karaoke", "comic", "gamer", "neon", "marker", "lowkey"):
        assert name in captions.PRESETS
        font = captions.PRESETS[name]["font"]
        assert font in captions.FONTS
    fonts = {p.name for p in render.FONTS_DIR.iterdir()}
    assert {"Anton-Regular.ttf", "Bangers-Regular.ttf", "PermanentMarker-Regular.ttf"} <= fonts
    assert "Style: Cap,Anton," in captions.build_ass(WORDS, {"preset": "vice"}, 1080, 1920)


def test_glow_draws_a_halo_layer_under_the_text():
    ass = captions.build_ass(WORDS, {"preset": "neon"}, 1080, 1920)
    halo = [ln for ln in ass.splitlines() if ln.startswith("Dialogue: 0,")]
    text = [ln for ln in ass.splitlines() if ln.startswith("Dialogue: 1,")]
    assert len(halo) == len(text) == 3
    assert all("\\1a&HFF&" in ln and "\\blur" in ln and "\\r" not in ln for ln in halo)
    assert not any(ln.startswith("Dialogue: 0,") for ln in captions.build_ass(WORDS, {"preset": "bold"}, 1080, 1920).splitlines())


def test_karaoke_keeps_spoken_words_lit_and_vice_outlines_the_active_word():
    ass = captions.build_ass(WORDS, {"preset": "karaoke"}, 1080, 1920)
    last = [ln for ln in ass.splitlines() if ln.startswith("Dialogue")][-1]
    hi = captions._ass_color(captions.PRESETS["karaoke"]["highlight_color"])
    assert last.count(f"\\c{hi}") == 3  # "NO" and "WAY" stay lit while "BRO" is active
    vice = captions.build_ass(WORDS, {"preset": "vice"}, 1080, 1920)
    assert f"\\3c{captions._ass_color('#FF2E88')}" in vice


def test_lowercase_and_devanagari_fallback_for_display_fonts():
    ass = captions.build_ass([{"w": "NO", "s": 0, "e": 0.5}, {"w": "Way", "s": 0.5, "e": 1}], {"preset": "lowkey"}, 1080, 1920)
    events = ass.split("[Events]")[1]
    assert "}no{" in events and "}way{" in events and "NO" not in events and "Way" not in events
    hindi = [{"w": "भाई", "s": 0, "e": 0.5}]
    assert "Style: Cap,Mukta," in captions.build_ass(hindi, {"preset": "comic"}, 1080, 1920)


def test_template_sanitizer_keeps_new_style_fields():
    from app.templates import sanitize_style

    st = sanitize_style({"preset": "neon", "glow": 99, "fill_past": True, "lowercase": True, "font": "Bangers",
                         "highlight_outline": "#ff0000"})
    assert st["glow"] == 10 and st["fill_past"] and st["lowercase"] and st["font"] == "Bangers" and st["highlight_outline"] == "#FF0000"
    assert sanitize_style({"preset": "vice", "highlight_outline": ""})["highlight_outline"] is None
    assert sanitize_style({"font": "Comic Sans"})["font"] == "Inter"


# ------------------------------------------------------------------ clip picking

def _seg(t, text):
    ws = text.split()
    step = 4.0 / len(ws)
    return {"start": t, "end": t + 4, "text": text,
            "words": [{"w": w, "s": round(t + i * step, 2), "e": round(t + (i + 1) * step - 0.05, 2)} for i, w in enumerate(ws)]}


def test_stream_profile_prefers_the_hype_moment():
    calm = ["So today we are going to talk about the plan for later.", "I think the settings menu has a lot of options.",
            "Let me explain how the economy part of this works.", "We will check the shop after this mission is done."]
    hype = ["Bro the cops are right behind us, drive drive!", "No way, let's go, we crashed through the bank!",
            "Bhai police aa gayi, bhago jaldi!", "Oh my god we escaped with five stars, that was insane!"]
    segs = [_seg(i * 4.0, t) for i, t in enumerate(calm + calm + hype + calm)]
    dur = len(segs) * 4.0
    db = np.full(int(dur / 0.5), -30.0)
    db[int(32 / 0.5): int(48 / 0.5)] = -12.0  # the hype stretch (32-48 s) is loud
    sig = Signals(db=db, duration=dur)
    picked = highlights.heuristic(segs, 12, 16, 1, dur, sig, profile="stream")
    assert picked and 28 <= picked[0]["start"] <= 36
    assert "hype" in picked[0]["breakdown"]
    talk = highlights.heuristic(segs, 12, 16, 1, dur, sig)
    assert "hype" not in talk[0]["breakdown"]
