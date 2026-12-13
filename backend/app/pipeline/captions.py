"""Animated word-level captions rendered as ASS subtitles (burned in by libass).

The same style object drives the live browser preview (frontend/src/lib/captions.ts),
so keep field names in sync.
"""

from __future__ import annotations

import re

PRESETS: dict[str, dict] = {
    "minimal": {
        "preset": "minimal", "font": "Inter", "font_size": 64, "bold": False, "uppercase": False,
        "text_color": "#FFFFFF", "highlight_color": "#FFFFFF", "outline_color": "#000000", "outline": 3,
        "shadow": 1, "background": False, "bg_color": "#000000", "bg_opacity": 0.0,
        "position": "bottom", "y_offset": 18, "words_per_line": 6, "pop": False, "premium": False,
    },
    "bold": {
        "preset": "bold", "font": "Inter", "font_size": 84, "bold": True, "uppercase": True,
        "text_color": "#FFFFFF", "highlight_color": "#FACC15", "outline_color": "#000000", "outline": 6,
        "shadow": 0, "background": False, "bg_color": "#000000", "bg_opacity": 0.0,
        "position": "middle", "y_offset": 0, "words_per_line": 3, "pop": True, "premium": False,
    },
    "podcast": {
        "preset": "podcast", "font": "Inter", "font_size": 62, "bold": True, "uppercase": False,
        "text_color": "#F4F4F5", "highlight_color": "#8B5CF6", "outline_color": "#000000", "outline": 0,
        "shadow": 0, "background": True, "bg_color": "#111114", "bg_opacity": 0.78,
        "position": "bottom", "y_offset": 20, "words_per_line": 5, "pop": False, "premium": False,
    },
    "creator": {
        "preset": "creator", "font": "Inter", "font_size": 92, "bold": True, "uppercase": True,
        "text_color": "#FFFFFF", "highlight_color": "#22C55E", "outline_color": "#000000", "outline": 7,
        "shadow": 2, "background": False, "bg_color": "#000000", "bg_opacity": 0.0,
        "position": "middle", "y_offset": 8, "words_per_line": 2, "pop": True, "premium": True,
    },
    "highlight": {
        "preset": "highlight", "font": "Inter", "font_size": 76, "bold": True, "uppercase": False,
        "text_color": "#FFFFFF", "highlight_color": "#7C3AED", "outline_color": "#000000", "outline": 4,
        "shadow": 0, "background": False, "bg_color": "#000000", "bg_opacity": 0.0,
        "position": "bottom", "y_offset": 26, "words_per_line": 4, "pop": False, "box_active": True, "premium": True,
    },
    # ---- trendy styles. Optional extra fields (off when missing):
    #   glow 0..10: soft halo in the outline colour · fill_past: words stay lit once spoken (karaoke)
    #   highlight_outline: outline colour of the active word · lowercase: force lower case
    "vice": {  # GTA 6 inspired: tall condensed type, Vice City sunset orange with a hot-pink edge on the active word
        "preset": "vice", "font": "Anton", "font_size": 116, "bold": False, "uppercase": True,
        "text_color": "#FFFFFF", "highlight_color": "#FFB547", "highlight_outline": "#FF2E88", "outline_color": "#140A26",
        "outline": 7, "shadow": 3, "background": False, "bg_color": "#000000", "bg_opacity": 0.0,
        "position": "middle", "y_offset": 6, "words_per_line": 3, "pop": True, "premium": False,
    },
    "karaoke": {
        "preset": "karaoke", "font": "Inter", "font_size": 80, "bold": True, "uppercase": True,
        "text_color": "#FFFFFF", "highlight_color": "#22D3EE", "outline_color": "#000000", "outline": 5,
        "shadow": 0, "background": False, "bg_color": "#000000", "bg_opacity": 0.0,
        "position": "middle", "y_offset": 6, "words_per_line": 4, "pop": False, "fill_past": True, "premium": False,
    },
    "comic": {
        "preset": "comic", "font": "Bangers", "font_size": 108, "bold": False, "uppercase": True,
        "text_color": "#FFFFFF", "highlight_color": "#FFD60A", "outline_color": "#000000", "outline": 7,
        "shadow": 4, "background": False, "bg_color": "#000000", "bg_opacity": 0.0,
        "position": "middle", "y_offset": 4, "words_per_line": 3, "pop": True, "premium": False,
    },
    "gamer": {
        "preset": "gamer", "font": "Inter", "font_size": 90, "bold": True, "uppercase": True,
        "text_color": "#FFFFFF", "highlight_color": "#A3FF12", "highlight_outline": "#0B3D00", "outline_color": "#000000",
        "outline": 6, "shadow": 2, "background": False, "bg_color": "#000000", "bg_opacity": 0.0,
        "position": "middle", "y_offset": 6, "words_per_line": 2, "pop": True, "premium": False,
    },
    "neon": {
        "preset": "neon", "font": "Inter", "font_size": 80, "bold": True, "uppercase": True,
        "text_color": "#FFFFFF", "highlight_color": "#7DF9FF", "outline_color": "#FF2BD6", "outline": 2, "glow": 7,
        "shadow": 0, "background": False, "bg_color": "#000000", "bg_opacity": 0.0,
        "position": "middle", "y_offset": 6, "words_per_line": 3, "pop": True, "premium": True,
    },
    "marker": {
        "preset": "marker", "font": "Permanent Marker", "font_size": 86, "bold": False, "uppercase": False,
        "text_color": "#FFFFFF", "highlight_color": "#FDE047", "outline_color": "#000000", "outline": 4,
        "shadow": 3, "background": False, "bg_color": "#000000", "bg_opacity": 0.0,
        "position": "bottom", "y_offset": 20, "words_per_line": 4, "pop": False, "premium": True,
    },
    "lowkey": {  # soft lowercase subtitles that light up word by word
        "preset": "lowkey", "font": "Inter", "font_size": 60, "bold": False, "uppercase": False, "lowercase": True,
        "text_color": "#C9CDD4", "highlight_color": "#FFFFFF", "outline_color": "#000000", "outline": 1,
        "shadow": 2, "background": False, "bg_color": "#000000", "bg_opacity": 0.0,
        "position": "bottom", "y_offset": 22, "words_per_line": 5, "pop": False, "fill_past": True, "premium": False,
    },
}
FONTS = ("Inter", "Mukta", "Anton", "Bangers", "Permanent Marker")  # all bundled in assets/fonts
DEFAULT_PRESET = "bold"


