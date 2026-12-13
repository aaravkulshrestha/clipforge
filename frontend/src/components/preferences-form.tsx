"use client";

import clsx from "clsx";
import { motion } from "framer-motion";
import { Check, Lock, ScanFace, Crop, Layers } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { captionCss, FALLBACK_STYLE } from "@/lib/captions";
import { PRESETS } from "@/lib/constants";
import { LOOKS } from "@/lib/effects";
import type { CaptionStyle, Preferences } from "@/lib/types";
import { Label, Segmented, Stepper, Toggle } from "./ui";

export const DEFAULT_PREFS: Preferences = {
  theme: "system", caption_preset: "bold", captions_enabled: true, caption_position: null, caption_uppercase: null,
  words_per_line: null, highlight_color: null, framing: "face", aspect: "9:16", look: "none", clip_length: "30-45", clip_count: 6,
  template_id: null,
};

export const HIGHLIGHTS = ["#FACC15", "#22D3EE", "#A3E635", "#F472B6", "#FB923C", "#A78BFA", "#FFFFFF"];

export const FRAMINGS: { value: Preferences["framing"]; title: string; body: string; icon: React.ElementType }[] = [
  { value: "face", title: "Follow the speaker", body: "AI tracks faces and keeps whoever is talking in frame.", icon: ScanFace },
  { value: "center", title: "Smart crop", body: "AI finds the speaker and holds a steady crop on them, without panning.", icon: Crop },
  { value: "blur", title: "Blur top & bottom", body: "Keeps the whole shot, with a blurred copy filling the space.", icon: Layers },
];

export function usePresets() {
  const [presets, setPresets] = useState<CaptionStyle[]>([]);
  useEffect(() => {
    api<CaptionStyle[]>("/clips/presets").then(setPresets).catch(() => {});
  }, []);
  return presets;
}

/** The caption style a new clip gets for these preferences (mirrors backend caption_style_for). */
export function styleFor(p: Preferences, presets: CaptionStyle[]): CaptionStyle {
  const base = presets.find((x) => x.preset === p.caption_preset) ?? FALLBACK_STYLE;
  const st = { ...base };
  if (p.caption_position) {
    st.position = p.caption_position;
    st.y_offset = p.caption_position === "middle" ? 0 : st.y_offset || 18;
  }
  if (p.caption_uppercase !== null) st.uppercase = p.caption_uppercase;
  if (p.words_per_line) st.words_per_line = p.words_per_line;
  if (p.highlight_color) st.highlight_color = p.highlight_color;
  return st;
}

const SAMPLE = "this is the moment everything changed for us".split(" ");

/** A fake vertical "video" with animated captions in the chosen style. */
export function CaptionPreview({ style, enabled = true, look = "none", height = 300, className }: { style: CaptionStyle; enabled?: boolean; look?: string; height?: number; className?: string }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((x) => (x + 1) % SAMPLE.length), 480);
    return () => clearInterval(t);
  }, []);
  const per = Math.max(1, style.words_per_line || 3);
  const start = Math.floor(i / per) * per;
  const line = SAMPLE.slice(start, start + per);
  const css = captionCss(style, height);
  const filter = LOOKS.find((l) => l.id === look)?.css || undefined;
  return (
    <div className={clsx("relative overflow-hidden rounded-[22px] border border-white/10 bg-black shadow-2xl", className)} style={{ height, width: (height * 9) / 16 }}>
      <div className="absolute inset-0" style={{ filter }}>
        <div className="absolute inset-0 bg-[radial-gradient(120%_70%_at_30%_10%,#f59e0b55,transparent_60%),radial-gradient(120%_80%_at_80%_90%,#7c3aed66,transparent_60%),linear-gradient(180deg,#1b1530,#0b0a12)]" />
        {/* a simple "speaker" silhouette */}
        <div className="absolute left-1/2 top-[34%] size-[26%] -translate-x-1/2 rounded-full bg-gradient-to-b from-[#f2c9a6] to-[#c98f6b] opacity-90" />
        <div className="absolute left-1/2 top-[56%] h-[50%] w-[62%] -translate-x-1/2 rounded-t-[48%] bg-gradient-to-b from-[#3b2f63] to-[#1d1735]" />
      </div>
      {enabled && (
        <div style={css.wrapper}>
          <span style={css.line}>
            {line.map((w, k) => (
              <span key={start + k} style={start + k === i ? { ...css.active(), display: "inline-block", transition: "transform .15s, color .15s" } : { display: "inline-block", transition: "transform .15s, color .15s" }}>
                {w}
                {k < line.length - 1 ? " " : ""}
              </span>
            ))}
          </span>
        </div>
      )}
    </div>
  );
}

