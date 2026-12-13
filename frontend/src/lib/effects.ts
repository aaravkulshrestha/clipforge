// Mirrors backend/app/pipeline/effects.py for the live preview.
import type { Effects, Look } from "./types";

export const LOOKS: { id: Look; label: string; css: string }[] = [
  { id: "none", label: "Original", css: "" },
  { id: "warm", label: "Warm", css: "sepia(0.18) saturate(1.1)" },
  { id: "cool", label: "Cool", css: "hue-rotate(-8deg) saturate(1.02) brightness(1.02)" },
  { id: "vivid", label: "Vivid", css: "saturate(1.45) contrast(1.08)" },
  { id: "mono", label: "Mono", css: "grayscale(1) contrast(1.06)" },
  { id: "cinematic", label: "Cinematic", css: "contrast(1.14) saturate(0.86) sepia(0.08)" },
  { id: "vintage", label: "Vintage", css: "sepia(0.35) contrast(0.95) saturate(0.9)" },
  { id: "faded", label: "Faded", css: "contrast(0.88) brightness(1.05) saturate(0.78)" },
];

export const DEFAULT_EFFECTS: Effects = { look: "none", brightness: 0, contrast: 1, saturation: 1, speed: 1, fade_in: 0, fade_out: 0, keyframes: [] };

export function effectsCss(e: Effects): string {
  const look = LOOKS.find((l) => l.id === e.look)?.css ?? "";
  // ffmpeg eq brightness is additive (-1..1); CSS brightness is multiplicative
  const adj = `brightness(${(1 + e.brightness).toFixed(3)}) contrast(${e.contrast.toFixed(3)}) saturate(${e.saturation.toFixed(3)})`;
  return `${look} ${adj}`.trim();
}

/** opacity for fades at output-relative time t (seconds) given output duration */
export function fadeOpacity(e: Effects, t: number, outDur: number): number {
  let o = 1;
  if (e.fade_in > 0) o = Math.min(o, Math.max(0, t / Math.min(e.fade_in, outDur / 2)));
  if (e.fade_out > 0) {
    const d = Math.min(e.fade_out, outDur / 2);
    o = Math.min(o, Math.max(0, (outDur - t) / d));
  }
  return Math.max(0, Math.min(1, o));
}

export const isDefaultEffects = (e: Effects) =>
  e.look === "none" && e.brightness === 0 && e.contrast === 1 && e.saturation === 1 && e.speed === 1 && e.fade_in === 0 && e.fade_out === 0 && e.keyframes.length === 0;
