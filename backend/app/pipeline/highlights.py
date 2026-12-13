"""Highlight detection: which moments of a long video work best as standalone short clips.

Two providers behind one interface:
  * LLM: any OpenAI-compatible chat endpoint (OpenAI, Groq, OpenRouter, Together, Ollama, vLLM, LM Studio)
  * heuristic: the local multi-signal scorer, used when no LLM is configured or the LLM fails

The local scorer understands English, Hindi (Devanagari) and romanised Hindi (Hinglish), and combines:
  * what's said: a hook in the opening seconds, emotion, surprise, story, humour, insight, teaching value
  * how it's said: vocal energy against the video's own baseline, speaking pace, little dead air
  * how it looks: picture pace (cuts per second) against the video's average
  * structure: starts at the start of a sentence and ends on a finished thought
Candidates are built from sentence-sized units (split on punctuation and pauses using word timings) so
clips start and end cleanly, with a little breathing room around the first and last word.

Scores are editorial recommendations (0-100). They are NOT predictions of views or virality.
"""

from __future__ import annotations

import json
import logging
import re

import httpx

from ..config import get_settings
from .signals import Signals

log = logging.getLogger("clipforge.highlights")

CRITERIA = ["hook", "insight", "emotion", "story", "humor", "education", "surprise", "self_contained"]

# ---------------------------------------------------------------- language

_DEV = "ऀ-ॿ"
_B = rf"(?<![\w{_DEV}])"  # word boundaries that also work for Devanagari (its vowel signs aren't \w)
_E = rf"(?![\w{_DEV}])"