/** Little diagram of each framing mode. */
export function FramingArt({ mode, active }: { mode: Preferences["framing"]; active?: boolean }) {
  const person = (
    <>
      <div className="absolute left-1/2 top-[30%] size-[30%] -translate-x-1/2 rounded-full bg-gradient-to-b from-[#f2c9a6] to-[#c98f6b]" />
      <div className="absolute left-1/2 top-[58%] h-[46%] w-[70%] -translate-x-1/2 rounded-t-[48%] bg-gradient-to-b from-[#4c3d80] to-[#241c44]" />
    </>
  );
  const scene = "bg-[linear-gradient(180deg,#2a2148,#130f22)]";
  return (
    <div className="relative mx-auto h-28 w-16 overflow-hidden rounded-xl border border-white/15 bg-black">
      {mode === "blur" ? (
        <>
          <div className={clsx("absolute inset-0 scale-125 opacity-70 blur-[6px]", scene)}>{person}</div>
          <div className={clsx("absolute inset-x-0 top-1/2 h-[34%] -translate-y-1/2 overflow-hidden border-y border-white/25", scene)}>
            <div className="absolute inset-y-0 left-1/2 w-[34%] -translate-x-1/2">{person}</div>
          </div>
        </>
      ) : (
        <div className={clsx("absolute inset-0", scene)}>
          <motion.div className="absolute inset-0" animate={mode === "face" && active ? { x: ["-14%", "14%", "-14%"] } : { x: 0 }} transition={{ duration: 3.2, repeat: Infinity, ease: "easeInOut" }}>
            {person}
            <div className="absolute left-1/2 top-[27%] size-[40%] -translate-x-1/2 rounded-md border-2 border-amber-300/90" />
          </motion.div>
        </div>
      )}
    </div>
  );
}

function Choice({ selected, onClick, children, className, disabled }: { selected: boolean; onClick: () => void; children: React.ReactNode; className?: string; disabled?: boolean }) {
  return (
    <motion.button
      type="button"
      whileHover={disabled ? undefined : { y: -2 }}
      whileTap={disabled ? undefined : { scale: 0.97 }}
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      className={clsx(
        "relative rounded-2xl border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        selected ? "border-accent-2/70 bg-accent-2/10 shadow-[0_0_0_1px_var(--color-accent-2)_inset]" : "border-line bg-inset hover:bg-hover",
        className,
      )}
    >
      {selected && (
        <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} className="absolute right-2 top-2 grid size-5 place-items-center rounded-full bg-accent-2 text-white">
          <Check className="size-3" />
        </motion.span>
      )}
      {children}
    </motion.button>
  );
}

type SetP = <K extends keyof Preferences>(k: K, v: Preferences[K]) => void;

