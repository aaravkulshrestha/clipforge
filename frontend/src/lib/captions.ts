// Browser-side mirror of backend/app/pipeline/captions.py so the editor preview matches the burned-in render.
import type { CaptionStyle, Word } from "./types";

export function groupWords(words: Word[], perLine: number, maxGap = 0.7): Word[][] {
  const groups: Word[][] = [];
  let cur: Word[] = [];
  for (const w of words) {
    const last = cur[cur.length - 1];
    if (cur.length && (cur.length >= perLine || w.s - last.e > maxGap || /[.!?।॥]$/.test(last.w))) {
      groups.push(cur);
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length) groups.push(cur);
  return groups;
}

/** Find the active group + word index at time t (seconds, relative to clip start). */
export function activeAt(groups: Word[][], t: number): { g: number; w: number } | null {
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi];
    for (let i = 0; i < g.length; i++) {
      const s = g[i].s;
      const e = i + 1 < g.length ? g[i + 1].s : Math.max(g[i].e, s + 0.15);
      if (t >= s && t < e) return { g: gi, w: i };
    }
  }
  return null;
}

/** Spread the original line's time span over edited text, weighting by word length. */
export function retimeLine(original: Word[], text: string): Word[] {
  const toks = text.split(/\s+/).filter(Boolean);
  if (!toks.length || !original.length) return [];
  if (toks.length === original.length) return original.map((w, i) => ({ ...w, w: toks[i] }));
  const start = original[0].s;
  const end = original[original.length - 1].e;
  const weights = toks.map((t) => Math.max(1, t.length));
  const total = weights.reduce((a, b) => a + b, 0);
  let t = start;
  return toks.map((tok, i) => {
    const d = ((end - start) * weights[i]) / total;
    const w = { w: tok, s: +t.toFixed(3), e: +(t + d).toFixed(3) };
    t += d;
    return w;
  });
}

export function hexA(hex: string, alpha: number) {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

const DEVANAGARI = /[ऀ-ॿ]/;
export const hasDevanagari = (words: Word[]) => words.some((w) => DEVANAGARI.test(w.w));

/** Caption fonts bundled with the app (same files the renderer burns in with). */
export const CAPTION_FONTS = ["Inter", "Anton", "Bangers", "Permanent Marker", "Mukta"] as const;

/** CSS font stack for a caption font (Mukta covers Devanagari for every font, as in captions.py font_for). */
export const fontStack = (font: string, devanagari = false) =>
  devanagari && font !== "Mukta" ? `Mukta, "${font}", sans-serif` : `"${font}", Inter, Mukta, sans-serif`;

/** text-shadow that imitates libass's outline (8 offset copies) */
function stroke(color: string, width: number): string[] {
  if (width <= 0) return [];
  return [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]].map(([x, y]) => `${x * width}px ${y * width}px 0 ${color}`);
}

const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);

/** CSS for the caption block, given the rendered preview height in px.
 *  `devanagari`: Hindi captions render in Mukta at 1.3x (mirrors captions.py font_for / FONT_SCALE). */
export function captionCss(st: CaptionStyle, boxH: number, devanagari = false) {
  const k = boxH / 1920;
  const mukta = devanagari || st.font === "Mukta";
  const fs = Math.max(8, st.font_size * k * (mukta ? 1.3 : 1));
  const outline = st.outline * k;
  const glow = Math.max(0, Math.min(10, st.glow ?? 0)) * k;
  const shadows: string[] = [];
  if (!st.background) shadows.push(...stroke(st.outline_color, outline));
  if (st.shadow) shadows.push(`${st.shadow * k * 2}px ${st.shadow * k * 2}px 0 rgba(0,0,0,.6)`);
  if (glow > 0 && !st.background) shadows.push(`0 0 ${glow * 2.5}px ${st.outline_color}`, `0 0 ${glow * 5}px ${st.outline_color}`);
  // the active word swaps its outline colour when highlight_outline is set (two-tone, like the "vice" style)
  const activeShadow = !st.background && isHex(st.highlight_outline)
    ? [...stroke(st.highlight_outline, outline), ...shadows.slice(stroke(st.outline_color, outline).length)].join(",")
    : undefined;
  const pos: React.CSSProperties =
    st.position === "middle"
      ? { top: `calc(50% + ${st.y_offset}%)`, transform: "translateY(-50%)" }
      : st.position === "top"
        ? { top: `${st.y_offset}%` }
        : { bottom: `${st.y_offset}%` };
  return {
    wrapper: { position: "absolute", left: "8%", right: "8%", textAlign: "center", ...pos } as React.CSSProperties,
    line: {
      display: "inline",
      fontFamily: fontStack(st.font, devanagari),
      fontWeight: st.bold ? 800 : st.font === "Inter" || st.font === "Mukta" ? 500 : 400,
      fontSize: fs,
      lineHeight: 1.18,
      color: st.text_color,
      textTransform: st.uppercase ? "uppercase" : st.lowercase ? "lowercase" : "none",
      textShadow: shadows.join(","),
      background: st.background ? hexA(st.bg_color, st.bg_opacity) : "transparent",
      padding: st.background ? `${6 * k * 3}px ${10 * k * 3}px` : 0,
      borderRadius: st.background ? 6 * k * 3 : 0,
      boxDecorationBreak: "clone",
      WebkitBoxDecorationBreak: "clone",
    } as React.CSSProperties,
    active: (): React.CSSProperties =>
      st.box_active
        ? { background: st.highlight_color, color: st.text_color, borderRadius: 6 * k * 2, padding: `0 ${6 * k * 2}px` }
        : { color: st.highlight_color, transform: st.pop ? "scale(1.12)" : undefined, textShadow: activeShadow },
    /** words already spoken (karaoke styles keep them lit) */
    past: (): React.CSSProperties => (st.fill_past ? { color: st.highlight_color } : {}),
  };
}

export const FALLBACK_STYLE: CaptionStyle = {
  preset: "bold", font: "Inter", font_size: 84, bold: true, uppercase: true, text_color: "#FFFFFF",
  highlight_color: "#FACC15", outline_color: "#000000", outline: 6, shadow: 0, background: false,
  bg_color: "#000000", bg_opacity: 0, position: "middle", y_offset: 0, words_per_line: 3, pop: true,
  glow: 0, fill_past: false, highlight_outline: "", lowercase: false,
};