# criterion → (English, Hindi in Devanagari, Hinglish) alternations
_LEX: dict[str, tuple[str, str, str]] = {
    "hook": (
        r"you|your|here'?s|imagine|what if|stop|never|always|most people|the truth|nobody|everyone|secret|mistake|biggest|best|worst|did you know|listen",
        r"आप|आपको|आपका|आपके|तुम|तुम्हें|तुम्हारा|सोचिए|सोचो|कल्पना|कभी नहीं|हमेशा|सच्चाई|सच|राज़|राज|गलती|ग़लती|सबसे|ज़्यादातर लोग|ज्यादातर लोग|कोई नहीं|हर कोई|सुनो|सुनिए|रुको|रुकिए|क्या आप|क्या आपको|देखिए|देखो",
        r"aap|aapko|tum|tumhe|socho|sochiye|kabhi nahi|hamesha|sach|raaz|galti|sabse|koi nahi|har koi|suno|suniye|ruko|kya aap|dekho|dekhiye",
    ),
    "insight": (
        r"realized|learned|the key|the reason|turns out|lesson|principle|insight|truth is|what matters|the point is|figured out",
        r"समझ आया|समझ में आया|सीखा|सीख|असली वजह|वजह|मतलब|सबक|सच ये है|सच यह है|ज़रूरी|जरूरी|मायने|असली बात|बात ये है|फर्क|फ़र्क",
        r"samajh aaya|seekha|sikha|asli wajah|wajah|matlab|sabak|zaroori|jaruri|asli baat|farak|fark",
    ),
    "emotion": (
        r"love|hate|scared|afraid|angry|crazy|insane|amazing|incredible|terrible|heart|cried|honestly|literally|unbelievable|wow|oh my god|goosebumps",
        r"प्यार|मोहब्बत|इश्क़|इश्क|नफरत|नफ़रत|डर|डरा|डर गया|गुस्सा|ग़ुस्सा|पागल|कमाल|शानदार|ज़बरदस्त|जबरदस्त|भयानक|दिल|रोया|रोने|रो पड़ा|रो पड़ी|सच में|सचमुच|बिल्कुल|अविश्वसनीय|वाह|अरे|यार|गज़ब|गजब|रोंगटे|मज़ा|मजा",
        r"pyaar|pyar|mohabbat|ishq|nafrat|darr|dar gaya|gussa|pagal|kamaal|kamal|shandaar|zabardast|jabardast|bhayanak|dil|sach mein|sachmuch|bilkul|wah|waah|arre|yaar|gazab|mazaa|maza",
    ),
    "story": (
        r"i was|when i|remember|story|one day|years ago|back then|first time|suddenly|happened|so then",
        r"जब मैं|मैं था|मैं थी|याद है|कहानी|किस्सा|क़िस्सा|एक दिन|साल पहले|उस समय|उस वक्त|उस वक़्त|पहली बार|अचानक|हुआ था|हुआ ये|हुआ यह",
        r"jab main|main tha|yaad hai|kahani|kissa|ek din|saal pehle|us samay|us waqt|pehli baar|achanak",
    ),
    "humor": (
        r"funny|laugh|laughed|joke|hilarious|lol|haha|ridiculous|silly|embarrassing",
        r"मज़ाक|मजाक|हंसी|हँसी|हंसना|हँसना|हंसते|हँसते|मज़ेदार|मजेदार|हाहा|बेवकूफ़|बेवकूफ|फनी|कॉमेडी",
        r"mazaak|mazak|hasi|hassi|hasna|mazedaar|mazedar|haha|bewakoof|funny|comedy",
    ),
    "education": (
        r"how to|why|because|step|tip|first|second|third|number one|here'?s how|the way to|framework|example|means",
        r"कैसे|क्यों|क्योंकि|स्टेप|तरीका|तरीक़ा|टिप|पहला|पहली बात|दूसरा|तीसरा|नंबर वन|उदाहरण|यानी|ध्यान रखें|ध्यान रखिए",
        r"kaise|kyun|kyon|kyunki|tarika|tareeka|step|tip|pehla|pehli baat|doosra|dusra|teesra|number one|yaani|yani",
    ),
    # gameplay-stream reactions (GTA-style chases, heists, crashes, fails, clutch plays) and hype talk
    "hype": (
        r"let'?s go+|no way|bro+|bruh|dude|oh my god|omg|what the|wtf|holy|insane|clutch|go go|get in|hurry|move|run|drive|chase|cops?|police|wanted|five stars?|heist|robbery|rob|bank|shoot|shot|kill(?:ed)?|dead|died|crash(?:ed)?|explod\w*|boom|gg|sheesh|watch this|look at this|noo+|yes{2,}|wo+w",
        r"भाई|भाग|भागो|चलो|जल्दी|पुलिस|गाड़ी|गाडी|मारो|मार दिया|मर गया|मर गए|बच गया|बच गए|पकड़|पकड़ो|अबे|ओए|ओये|देखो देखो|क्या बात|ख़त्म|खत्म|लूट|बैंक|गोली|उड़ा दिया|बवाल|पागलपन",
        r"bhai|bhaag|bhago|chalo|jaldi|gaadi|gadi|maaro|maro|maar diya|mar gaya|mar gaye|bach gaya|bach gaye|pakad|pakdo|abe|oye|dekho dekho|kya baat|khatam|loot|goli|uda diya|bawal|bawaal|op",
    ),
    "surprise": (
        r"actually|surprising|shocking|turns out|didn'?t expect|no one|nobody knows|myth|wrong|counterintuitive|secret",
        r"असल में|दरअसल|हैरान|चौंक गए|चौंकाने|चौंका|किसी को नहीं पता|उम्मीद नहीं|गलत|ग़लत|झूठ|करोड़|लाख",
        r"asal mein|darasal|hairaan|hairan|chaunk|umeed nahi|ummeed nahi|galat|jhooth|jhoot|crore|lakh",
    ),
}
_EXTRA = {"emotion": r"!", "hype": r"!", "surprise": r"\d+\s?%|\$\s?\d|₹\s?\d"}  # no word boundaries for these
_LEX_RE = {k: re.compile(f"{_B}(?:{'|'.join(alts)}){_E}" + (f"|{_EXTRA[k]}" if k in _EXTRA else ""), re.I) for k, alts in _LEX.items()}
_DANGLING_START = re.compile(
    rf"^{_B}(?:and|but|so|because|or|which|that|also|then|और|लेकिन|पर|तो|क्योंकि|फिर|जो|कि|या|इसलिए|मगर|बल्कि"
    rf"|aur|lekin|par|toh|kyunki|phir|isliye|magar){_E}", re.I)
