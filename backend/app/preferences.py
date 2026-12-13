"""Per-user personalisation: how new clips should look by default, plus UI theme.

Stored as JSON on User.preferences. `None` means the user hasn't been through onboarding yet.
`normalize()` is the single source of truth for allowed values.
"""

from __future__ import annotations

import re

from .pipeline import captions
from .pipeline import effects as fx

FRAMINGS = ("face", "center", "blur", "stream")  # follow the speaker · smart crop · blurred fill · facecam over gameplay
ASPECTS = ("9:16", "4:5", "1:1")
THEMES = ("system", "dark", "light")
LENGTHS = ("15-30", "30-45", "45-60", "60-90")
POSITIONS = ("top", "middle", "bottom")

DEFAULTS: dict = {
    "theme": "system",
    "caption_preset": captions.DEFAULT_PRESET,
    "captions_enabled": True,
    "caption_position": None,       # None = whatever the preset uses
    "caption_uppercase": None,      # None = preset default
    "words_per_line": None,         # None = preset default
    "highlight_color": None,        # None = preset default
    "framing": "face",
    "aspect": "9:16",
    "look": "none",
    "clip_length": "30-45",
    "clip_count": 6,
    "template_id": None,            # a saved custom template that new clips start from (app/templates.py)
}


def _pick(v, allowed, default):
    return v if v in allowed else default


def normalize(raw: dict | None) -> dict:
    raw = raw or {}
    out = dict(DEFAULTS)
    out["theme"] = _pick(raw.get("theme"), THEMES, DEFAULTS["theme"])
    out["caption_preset"] = _pick(raw.get("caption_preset"), tuple(captions.PRESETS), DEFAULTS["caption_preset"])
    out["captions_enabled"] = bool(raw.get("captions_enabled", True))
    out["caption_position"] = _pick(raw.get("caption_position"), POSITIONS, None)
    up = raw.get("caption_uppercase")
    out["caption_uppercase"] = up if isinstance(up, bool) else None
    try:
        wpl = int(raw.get("words_per_line")) if raw.get("words_per_line") is not None else None
        out["words_per_line"] = max(1, min(8, wpl)) if wpl is not None else None
    except (TypeError, ValueError):
        out["words_per_line"] = None
    hc = raw.get("highlight_color")
    out["highlight_color"] = hc.upper() if isinstance(hc, str) and len(hc) == 7 and hc.startswith("#") else None
    out["framing"] = _pick(raw.get("framing"), FRAMINGS, DEFAULTS["framing"])
    out["aspect"] = _pick(raw.get("aspect"), ASPECTS, DEFAULTS["aspect"])
    out["look"] = _pick(raw.get("look"), tuple(fx.LOOKS), "none")
    out["clip_length"] = _pick(raw.get("clip_length"), LENGTHS, DEFAULTS["clip_length"])
    try:
        out["clip_count"] = max(1, min(12, int(raw.get("clip_count", DEFAULTS["clip_count"]))))
    except (TypeError, ValueError):
        out["clip_count"] = DEFAULTS["clip_count"]
    tid = raw.get("template_id")
    out["template_id"] = tid if isinstance(tid, str) and re.fullmatch(r"[0-9a-f]{32}", tid) else None
    return out


def caption_style_for(prefs: dict | None) -> dict:
    """The full caption style a brand-new clip should get for this user."""
    p = normalize(prefs)
    style = captions.resolve_style({"preset": p["caption_preset"]})
    if p["caption_position"]:
        style["position"] = p["caption_position"]
        style["y_offset"] = 0 if p["caption_position"] == "middle" else (style.get("y_offset") or 18)
    if p["caption_uppercase"] is not None:
        style["uppercase"] = p["caption_uppercase"]
    if p["words_per_line"]:
        style["words_per_line"] = p["words_per_line"]
    if p["highlight_color"]:
        style["highlight_color"] = p["highlight_color"]
    return style


def clip_defaults(prefs: dict | None, template: dict | None = None) -> dict:
    """Settings for a brand-new clip: the user's preferences, overridden by their default template if set."""
    p = normalize(prefs)
    out = {
        "caption_style": caption_style_for(prefs),
        "captions_enabled": p["captions_enabled"],
        "crop_mode": p["framing"],
        "aspect": p["aspect"],
        "effects": fx.normalize({"look": p["look"]}),
    }
    if template is not None:
        from .templates import clip_overrides

        out.update(clip_overrides(template))
    return out