export function CaptionFields({ p, set, presets }: { p: Preferences; set: SetP; presets: CaptionStyle[] }) {
  const st = styleFor(p, presets);
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-4 rounded-2xl border border-line bg-inset px-4 py-3">
        <div>
          <p className="text-sm font-medium">Burn captions into clips</p>
          <p className="text-xs text-muted">You can still turn them off per clip.</p>
        </div>
        <Toggle checked={p.captions_enabled} onChange={(v) => set("captions_enabled", v)} label="Captions on" />
      </div>
      <div>
        <Label>Caption style</Label>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {(presets.length ? presets : [FALLBACK_STYLE]).map((x) => (
            <Choice key={x.preset} selected={p.caption_preset === x.preset} disabled={x.locked} onClick={() => set("caption_preset", x.preset)}>
              <div className="flex h-12 items-center justify-center overflow-hidden rounded-lg bg-[linear-gradient(135deg,#231b3d,#0d0b16)] px-2">
                <span style={{ fontWeight: x.bold ? 800 : 500, textTransform: x.uppercase ? "uppercase" : "none", color: x.text_color, fontSize: 13, textShadow: x.outline ? `0 0 2px ${x.outline_color}, 0 0 2px ${x.outline_color}` : undefined, background: x.background ? x.bg_color : undefined, padding: x.background ? "1px 5px" : 0, borderRadius: 4 }}>
                  Make <span style={x.box_active ? { background: x.highlight_color, borderRadius: 3, padding: "0 3px" } : { color: x.highlight_color }}>it</span> pop
                </span>
              </div>
              <p className="mt-2 flex items-center gap-1 text-[13px] font-medium">
                {x.name ?? x.preset.charAt(0).toUpperCase() + x.preset.slice(1)}
                {x.locked && <Lock className="size-3 text-faint" />}
              </p>
            </Choice>
          ))}
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label>Position</Label>
          <Segmented
            className="w-full"
            value={(p.caption_position ?? "auto") as "auto" | "top" | "middle" | "bottom"}
            onChange={(v) => set("caption_position", v === "auto" ? null : v)}
            options={[{ value: "auto", label: "Auto" }, { value: "top", label: "Top" }, { value: "middle", label: "Middle" }, { value: "bottom", label: "Bottom" }]}
          />
        </div>
        <div>
          <Label>Letter case</Label>
          <Segmented
            className="w-full"
            value={p.caption_uppercase === null ? "auto" : p.caption_uppercase ? "upper" : "normal"}
            onChange={(v) => set("caption_uppercase", v === "auto" ? null : v === "upper")}
            options={[{ value: "auto", label: "Preset" }, { value: "upper", label: "ALL CAPS" }, { value: "normal", label: "Normal" }]}
          />
        </div>
        <div>
          <Label hint={p.words_per_line ? undefined : `preset: ${st.words_per_line}`}>Words on screen</Label>
          <div className="flex items-center gap-2">
            <Stepper value={p.words_per_line ?? st.words_per_line} onChange={(v) => set("words_per_line", v)} min={1} max={8} label="Words per line" />
            {p.words_per_line !== null && <button type="button" className="text-xs text-muted hover:text-fg" onClick={() => set("words_per_line", null)}>Reset</button>}
          </div>
        </div>
        <div>
          <Label>Highlight colour</Label>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => set("highlight_color", null)} className={clsx("h-8 rounded-full border px-3 text-xs transition", p.highlight_color === null ? "border-accent-2 text-fg" : "border-line text-muted hover:text-fg")}>Preset</button>
            {HIGHLIGHTS.map((c) => (
              <motion.button whileHover={{ scale: 1.15 }} whileTap={{ scale: 0.9 }} key={c} type="button" aria-label={`Highlight ${c}`} onClick={() => set("highlight_color", c)}
                className={clsx("size-8 rounded-full border-2 shadow-[inset_0_0_0_1px_rgb(0_0_0/0.15)] transition", p.highlight_color === c ? "border-fg" : "border-line")} style={{ background: c }} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function FramingFields({ p, set }: { p: Preferences; set: SetP }) {
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        {FRAMINGS.map((f) => (
          <Choice key={f.value} selected={p.framing === f.value} onClick={() => set("framing", f.value)} className="p-4">
            <FramingArt mode={f.value} active={p.framing === f.value} />
            <p className="mt-3 flex items-center gap-1.5 text-sm font-semibold"><f.icon className="size-4 text-accent-2" />{f.title}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted">{f.body}</p>
          </Choice>
        ))}
      </div>
      <div>
        <Label>Output shape</Label>
        <Segmented className="w-full sm:w-auto" value={p.aspect} onChange={(v) => set("aspect", v)} options={[{ value: "9:16", label: "9:16 · Shorts" }, { value: "4:5", label: "4:5 · Feed" }, { value: "1:1", label: "1:1 · Square" }]} />
      </div>
    </div>
  );
}

export function StyleFields({ p, set }: { p: Preferences; set: SetP }) {
  return (
    <div className="space-y-5">
      <div>
        <Label>Colour look</Label>
        <div className="grid grid-cols-4 gap-2">
          {LOOKS.map((l) => (
            <Choice key={l.id} selected={p.look === l.id} onClick={() => set("look", l.id)} className="p-2">
              <div className="h-12 rounded-lg bg-[linear-gradient(135deg,#f59e0b,#ef4444_40%,#7c3aed_75%,#0ea5e9)]" style={{ filter: l.css || undefined }} />
              <p className="mt-1.5 text-center text-xs font-medium">{l.label}</p>
            </Choice>
          ))}
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
        <div>
          <Label>Default clip length</Label>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {PRESETS.map((x) => (
              <Choice key={x.value} selected={p.clip_length === x.value} onClick={() => set("clip_length", x.value as Preferences["clip_length"])} className="py-2.5 text-center">
                <p className="text-sm font-semibold">{x.label}</p>
                <p className="text-[11px] text-muted">{x.hint}</p>
              </Choice>
            ))}
          </div>
        </div>
        <div>
          <Label>Clips per video</Label>
          <Stepper value={p.clip_count} onChange={(v) => set("clip_count", v)} min={1} max={12} label="Clips per video" />
        </div>
      </div>
    </div>
  );
}

export function usePrefsDraft(initial: Preferences | undefined) {
  const [p, setP] = useState<Preferences>({ ...DEFAULT_PREFS, ...(initial ?? {}) });
  const set: SetP = (k, v) => setP((x) => ({ ...x, [k]: v }));
  // theme and the default template have their own controls, so they never make the form "dirty"
  const dirty = useMemo(() => {
    const a = { ...DEFAULT_PREFS, ...(initial ?? {}), theme: "system", template_id: null };
    const b = { ...p, theme: "system", template_id: null };
    return (Object.keys(a) as (keyof Preferences)[]).some((k) => a[k] !== b[k]);
  }, [initial, p]);
  return { p, setP, set, dirty };
}