_QUESTION_START = re.compile(rf"^{_B}(?:what|why|how|who|when|where|did|do|have|is|are|can|क्या|क्यों|कैसे|कौन|कब|कहाँ|kya|kyun|kaise|kaun){_E}", re.I)
_END = re.compile(r"[.!?।॥…][\"'”’)\]]*$")

LANG_NAMES = {"en": "English", "hi": "Hindi", "ur": "Urdu", "bn": "Bengali", "ta": "Tamil", "te": "Telugu", "mr": "Marathi",
              "gu": "Gujarati", "pa": "Punjabi", "kn": "Kannada", "ml": "Malayalam", "es": "Spanish", "pt": "Portuguese",
              "fr": "French", "de": "German", "ar": "Arabic", "ja": "Japanese", "ko": "Korean", "zh": "Chinese"}


def _hits(k: str, text: str) -> int:
    return len(_LEX_RE[k].findall(text))


# ---------------------------------------------------------------- units & candidates

_PAUSE_S = 0.8  # a pause this long ends a unit even without punctuation
_UNIT_MAX_S = 10.0
_SEG_SPLIT_S = 3.0  # Whisper segment boundaries are natural breaks too (Hindi output often lacks punctuation)
_LEAD_S = 0.2  # breathing room before the first word...
_TAIL_S = 0.4  # ...and after the last, so words aren't clipped


def units_from(segments: list[dict]) -> list[dict]:
    """Sentence-sized units built from word timings: split on sentence punctuation, pauses and length."""
    words: list[dict] = []
    for n, s in enumerate(segments):
        ws = s.get("words") or []
        words.extend({**w, "_seg": n} for w in (ws if ws else [{"w": s["text"], "s": s["start"], "e": s["end"]}]))
    words.sort(key=lambda w: w["s"])
    units: list[dict] = []
    cur: list[dict] = []

    def flush() -> None:
        if cur:
            text = " ".join(w["w"] for w in cur).strip()
            units.append({"start": cur[0]["s"], "end": max(w["e"] for w in cur), "text": text, "n": len(text.split())})
            cur.clear()

    for w in words:
        if cur:
            gap = w["s"] - cur[-1]["e"]
            new_seg = w["_seg"] != cur[-1]["_seg"]
            if gap > _PAUSE_S or (new_seg and (cur[-1]["e"] - cur[0]["s"] >= _SEG_SPLIT_S or gap >= 0.25)):
                flush()
            elif w["e"] - cur[0]["s"] > _UNIT_MAX_S and len(cur) > 3:
                # too long without punctuation: break at the longest pause, not mid-phrase
                k = max(range(2, len(cur)), key=lambda n: cur[n]["s"] - cur[n - 1]["e"])
                rest = cur[k:]
                del cur[k:]
                flush()
                cur.extend(rest)
        cur.append(w)
        if _END.search(w["w"].strip()):
            flush()
    flush()
    return units


def _lead(units: list[dict], i: int) -> float:
    floor = units[i - 1]["end"] + 0.05 if i else 0.0
    return round(max(0.0, floor, units[i]["start"] - _LEAD_S), 3)


def _tail(units: list[dict], j: int, duration: float) -> float:
    cap = units[j + 1]["start"] - 0.05 if j + 1 < len(units) else units[j]["end"] + _TAIL_S
    en = min(units[j]["end"] + _TAIL_S, max(units[j]["end"], cap))
    return round(min(en, duration) if duration else en, 3)


def _speech_windows(units: list[dict], min_s: float, max_s: float, duration: float) -> list[tuple[float, float, int, int]]:
    """Windows made of *contiguous* units whose padded span fits [min_s, max_s]."""
    out = []
    for i in range(len(units)):
        st = _lead(units, i)
        for j in range(i, len(units)):
            en = _tail(units, j, duration)
            if en - st > max_s:
                break
            if en - st >= min_s:
                out.append((st, en, i, j))
    return out


