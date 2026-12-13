"""Clip selection: multilingual scoring, clean boundaries, delivery signals, no duplicates."""
import numpy as np

from app.pipeline import highlights as H
from app.pipeline.signals import Signals


def seg(start, text, wps=2.5, gap=0.15):
    """A transcript segment with evenly spaced word timings."""
    words, t = [], start
    for w in text.split():
        d = max(0.2, len(w) / (wps * 5))
        words.append({"w": w, "s": round(t, 3), "e": round(t + d, 3)})
        t += d + gap
    return {"start": start, "end": words[-1]["e"], "text": text, "words": words}


def talk(start, n, sentence):
    """n back-to-back sentences from `start`."""
    out, t = [], start
    for _ in range(n):
        s = seg(t, sentence)
        out.append(s)
        t = s["end"] + 0.3
    return out


FLAT = "we then moved the meeting to the other room and continued with the agenda items for the day."
HOOK = "Why do most people never get rich? Here's the secret nobody tells you, and honestly it changed my life!"


def test_units_split_on_hindi_danda_and_pauses():
    s = seg(0, "पुजारी अपना तिलक रखते हैं। पर एक दिन किसी ने उन्हें गिरा दिया।")
    s2 = seg(s["end"] + 1.5, "लेकिन कभी किसी को रुलाने नहीं दूंगा")
    units = H.units_from([s, s2])
    assert [u["text"].split()[-1] for u in units] == ["हैं।", "दिया।", "दूंगा"]


def test_long_unpunctuated_speech_breaks_at_the_longest_pause():
    words, t = [], 0.0
    for i in range(40):  # 40 words, no punctuation; one clear pause after word 19
        words.append({"w": f"शब्द{i}", "s": t, "e": t + 0.3})
        t += 0.3 + (0.6 if i == 19 else 0.05)
    units = H.units_from([{"start": 0, "end": t, "text": " ".join(w["w"] for w in words), "words": words}])
    assert units[0]["text"].split()[-1] == "शब्द19"


def test_hindi_and_hinglish_lexicons_score():
    assert H._hits("hook", "क्या आपको पता है सबसे बड़ी गलती क्या है") >= 3
    assert H._hits("emotion", "यार सच में कमाल हो गया") >= 3
    assert H._hits("emotion", "yaar sach mein kamaal ho gaya") >= 3
    assert H._hits("surprise", "दरअसल 90% लोग गलत हैं") >= 3
    # Devanagari words must match whole: दिल (heart) is not दिल्ली (Delhi)
    assert H._hits("emotion", "दिल्ली") == 0


def test_clips_respect_length_and_start_and_end_cleanly():
    segs = talk(0, 30, FLAT)
    picks = H.heuristic(segs, 15, 30, 3, segs[-1]["end"] + 2)
    assert len(picks) == 3
    words = [w for s in segs for w in s["words"]]
    for p in picks:
        assert 15 <= p["end"] - p["start"] <= 30
        # never cuts a word in half, and leaves a little room before the first and after the last word
        assert not any(w["s"] < p["start"] < w["e"] or w["s"] < p["end"] < w["e"] for w in words)
        first = min(w["s"] for w in words if w["s"] >= p["start"])
        assert first - p["start"] <= 0.25 and (p["start"] == 0 or first > p["start"])


def test_hook_wins_over_flat_talk():
    segs = talk(0, 6, FLAT) + talk(60, 6, HOOK) + talk(120, 6, FLAT)
    best = max(H.heuristic(segs, 15, 30, 3, 200), key=lambda p: p["score"])
    assert 59 <= best["start"] <= 61 and best["breakdown"]["hook"] > 0.6


def test_vocal_energy_breaks_ties_between_similar_moments():
    segs = talk(0, 6, FLAT) + talk(60, 6, FLAT)
    db = np.full(int(200 / 0.5), -30.0)
    db[int(60 / 0.5):int(90 / 0.5)] = -14.0  # the second stretch is shouted / laughed
    best = max(H.heuristic(segs, 15, 30, 2, 200, Signals(db=db, duration=200)), key=lambda p: p["score"])
    assert best["start"] >= 59 and best["breakdown"]["energy"] > 0.7


def test_repeated_content_is_not_picked_twice():
    segs = talk(0, 6, HOOK) + talk(60, 6, FLAT) + talk(120, 6, HOOK)  # same hook repeated (e.g. a chorus)
    picks = H.heuristic(segs, 15, 30, 2, 200)
    assert sum(1 for p in picks if "secret" in p["hook"]) == 1


def test_sparse_speech_trailer_still_yields_clips():
    segs = [seg(3, "I got in some trouble in the army."), seg(40, "We stuck together through everything."),
            seg(80, "Just gotta get through it.")]
    picks = H.heuristic(segs, 15, 30, 3, 95.0, Signals(cuts=[float(t) for t in range(2, 95, 3)], duration=95.0))
    assert len(picks) >= 2 and all(p["end"] <= 95.0 for p in picks)