def resolve_style(style: dict | None) -> dict:
    style = style or {}
    base = dict(PRESETS.get(style.get("preset") or DEFAULT_PRESET, PRESETS[DEFAULT_PRESET]))
    base.update({k: v for k, v in style.items() if v is not None})
    return base


def _ass_color(hex_color: str, alpha: float = 0.0) -> str:
    """#RRGGBB + alpha(0 opaque..1 transparent) → &HAABBGGRR"""
    h = (hex_color or "#FFFFFF").lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    if not re.fullmatch(r"[0-9a-fA-F]{6}", h):
        h = "FFFFFF"
    r, g, b = h[0:2], h[2:4], h[4:6]
    a = int(round(max(0.0, min(1.0, alpha)) * 255))
    return f"&H{a:02X}{b}{g}{r}".upper()


def _ts(t: float) -> str:
    t = max(0.0, t)
    h = int(t // 3600)
    m = int(t % 3600 // 60)
    s = t % 60
    return f"{h}:{m:02d}:{s:05.2f}"


def _esc(text: str) -> str:
    return text.replace("\\", "\\\\").replace("{", "(").replace("}", ")").replace("\n", " ")


def clip_words(segments: list[dict], start: float, end: float) -> list[dict]:
    """Words inside [start,end], re-timed relative to clip start."""
    out = []
    for seg in segments:
        if seg["end"] < start or seg["start"] > end:
            continue
        for w in seg.get("words", []):
            if w["e"] <= start or w["s"] >= end:
                continue
            out.append({"w": w["w"], "s": round(max(0.0, w["s"] - start), 3), "e": round(min(end, w["e"]) - start, 3)})
    return out


_DEVANAGARI = re.compile(r"[ऀ-ॿ]")
# Fonts bundled in assets/fonts. Inter has no Devanagari, so Hindi/Marathi/Nepali captions switch to Mukta
# (Latin + Devanagari) instead of whatever fallback font the server happens to have (often none: boxes).
SCRIPT_FONTS = {"devanagari": "Mukta"}
# Mukta reserves extra height for Devanagari marks above/below, so at the same size it looks ~30% smaller
FONT_SCALE = {"Mukta": 1.3}


def font_for(words: list[dict], font: str) -> str:
    # only Mukta has Devanagari glyphs; the display fonts (Anton, Bangers, Permanent Marker) are Latin-only too
    if font != "Mukta" and any(_DEVANAGARI.search(w["w"]) for w in words):
        return SCRIPT_FONTS["devanagari"]
    return font


def group_words(words: list[dict], per_line: int, max_gap: float = 0.7) -> list[list[dict]]:
    groups: list[list[dict]] = []
    cur: list[dict] = []
    for w in words:
        if cur and (len(cur) >= per_line or w["s"] - cur[-1]["e"] > max_gap or re.search(r"[.!?।॥]$", cur[-1]["w"])):
            groups.append(cur)
            cur = []
        cur.append(w)
    if cur:
        groups.append(cur)
    return groups


_HEX = re.compile(r"^#[0-9A-Fa-f]{6}$")


def _is_hex(v) -> bool:
    return isinstance(v, str) and bool(_HEX.match(v))


def _case(text: str, st: dict) -> str:
    if st.get("uppercase"):
        return text.upper()
    if st.get("lowercase"):
        return text.lower()
    return text


def build_ass(words: list[dict], style: dict, width: int, height: int) -> str:
    st = resolve_style(style)
    scale = height / 1920
    font = font_for(words, st["font"])
    fs = max(16, int(st["font_size"] * scale * FONT_SCALE.get(font, 1.0)))
    outline = st["outline"] * scale
    pos = st.get("position", "bottom")
    align = {"bottom": 2, "middle": 5, "top": 8}.get(pos, 2)
    yoff = float(st.get("y_offset", 0)) / 100 * height
    margin_v = int(yoff) if pos != "middle" else 0
    border_style = 3 if st.get("background") else 1
    back = _ass_color(st["bg_color"], 1 - float(st.get("bg_opacity", 0))) if st.get("background") else _ass_color("#000000", 0.4)
    outline_col = _ass_color(st["bg_color"], 1 - float(st.get("bg_opacity", 0))) if st.get("background") else _ass_color(st["outline_color"])
    box_pad = 18 * scale if st.get("background") else outline

    header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,{font},{fs},{_ass_color(st['text_color'])},{_ass_color(st['highlight_color'])},{outline_col},{back},{-1 if st.get('bold') else 0},0,0,0,100,100,0,0,{border_style},{box_pad:.1f},{st.get('shadow', 0) * scale:.1f},{align},{int(width * 0.08)},{int(width * 0.08)},{margin_v},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    events = []
    hi = _ass_color(st["highlight_color"])
    base_col = _ass_color(st["text_color"])
    hi_out = _ass_color(st["highlight_outline"]) if _is_hex(st.get("highlight_outline")) else ""
    glow = max(0.0, min(10.0, float(st.get("glow") or 0))) * scale
    mid_override = ""
    if pos == "middle":
        mid_override = f"{{\\pos({width // 2},{int(height / 2 + yoff)})}}"
    # glow: a blurred copy with no fill and a thick outline, drawn on layer 0 under the crisp text (layer 1)
    glow_tag = (f"{{\\1a&HFF&\\shad0\\3c{_ass_color(st['outline_color'])}\\bord{outline + glow * 1.6:.1f}\\blur{glow * 1.4:.1f}}}"
                if glow > 0 and not st.get("background") else "")
    for g in group_words(words, int(st.get("words_per_line", 4))):
        for i, w in enumerate(g):
            s = w["s"]
            e = g[i + 1]["s"] if i + 1 < len(g) else max(w["e"], s + 0.15)
            parts, halo = [], []
            for j, ww in enumerate(g):
                txt = _esc(_case(ww["w"], st))
                if j == i:
                    tag = f"\\c{hi}"
                    if hi_out:
                        tag += f"\\3c{hi_out}"
                    if st.get("pop"):
                        tag += "\\fscx112\\fscy112"
                    if st.get("box_active"):
                        tag += f"\\3c{hi}\\bord{max(6, outline * 2.2):.1f}\\c{base_col}"
                    parts.append(f"{{{tag}}}{txt}{{\\r}}")
                    # same scaling in the glow copy so the halo stays aligned; no \r there (it would restore the fill)
                    halo.append(f"{{\\fscx112\\fscy112}}{txt}{{\\fscx100\\fscy100}}" if st.get("pop") else txt)
                else:
                    parts.append(f"{{\\c{hi}}}{txt}{{\\r}}" if st.get("fill_past") and j < i else txt)
                    halo.append(txt)
            if glow_tag:
                events.append(f"Dialogue: 0,{_ts(s)},{_ts(e)},Cap,,0,0,0,,{mid_override}{glow_tag}{' '.join(halo)}")
            events.append(f"Dialogue: 1,{_ts(s)},{_ts(e)},Cap,,0,0,0,,{mid_override}{' '.join(parts)}")
    return header + "\n".join(events) + "\n"


def to_srt(words: list[dict], per_line: int = 6) -> str:
    out = []
    for n, g in enumerate(group_words(words, per_line), 1):
        def f(t):
            ms = int(round(t * 1000))
            return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}"
        out.append(f"{n}\n{f(g[0]['s'])} --> {f(g[-1]['e'])}\n{' '.join(w['w'] for w in g)}\n")
    return "\n".join(out)