def _sparse_windows(units: list[dict], min_s: float, max_s: float, duration: float) -> list[tuple[float, float, int, int]]:
    """Fixed-length windows that may span music/silence: needed for trailers, music videos and
    sparse-speech sources where contiguous speech never fills a whole clip. The end never cuts a word."""
    out = []

    def add(st: float, want_end: float) -> None:
        en = min(want_end, duration) if duration else want_end
        inside = [k for k, u in enumerate(units) if u["start"] >= st - 0.01 and u["start"] < en]
        if not inside:
            return
        last = units[inside[-1]]
        if last["end"] > en:  # don't cut the last line mid-word: include it, or end before it
            if last["end"] + _TAIL_S - st <= max_s:
                en = min(last["end"] + _TAIL_S, duration or 1e9)
            else:
                inside.pop()
                en = last["start"] - 0.1
        if inside and en - st >= min_s:
            out.append((round(st, 3), round(en, 3), inside[0], inside[-1]))

    lengths = sorted({max_s, round((min_s + max_s) / 2, 1), min_s}, reverse=True)
    for i, u in enumerate(units):
        st = _lead(units, i)
        for L in lengths:
            n = len(out)
            add(st, st + L)
            if len(out) > n:
                break
    if duration:  # grid across the whole video so a trailer with two lines of dialogue still yields several clips
        step, t = max(1.0, min_s / 2), 0.0
        while t + min_s <= duration + 0.01:
            add(t, t + max_s)
            t += step
    return out


# ---------------------------------------------------------------- scoring

_WEIGHTS = {"hook": 0.20, "self_contained": 0.14, "emotion": 0.08, "surprise": 0.07, "story": 0.06, "humor": 0.06,
            "insight": 0.06, "education": 0.06, "energy": 0.13, "pace": 0.08, "visual": 0.06}
# gameplay streams: the peaks are loud reactions to what happens in the game, not well-formed sentences.
# Both sets sum to 1, so scores stay on the same scale.
_WEIGHTS_STREAM = {"hook": 0.14, "hype": 0.16, "energy": 0.22, "humor": 0.08, "emotion": 0.08, "surprise": 0.06,
                   "self_contained": 0.08, "pace": 0.06, "visual": 0.06, "story": 0.03, "insight": 0.015, "education": 0.015}
PROFILES = {"talk": _WEIGHTS, "stream": _WEIGHTS_STREAM}


