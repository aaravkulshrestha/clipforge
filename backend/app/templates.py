"""Custom templates: a user's saved clip look, reusable across clips and projects.

A template always carries a caption style (+ captions on/off). It can also carry a colour grade
(look, brightness, contrast, saturation), an output shape and a framing mode; parts left out (None)
are not touched when the template is applied.
"""

from __future__ import annotations

import re

from .pipeline import captions
from .pipeline import effects as fx
from .preferences import ASPECTS, FRAMINGS, POSITIONS

MAX_PER_USER = 50
GRADE_KEYS = ("look", "brightness", "contrast", "saturation")
FONTS = captions.FONTS
_HEX = re.compile(r"^#[0-9A-Fa-f]{6}$")
_NUM = {"font_size": (24, 160), "outline": (0, 12), "shadow": (0, 6), "bg_opacity": (0.0, 1.0),
        "y_offset": (-40, 50), "words_per_line": (1, 8), "glow": (0, 10)}
_BOOL = ("bold", "uppercase", "lowercase", "background", "pop", "box_active", "fill_past")
_COLOR = ("text_color", "highlight_color", "outline_color", "bg_color")


def sanitize_style(raw: dict | None) -> dict:
    """A complete caption style with every field type-checked and clamped (it comes from the browser)."""
    raw = raw if isinstance(raw, dict) else {}
    preset = raw.get("preset") if raw.get("preset") in captions.PRESETS else captions.DEFAULT_PRESET
    st = captions.resolve_style({"preset": preset})
    for k, (lo, hi) in _NUM.items():
        v = raw.get(k)
        if isinstance(v, (int, float)) and not isinstance(v, bool) and v == v:  # v == v rules out NaN
            clamped = max(lo, min(hi, v))
            st[k] = float(clamped) if k == "bg_opacity" else int(round(clamped))
    for k in _BOOL:
        if isinstance(raw.get(k), bool):
            st[k] = raw[k]
    for k in _COLOR:
        if isinstance(raw.get(k), str) and _HEX.match(raw[k]):
            st[k] = raw[k].upper()
    if "highlight_outline" in raw:  # "" / None turns the two-tone outline off
        ho = raw["highlight_outline"]
        st["highlight_outline"] = ho.upper() if isinstance(ho, str) and _HEX.match(ho) else None
    if raw.get("position") in POSITIONS:
        st["position"] = raw["position"]
    if raw.get("font") in FONTS:
        st["font"] = raw["font"]
    return st


def normalize(raw: dict | None) -> dict:
    raw = raw if isinstance(raw, dict) else {}
    grade = raw.get("grade")
    if isinstance(grade, dict):
        e = fx.normalize({k: grade.get(k) for k in GRADE_KEYS if grade.get(k) is not None})
        grade = {k: e[k] for k in GRADE_KEYS}
    else:
        grade = None
    return {
        "caption_style": sanitize_style(raw.get("caption_style")),
        "captions_enabled": raw.get("captions_enabled") is not False,
        "grade": grade,
        "aspect": raw.get("aspect") if raw.get("aspect") in ASPECTS else None,
        "framing": raw.get("framing") if raw.get("framing") in FRAMINGS else None,
    }


def is_premium(settings: dict) -> bool:
    return bool(captions.PRESETS.get(settings["caption_style"].get("preset"), {}).get("premium"))


def out(t) -> dict:
    return {"id": t.id, "name": t.name, **normalize(t.settings), "premium": is_premium(normalize(t.settings)),
            "created_at": t.created_at.isoformat() if t.created_at else None}


def apply_to_clip(clip, settings: dict) -> None:
    """Apply a template's parts to a clip (style, captions, and whatever optional parts it carries)."""
    s = normalize(settings)
    clip.caption_style = dict(s["caption_style"])
    clip.captions_enabled = s["captions_enabled"]
    if s["grade"]:
        clip.effects = fx.normalize({**(clip.effects or {}), **s["grade"]}, clip.end_s - clip.start_s)
    if s["aspect"]:
        clip.aspect = s["aspect"]
    if s["framing"]:
        clip.crop_mode, clip.crop_x = s["framing"], None  # hand framing back to the template's mode
        if clip.effects and clip.effects.get("keyframes"):
            clip.effects = fx.normalize({**clip.effects, "keyframes": []}, clip.end_s - clip.start_s)


def clip_overrides(settings: dict) -> dict:
    """The new-clip defaults a template replaces (see preferences.clip_defaults)."""
    s = normalize(settings)
    out_: dict = {"caption_style": dict(s["caption_style"]), "captions_enabled": s["captions_enabled"]}
    if s["grade"]:
        out_["effects"] = fx.normalize(s["grade"])
    if s["aspect"]:
        out_["aspect"] = s["aspect"]
    if s["framing"]:
        out_["crop_mode"] = s["framing"]
    return out_