class _Context:
    """Video-wide baselines, so each window is judged against the video it came from."""

    def __init__(self, units: list[dict], sig: Signals, duration: float, profile: str = "talk"):
        self.units, self.sig = units, sig
        self.profile = profile if profile in PROFILES else "talk"
        rates = sorted(u["n"] / max(0.3, u["end"] - u["start"]) for u in units if u["end"] > u["start"])
        self.wps = rates[len(rates) // 2] if rates else 2.5
        talk = sum(u["end"] - u["start"] for u in units)
        self.coverage = min(1.0, talk / duration) if duration else 0.8


def _features(ctx: _Context, st: float, en: float, i: int, j: int) -> dict:
    us = ctx.units[i:j + 1]
    text = " ".join(u["text"] for u in us)
    n_words = sum(u["n"] for u in us)
    per25 = max(1.0, n_words / 25)
    b = {k: min(1.0, _hits(k, text) / per25) for k in _LEX_RE if k != "hype" or ctx.profile == "stream"}
    if ctx.profile == "stream":
        # a reaction lands harder when it's loud: shouted hype words count up to double
        b["hype"] = min(1.0, b["hype"] * (1.0 + max(0.0, ctx.sig.energy(st, en) - 0.5) * 2))

    # hook: the opening ~4 s decide whether people keep watching
    opening = [u for u in us if u["start"] < us[0]["start"] + 4] or us[:1]
    open_text = " ".join(u["text"] for u in opening)
    first = us[0]["text"].strip()
    hook = 0.45 * min(1.0, _hits("hook", open_text) / 1.5)
    if first.endswith("?") or _QUESTION_START.search(first):
        hook += 0.3
    if re.search(r"\d", open_text):
        hook += 0.1
    if _hits("emotion", open_text) or _hits("surprise", open_text):
        hook += 0.15
    hook += 0.3 * (ctx.sig.energy(st, st + 3) - 0.5)  # an energetic opening grabs attention
    b["hook"] = max(0.0, min(1.0, hook + 0.25 * b["hook"]))

    # structure: starts at a sentence start, ends on a finished thought
    sc = 1.0
    if _DANGLING_START.search(first):
        sc -= 0.45
    if not _END.search(us[-1]["text"].strip()):
        sc -= 0.3
    if i > 0 and not _END.search(ctx.units[i - 1]["text"].strip()) and us[0]["start"] - ctx.units[i - 1]["end"] < 0.6:
        sc -= 0.2  # starts mid-sentence
    b["self_contained"] = max(0.0, sc)

    # delivery: energy vs the video's baseline, pace vs the video's typical pace, little dead air
    dur = max(1.0, en - st)
    talk = sum(u["end"] - u["start"] for u in us)
    rel = (n_words / max(1.0, talk)) / max(0.5, ctx.wps)
    pace = 1.0 - min(1.0, abs(rel - 1.15) / 0.9)  # a little brisker than usual is good, gabbling isn't
    coverage = min(1.0, (talk / dur) / max(0.3, ctx.coverage))
    b["pace"] = round(0.6 * pace + 0.4 * coverage, 3)
    b["energy"] = ctx.sig.energy(st, en)
    b["visual"] = ctx.sig.visual(st, en)
    return b


def _score(b: dict, profile: str = "talk") -> int:
    raw = sum(b.get(k, 0.0) * w for k, w in PROFILES.get(profile, _WEIGHTS).items())
    # raw ≈ 0.3 for a flat, rambling stretch, ≈ 0.45 for a solid clip and ≈ 0.65+ for a great one
    return int(round(max(1, min(99, 35 + 55 * (raw - 0.3) / 0.3))))


def _title_from(text: str) -> str:
    s = re.split(r"(?<=[.!?।])\s+", text.strip())[0]
    words = s.split()
    t = " ".join(words[:9]).rstrip(",.;:।")
    return (t + ("…" if len(words) > 9 else "")) or "Highlight"


def _reason(b: dict) -> str:
    labels = {"hook": "a strong opening hook", "insight": "a clear insight", "emotion": "emotional energy",
              "story": "a story arc", "humor": "a funny moment", "education": "practical, teachable value",
              "surprise": "a surprising claim", "self_contained": "it makes sense without extra context",
              "energy": "an animated, high-energy delivery", "visual": "fast, dynamic visuals",
              "hype": "a hype gameplay reaction"}
    # energy/visual are relative signals centred on 0.5 (= typical for this video); rescale to 0..1 "above typical"
    strength = {k: (v - 0.5) * 2 if k in ("energy", "visual") else v for k, v in b.items() if k in labels}
    top = sorted((k for k in strength if strength[k] >= 0.3), key=lambda k: -strength[k])[:3]
    if not top:
        return "A coherent, well-paced passage that stands on its own."
    return "Selected for " + ", ".join(labels[k] for k in top) + "."


def _candidate(ctx: _Context, st: float, en: float, i: int, j: int, penalty: int = 0) -> dict:
    b = _features(ctx, st, en, i, j)
    text = " ".join(u["text"] for u in ctx.units[i:j + 1])
    title = _title_from(text)
    return {
        "start": round(st, 3), "end": round(en, 3), "score": max(1, _score(b, ctx.profile) - penalty),
        "breakdown": {k: round(v, 2) for k, v in b.items()},
        "title": title, "hook": ctx.units[i]["text"][:200], "reason": _reason(b), "caption": title + " #shorts",
        "_words": set(re.findall(rf"[\w{_DEV}]+", text.lower())),
    }


def _similar(a: dict, b: dict) -> bool:
    wa, wb = a.get("_words"), b.get("_words")
    return bool(wa and wb) and len(wa & wb) / max(1, len(wa | wb)) > 0.6


def _select(cands: list[dict], k: int, min_gap: float = 1.0) -> list[dict]:
    """Best first and no overlaps. Near-duplicates (a repeated line or chorus) are skipped while
    distinct moments remain, and only used to fill up to k if there aren't enough."""
    ranked = sorted(cands, key=lambda c: -c["score"])
    chosen: list[dict] = []
    for allow_similar in (False, True):
        for c in ranked:
            if len(chosen) >= k:
                break
            if any(c is o or not (c["end"] + min_gap <= o["start"] or c["start"] >= o["end"] + min_gap) for o in chosen):
                continue
            if not allow_similar and any(_similar(c, o) for o in chosen):
                continue
            chosen.append(c)
    return sorted(({kk: v for kk, v in c.items() if not kk.startswith("_")} for c in chosen), key=lambda c: c["start"])


def heuristic(segments: list[dict], min_s: float, max_s: float, k: int, duration: float | None = None,
              signals: Signals | None = None, profile: str = "talk") -> list[dict]:
    units = units_from(segments)
    if not units:
        return []
    duration = float(duration or units[-1]["end"])
    ctx = _Context(units, signals or Signals(duration=duration), duration, profile)
    cands = [_candidate(ctx, st, en, i, j) for st, en, i, j in _speech_windows(units, min_s, max_s, duration)]
    picked = _select(cands, k)
    if len(picked) < k:
        # Not enough distinct dense-speech moments: add windows that may span music/silence.
        # They score a little lower so proper speech windows still win where both exist.
        sparse = [_candidate(ctx, st, en, i, j, penalty=6) for st, en, i, j in _sparse_windows(units, min_s, max_s, duration)]
        picked = _select(cands + sparse, k)
    if not picked:
        # Last resort (very short source): one clip from the first speech, clamped to max_s
        st = _lead(units, 0)
        en = min(st + max_s, duration) if duration else st + max_s
        j = max([n for n, u in enumerate(units) if u["end"] <= en + 0.01] or [0])
        picked = _select([_candidate(ctx, st, en, 0, j)], 1)
    return picked


# ---------------------------------------------------------------- LLM

def llm_configured() -> bool:
    s = get_settings()
    return bool(s.llm_base_url and s.llm_model)


_PROMPT = """You are a senior short-form video editor. From the timestamped transcript below, pick up to {k} moments that would make the most engaging standalone vertical clips (Shorts / Reels / TikTok).

Rules:
- Each clip must be between {min_s} and {max_s} seconds long.
- The first 3 seconds decide everything: start on a line that hooks (a bold claim, a question, a surprise, an emotional peak). Never start on a filler or connector word.
- End on a payoff or a complete thought, never mid-sentence.
- A viewer with no context must understand it (self-contained).
- Prefer moments with emotion, conflict, humour, a surprising fact, a strong opinion, or a clear lesson. Skip intros, outros, sponsor reads and small talk.
- Lines marked (loud) were delivered with raised energy (laughter, shouting, excitement); they are often the peaks.
- Clips must not overlap and should not repeat the same point.
- "score" is your editorial confidence 0-100 that this is a good clip. It is not a view prediction.
{language_rule}{content_rule}
Return ONLY JSON of the form:
{{"clips":[{{"start":12.3,"end":48.0,"title":"<=60 chars","hook":"opening line","reason":"1 sentence why","caption":"social caption with 1-3 hashtags","score":78,"scores":{{"hook":0.8,"insight":0.5,"emotion":0.4,"story":0.2,"humor":0.1,"education":0.7,"surprise":0.3,"self_contained":0.9}}}}]}}

Transcript (seconds):
{transcript}"""


def _fmt_transcript(units: list[dict], sig: Signals | None, max_chars: int = 48000) -> str:
    lines = []
    for u in units:
        loud = " (loud)" if sig is not None and sig.has_audio and sig.energy(u["start"], u["end"]) >= 0.75 else ""
        lines.append(f"[{u['start']:.1f}-{u['end']:.1f}]{loud} {u['text']}")
    return "\n".join(lines)[:max_chars]


def _snap(units: list[dict], start: float, end: float, min_s: float, max_s: float, duration: float) -> tuple[float, float] | None:
    if not units:
        return None
    si = min(range(len(units)), key=lambda i: abs(units[i]["start"] - start))
    ei = min(range(si, len(units)), key=lambda i: abs(units[i]["end"] - end))
    st = _lead(units, si)
    while ei > si and _tail(units, ei, duration) - st > max_s:
        ei -= 1
    while _tail(units, ei, duration) - st < min_s and ei + 1 < len(units) and _tail(units, ei + 1, duration) - st <= max_s:
        ei += 1
    en = _tail(units, ei, duration)
    if en - st < min_s * 0.6:
        return None
    return st, en


def _chat(prompt: str) -> str:
    s = get_settings()
    headers = {"Content-Type": "application/json"}
    if s.llm_api_key:
        headers["Authorization"] = f"Bearer {s.llm_api_key}"
    body = {"model": s.llm_model, "temperature": 0.3, "messages": [
        {"role": "system", "content": "You output strict JSON only."},
        {"role": "user", "content": prompt}]}
    url = s.llm_base_url.rstrip("/") + "/chat/completions"
    with httpx.Client(timeout=s.llm_timeout_s) as c:
        r = c.post(url, headers=headers, json={**body, "response_format": {"type": "json_object"}})
        if r.status_code == 400:  # some servers reject response_format
            r = c.post(url, headers=headers, json=body)
        r.raise_for_status()
        return r.json()["choices"][0]["message"]["content"]


def _parse_json(txt: str) -> dict:
    txt = txt.strip()
    m = re.search(r"\{.*\}", txt, re.S)
    return json.loads(m.group(0) if m else txt)


_STREAM_RULE = """- This is a gameplay livestream (for example GTA): a streamer reacting live while they play and talking to chat.
  Prefer hype moments: chases, crashes, heists, fails, clutch plays, funny or rage reactions, banter. A loud reaction
  matters more than a tidy sentence. Start a few seconds before the action peaks so viewers see it build.
"""


def llm(segments: list[dict], min_s: float, max_s: float, k: int, duration: float | None = None,
        signals: Signals | None = None, language: str | None = None, profile: str = "talk") -> list[dict]:
    units = units_from(segments)
    duration = float(duration or (units[-1]["end"] if units else 0))
    name = LANG_NAMES.get(language or "", "")
    rule = (f"- The transcript is in {name}. Write title, hook and caption in {name}"
            + (" (Devanagari script)." if language == "hi" else ".") + "\n") if name and language != "en" else ""
    prompt = _PROMPT.format(k=k, min_s=int(min_s), max_s=int(max_s), language_rule=rule,
                            content_rule=_STREAM_RULE if profile == "stream" else "", transcript=_fmt_transcript(units, signals))
    data = _parse_json(_chat(prompt))
    out = []
    for c in data.get("clips", []):
        try:
            snapped = _snap(units, float(c["start"]), float(c["end"]), min_s, max_s, duration)
        except (KeyError, TypeError, ValueError):
            continue
        if not snapped:
            continue
        st, en = snapped
        scores = {k2: float(v) for k2, v in (c.get("scores") or {}).items() if k2 in CRITERIA and isinstance(v, (int, float))}
        if signals is not None:
            scores["energy"], scores["visual"] = round(signals.energy(st, en), 2), round(signals.visual(st, en), 2)
        out.append({
            "start": st, "end": en, "score": int(max(0, min(100, int(c.get("score", 50))))),
            "breakdown": scores, "title": str(c.get("title", ""))[:120] or "Highlight",
            "hook": str(c.get("hook", ""))[:300], "reason": str(c.get("reason", ""))[:500],
            "caption": str(c.get("caption", ""))[:500],
        })
    return _select(out, k)


def detect(segments: list[dict], min_s: float, max_s: float, k: int, duration: float | None = None,
           signals: Signals | None = None, language: str | None = None, profile: str = "talk") -> tuple[list[dict], str]:
    if not segments:
        return [], "none"
    if llm_configured():
        try:
            res = llm(segments, min_s, max_s, k, duration, signals, language, profile)
            if res:
                if len(res) < k:  # top up with non-overlapping heuristic picks
                    extra = [c for c in heuristic(segments, min_s, max_s, k * 3, duration, signals, profile)
                             if all(c["end"] + 1 <= r["start"] or c["start"] >= r["end"] + 1 for r in res)]
                    res = sorted(res + extra[: k - len(res)], key=lambda c: c["start"])
                return res, f"llm:{get_settings().llm_model}"
            log.warning("LLM returned no usable clips; falling back to heuristic")
        except Exception as e:  # noqa: BLE001
            log.warning("LLM highlight detection failed (%s); falling back to heuristic", e)
    return heuristic(segments, min_s, max_s, k, duration, signals, profile), "heuristic"
