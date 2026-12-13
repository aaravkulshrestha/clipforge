"use client";

import clsx from "clsx";
import {
  AlignCenter, ArrowLeft, Bookmark, Captions, Crop, Diamond, Download, FileText, Gamepad2, Info, Loader2, Lock, Palette, RotateCcw, Save, ScanFace, Scissors, SlidersHorizontal, Sparkles, SplitSquareHorizontal, Trash2, Type, Wand2, X,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ASPECT, LivePreview } from "@/components/editor/preview";
import { Confirm } from "@/components/modal";
import { SaveTemplateDialog, StyleSwatch, TemplateGrid, applyTemplate, templateMatches, useTemplates } from "@/components/templates";
import { useToast } from "@/components/toast";
import { Alert, Badge, Button, Card, Input, Label, Progress, Segmented, Spinner, Textarea, Toggle } from "@/components/ui";
import { api, fmtTime, fmtTimePrecise } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { CAPTION_FONTS, FALLBACK_STYLE, groupWords, retimeLine } from "@/lib/captions";
import { DEFAULT_EFFECTS, LOOKS, isDefaultEffects } from "@/lib/effects";
import type { CaptionStyle, ClipDetail, Effects, StreamLayout, Template, Word } from "@/lib/types";
import { useRouter } from "next/navigation";

type Draft = {
  title: string; caption: string; start_s: number; end_s: number; crop_mode: "face" | "center" | "blur" | "stream"; crop_x: number | null;
  aspect: keyof typeof ASPECT; volume: number; captions_enabled: boolean; caption_style: CaptionStyle; effects: Effects;
  stream_layout: StreamLayout;
};
const pick = (c: ClipDetail): Draft => ({
  title: c.title, caption: c.caption, start_s: c.start_s, end_s: c.end_s, crop_mode: c.crop_mode, crop_x: c.crop_x, aspect: c.aspect,
  volume: c.volume, captions_enabled: c.captions_enabled, caption_style: { ...FALLBACK_STYLE, ...c.caption_style },
  effects: { ...DEFAULT_EFFECTS, ...(c.effects ?? {}), keyframes: [...(c.effects?.keyframes ?? [])] },
  stream_layout: { ...DEFAULT_LAYOUT, ...(c.stream_layout ?? {}) },
});
const DEFAULT_LAYOUT: StreamLayout = { cam: null, split: 0.3, game_x: 0.5, game_fit: "crop", auto: true };
const PAD = 15;
const STYLE_KEYS = [...Object.keys(FALLBACK_STYLE), "box_active"] as (keyof CaptionStyle)[];
/** Only the fields the server stores — so preset metadata (name/locked/premium) never makes the editor look "dirty". */
const cleanStyle = (s: CaptionStyle): CaptionStyle => Object.fromEntries(STYLE_KEYS.filter((k) => s[k] !== undefined).map((k) => [k, s[k]])) as CaptionStyle;
const norm = (d: Draft) => JSON.stringify({ ...d, caption_style: cleanStyle(d.caption_style), start_s: +d.start_s.toFixed(2), end_s: +d.end_s.toFixed(2) });

export default function ClipEditor() {
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const [clip, setClip] = useState<ClipDetail | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [words, setWords] = useState<Word[]>([]);
  const [wordsDirty, setWordsDirty] = useState(false);
  const [presets, setPresets] = useState<CaptionStyle[]>([]);
  const { templates, setTemplates } = useTemplates();
  const [saveTpl, setSaveTpl] = useState(false);
  const defaultTemplateId = useAuth().user?.preferences.template_id ?? null;
  const [view, setView] = useState<"live" | "rendered">("live");
  const [panel, setPanel] = useState<"captions" | "text" | "frame" | "effects" | "details">("captions");
  const [mode, setMode] = useState<"quick" | "advanced">("quick");
  useEffect(() => {
    try {
      const m = localStorage.getItem("cf-editor-mode");
      if (m === "advanced") setMode("advanced");
    } catch {}
  }, []);
  const switchMode = (m: "quick" | "advanced") => {
    setMode(m);
    try {
      localStorage.setItem("cf-editor-mode", m);
    } catch {}
  };
  const [saving, setSaving] = useState<"" | "save" | "render" | "regen" | "split">("");
  const [err, setErr] = useState("");
  const [regen, setRegen] = useState(false);
  const [split, setSplit] = useState(false);
  const [editWord, setEditWord] = useState<number | null>(null);
  const router = useRouter();
  const [playhead, setPlayhead] = useState(0);
  const lastTick = useRef(0);
  const seekRef = useRef<((t: number) => void) | null>(null);

  const loadSeq = useRef(0);
  const load = useCallback(async (reset = true) => {
    const seq = ++loadSeq.current;
    try {
      const c = await api<ClipDetail>(`/clips/${id}`);
      if (seq !== loadSeq.current) return c; // a newer request already applied fresher state
      setClip(c);
      if (reset) {
        setDraft(pick(c));
        setWords(c.words);
        setWordsDirty(false);
        if (!c.has_source && (c.has_captioned || c.has_clean)) setView("rendered");
      }
      return c;
    } catch (e) {
      setErr((e as Error).message);
      return null;
    }
  }, [id]);

  useEffect(() => {
    load();
    api<CaptionStyle[]>("/clips/presets").then(setPresets).catch(() => {});
  }, [load]);

  // poll while rendering
  useEffect(() => {
    if (clip?.status !== "rendering") return;
    let inFlight = false;
    const t = setInterval(async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const c = await load(false);
        if (c && c.status !== "rendering") {
          // the render may have found the facecam: adopt it unless the user has placed one by hand since
          setDraft((d) => (d && d.crop_mode === "stream" && d.stream_layout.auto ? { ...d, stream_layout: { ...DEFAULT_LAYOUT, ...c.stream_layout } } : d));
          if (c.status === "ready") { toast("Clip rendered"); setView("rendered"); }
          else toast(c.error || "Render failed", "bad");
        }
      } finally {
        inFlight = false;
      }
    }, 1500);
    return () => clearInterval(t);
  }, [clip?.status, load, toast]);

  const dirty = useMemo(() => {
    if (!clip || !draft) return false;
    return wordsDirty || norm(pick(clip)) !== norm(draft);
  }, [clip, draft, wordsDirty]);

  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  const onTime = useCallback((t: number) => {
    const now = performance.now();
    if (now - lastTick.current > 120) { lastTick.current = now; setPlayhead(t); }
  }, []);

  if (err && !clip) return <div className="mx-auto max-w-6xl px-5 py-8"><Alert tone="bad">{err}</Alert></div>;
  if (!clip || !draft) return <div className="grid min-h-[60vh] place-items-center"><Spinner /></div>;

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));
  const setStyle = (patch: Partial<CaptionStyle>) => setDraft((d) => (d ? { ...d, caption_style: { ...d.caption_style, ...patch } } : d));
  const pickTemplate = (t: Template) => {
    setDraft((d) => (d ? applyTemplate(d, t) : d));
    toast(`Applied "${t.name}". Save & render to keep it.`);
  };
  const tpl: TplProps = { templates, defaultId: defaultTemplateId, onApply: pickTemplate, onSave: () => setSaveTpl(true) };

  const winStart = Math.max(0, clip.start_s - PAD);
  const winEnd = Math.min(clip.project_duration_s || clip.end_s + PAD, clip.end_s + PAD);

  const setTrim = (st: number, en: number) => {
    st = Math.max(winStart, Math.min(st, en - 3));
    en = Math.min(winEnd, Math.max(en, st + 3));
    const prevStart = draft.start_s;
    const shift = prevStart - st;
    setDraft((d) =>
      d
        ? {
            ...d, start_s: +st.toFixed(2), end_s: +en.toFixed(2),
            effects: { ...d.effects, keyframes: d.effects.keyframes.map(([t, x]) => [+(t + shift).toFixed(3), x] as [number, number]).filter(([t]) => t >= 0 && t <= en - st) },
          }
        : d,
    );
    const rebase = (abs: Word[]) =>
      abs.filter((w) => w.e > st && w.s < en).map((w) => ({ w: w.w, s: +Math.max(0, w.s - st).toFixed(3), e: +(Math.min(en, w.e) - st).toFixed(3) }));
    if (wordsDirty || clip.words_overridden) {
      // keep the user's edited text: shift it to absolute time, then re-base on the new in-point
      setWords(rebase(words.map((w) => ({ ...w, s: w.s + prevStart, e: w.e + prevStart }))));
      setWordsDirty(true);
    } else {
      setWords(rebase(clip.context_words));
      setWordsDirty(false);
    }
  };

  const save = async (andRender: boolean) => {
    setErr("");
    setSaving(andRender ? "render" : "save");
    try {
      const timingChanged = draft.start_s !== clip.start_s || draft.end_s !== clip.end_s;
      const body: Record<string, unknown> = { ...draft, caption_style: cleanStyle(draft.caption_style) };
      if (draft.crop_x === null) body.clear_crop_x = true;
      if (wordsDirty) body.words = words;
      else if (timingChanged) body.reset_words = true;
      await api(`/clips/${clip.id}`, { method: "PATCH", json: body });
      if (andRender) await api(`/clips/${clip.id}/render`, { method: "POST" });
      await load();
      if (andRender) setView("rendered");
      toast(andRender ? "Saved. Rendering your latest edits…" : "Changes saved");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving("");
    }
  };

  const doSplit = async () => {
    setSplit(false);
    setErr("");
    setSaving("split");
    try {
      if (dirty) await api(`/clips/${clip.id}`, { method: "PATCH", json: { ...draft, caption_style: cleanStyle(draft.caption_style), ...(draft.crop_x === null ? { clear_crop_x: true } : {}), ...(wordsDirty ? { words } : {}) } });
      const r = await api<{ left: { id: string }; right: { id: string; title: string } }>(`/clips/${clip.id}/split`, { method: "POST", json: { at_s: +playhead.toFixed(3) } });
      await load();
      toast(`Split done. "${r.right.title}" is a new clip in this project.`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving("");
    }
  };

  const setEffects = (patch: Partial<Effects>) => setDraft((d) => (d ? { ...d, effects: { ...d.effects, ...patch } } : d));
  const relPlayhead = Math.max(0, Math.min(draft.end_s - draft.start_s, playhead - draft.start_s));
  const addKeyframe = () => {
    const t = +relPlayhead.toFixed(2);
    const x = draft.crop_x ?? (draft.effects.keyframes.length ? kfAt(draft.effects.keyframes, t) : 0.5);
    const kfs = [...draft.effects.keyframes.filter(([kt]) => Math.abs(kt - t) > 0.05), [t, x] as [number, number]].sort((a, b) => a[0] - b[0]);
    setEffects({ keyframes: kfs });
    if (draft.crop_mode === "face") set("crop_mode", "center");
  };
  const removeKeyframe = (i: number) => setEffects({ keyframes: draft.effects.keyframes.filter((_, k) => k !== i) });
  const updateKeyframeX = (i: number, x: number) => setEffects({ keyframes: draft.effects.keyframes.map((k, j) => (j === i ? [k[0], x] : k)) });

  // the word under the playhead (index into `words`) so Quick/Advanced panels can highlight it
  const editWordObj = editWord !== null ? words[editWord] : null;
  const commitWord = (text: string) => {
    if (editWord === null) return;
    const t = text.trim();
    if (t && t !== words[editWord].w) {
      setWords(words.map((w, i) => (i === editWord ? { ...w, w: t } : w)));
      setWordsDirty(true);
    }
    setEditWord(null);
  };

  const regenerate = async () => {
    setRegen(false);
    setSaving("regen");
    try {
      // keep everything the user changed (style, look, trim, aspect…) — only the AI-owned parts are redone
      if (dirty) {
        const timingChanged = draft.start_s !== clip.start_s || draft.end_s !== clip.end_s;
        await api(`/clips/${clip.id}`, { method: "PATCH", json: { ...draft, caption_style: cleanStyle(draft.caption_style), ...(timingChanged ? { reset_words: true } : {}) } });
      }
      await api(`/clips/${clip.id}/regenerate`, { method: "POST" });
      await load();
      setView("rendered");
      toast("Redoing AI framing & captions with your current settings");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving("");
    }
  };

  const streamCtx: StreamCtx = {
    clipId: clip.id, src: `/api/projects/${clip.project_id}/source`, hasSource: clip.has_source, playhead,
    onError: (m) => toast(m, "bad"), onInfo: (m) => toast(m),
  };

  const rendering = clip.status === "rendering";
  const splitBlocked = rendering
    ? "Wait for the render to finish"
    : !clip.has_source
      ? "The source video is no longer available"
      : view !== "live"
        ? "Switch to Live preview and place the playhead where you want to cut"
        : relPlayhead < 2 || draft.end_s - draft.start_s - relPlayhead < 2
          ? "Move the playhead at least 2 seconds from either end"
          : "";
  const hasOutput = clip.has_captioned || clip.has_clean;
  const job = clip.latest_job;

  return (
    <div className="mx-auto max-w-[1400px] px-4 py-6 lg:px-8" data-clip-status={clip.status} data-clip-version={clip.version} data-job={clip.latest_job?.status ?? ""}>
      {/* top bar */}
      <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <Link href={`/projects/${clip.project_id}`} className="inline-flex items-center gap-1 text-sm text-muted hover:text-fg"><ArrowLeft className="size-4" /> {clip.project_title}</Link>
          <h1 className="mt-1 line-clamp-1 text-xl font-semibold tracking-tight">{draft.title || `Clip ${clip.idx + 1}`}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {dirty && <Badge tone="warn">Unsaved changes</Badge>}
          {clip.is_demo && <Badge tone="warn">demo transcript</Badge>}
          <Button variant="ghost" size="sm" onClick={() => setRegen(true)} disabled={rendering || !clip.has_source || !!saving} title="Re-run AI framing and rebuild captions from the transcript"><Wand2 className="size-4" /> Redo AI</Button>
          <Button variant="secondary" size="sm" onClick={() => save(false)} loading={saving === "save"} disabled={!dirty || rendering}><Save className="size-4" /> Save</Button>
          <Button size="sm" onClick={() => save(true)} loading={saving === "render"} disabled={rendering || !clip.has_source}><Sparkles className="size-4" /> {dirty ? "Save & render" : "Re-render"}</Button>
        </div>
      </div>
      {err && <Alert tone="bad" className="mb-4" onClose={() => setErr("")}>{err}</Alert>}
      {!clip.has_source && <Alert tone="info" className="mb-4">The source video was deleted by the retention policy, so live preview and re-rendering aren&apos;t available. Re-upload it from the project page to edit.</Alert>}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        {/* preview column */}
        <div className="min-w-0">
          <Card className="p-4">
            <div className="mb-4 flex items-center justify-between gap-3">
              <Segmented value={view} onChange={setView} options={[{ value: "live", label: "Live preview" }, { value: "rendered", label: "Rendered" }]} />
              <span className="text-xs text-faint">
                {view === "live"
                  ? draft.crop_mode === "stream"
                    ? draft.stream_layout.cam ? "Stream layout: facecam on top, gameplay below" : "Stream layout: the facecam is found when you render"
                    : draft.crop_mode !== "blur" && draft.crop_x === null && !draft.effects.keyframes.length
                    ? draft.crop_mode === clip.crop_mode && clip.crop_path
                      ? draft.crop_mode === "face" ? "Following the face track from the last render" : "Smart crop framing from the last render"
                      : draft.crop_mode === "face" ? "Face tracking is applied when you render" : "Smart crop finds the speaker when you render"
                    : "Preview of your edits"
                  : clip.rendered_at ? `${clip.output_width}×${clip.output_height}` : ""}
              </span>
            </div>
            {view === "live" ? (
              clip.has_source ? (
                <LivePreview
                  src={`/api/projects/${clip.project_id}/source`} start={draft.start_s} end={draft.end_s} srcW={clip.source_width} srcH={clip.source_height}
                  aspect={draft.aspect} cropMode={draft.crop_mode} cropX={draft.crop_x} cropPath={draft.crop_mode === clip.crop_mode ? clip.crop_path : null} words={words} style={draft.caption_style}
                  captionsOn={draft.captions_enabled} volume={draft.volume} onTime={onTime} seekRef={seekRef}
                  effects={draft.effects} onWordClick={(i) => setEditWord(i)} activeWordIndex={editWord}
                  streamLayout={draft.crop_mode === "stream" ? draft.stream_layout : null}
                />
              ) : (
                <div className="grid aspect-[9/16] max-h-[68dvh] place-items-center text-sm text-muted">Source not available</div>
              )
            ) : rendering ? (
              <div className="mx-auto grid aspect-[9/16] max-h-[68dvh] w-full max-w-[calc(68dvh*9/16)] place-items-center rounded-xl bg-surface-2 p-6 text-center">
                <div className="w-full">
                  <Loader2 className="mx-auto size-6 animate-spin text-accent" />
                  <p className="mt-3 text-sm">{job?.message || "Rendering"}</p>
                  <Progress value={job?.progress ?? 5} className="mt-3" />
                </div>
              </div>
            ) : hasOutput ? (
              <video key={clip.version} src={`/api/clips/${clip.id}/file?v=${clip.version}`} controls playsInline className="mx-auto max-h-[68dvh] rounded-xl bg-black" />
            ) : (
              <div className="grid aspect-[9/16] max-h-[68dvh] place-items-center text-sm text-muted">{clip.error ? <span className="px-6 text-bad">{clip.error}</span> : "Not rendered yet"}</div>
            )}
          </Card>

          {editWordObj && (
            <div className="glass-strong mt-3 flex items-center gap-2 rounded-full p-1.5 pl-4">
              <span className="text-xs text-muted">Edit word</span>
              <input
                autoFocus
                defaultValue={editWordObj.w}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitWord((e.target as HTMLInputElement).value);
                  if (e.key === "Escape") setEditWord(null);
                }}
                onBlur={(e) => commitWord(e.target.value)}
                className="h-9 flex-1 rounded-full bg-inset px-3 text-sm outline-none"
                aria-label="Edit caption word"
              />
              <span className="tabular hidden font-mono text-[11px] text-faint sm:block">{editWordObj.s.toFixed(1)}s</span>
              <button onClick={() => setEditWord(null)} className="grid size-9 place-items-center rounded-full text-muted hover:bg-active" aria-label="Cancel"><X className="size-4" /></button>
            </div>
          )}

          {/* trim + tools */}
          <Card className="mt-4 p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-semibold"><Scissors className="size-4 text-accent" /> Timeline</h2>
              <span className="tabular font-mono text-xs text-muted">{fmtTimePrecise(draft.start_s)} → {fmtTimePrecise(draft.end_s)} · {(draft.end_s - draft.start_s).toFixed(1)}s</span>
            </div>
            <TrimBar winStart={winStart} winEnd={winEnd} start={draft.start_s} end={draft.end_s} playhead={playhead} words={clip.context_words} onChange={setTrim} onSeek={(t) => { setView("live"); seekRef.current?.(t); }} keyframes={draft.effects.keyframes} onKeyframeClick={(t) => { setView("live"); seekRef.current?.(draft.start_s + t); }} />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => setTrim(playhead, draft.end_s)} disabled={view !== "live"}>Set start to playhead</Button>
              <Button variant="secondary" size="sm" onClick={() => setTrim(draft.start_s, playhead)} disabled={view !== "live"}>Set end to playhead</Button>
              <Button variant="ghost" size="sm" onClick={() => setTrim(clip.start_s, clip.end_s)} disabled={draft.start_s === clip.start_s && draft.end_s === clip.end_s}><RotateCcw className="size-3.5" /> Reset</Button>
              <span className="mx-1 hidden h-5 w-px bg-line sm:block" />
              <Button variant="secondary" size="sm" onClick={() => setSplit(true)} disabled={!!splitBlocked} title={splitBlocked || "Split this clip into two at the playhead"}>
                <SplitSquareHorizontal className="size-3.5" /> Split at playhead
              </Button>
              <Button variant="secondary" size="sm" onClick={addKeyframe} disabled={view !== "live" || draft.crop_mode === "blur" || draft.crop_mode === "stream" || clip.source_width / Math.max(1, clip.source_height) <= ASPECT[draft.aspect] + 0.01} title="Pin the framing position at this moment">
                <Diamond className="size-3.5" /> Add keyframe
              </Button>
              <span className="ml-auto text-[11px] text-faint">Drag the handles · click the bar to seek · you can extend up to {PAD}s past the saved trim each time you save.</span>
            </div>
            {draft.effects.keyframes.length > 0 && (
              <div className="mt-3 rounded-xl border border-line bg-inset p-3">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-medium"><Diamond className="size-3.5 text-accent-2" /> Framing keyframes · the crop pans smoothly between them</span>
                  <button onClick={() => setEffects({ keyframes: [] })} className="text-faint hover:text-fg">Clear all</button>
                </div>
                <div className="space-y-1.5">
                  {draft.effects.keyframes.map(([t, x], i) => (
                    <div key={`${t}-${i}`} className="flex items-center gap-3 text-xs">
                      <button onClick={() => { setView("live"); seekRef.current?.(draft.start_s + t); }} className="tabular w-12 shrink-0 text-left font-mono text-faint hover:text-accent-2">{t.toFixed(1)}s</button>
                      <input type="range" min={0} max={1} step={0.005} value={x} onChange={(e) => updateKeyframeX(i, +e.target.value)} className="flex-1" aria-label={`Framing at ${t.toFixed(1)}s`} />
                      <span className="tabular w-10 text-right text-faint">{Math.round(x * 100)}%</span>
                      <button onClick={() => removeKeyframe(i)} className="text-faint hover:text-bad" aria-label="Remove keyframe"><Trash2 className="size-3.5" /></button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Card>
        </div>

        {/* side panel */}
        <div className="min-w-0">
          <div className="mb-3 flex items-center justify-between">
            <Segmented value={mode} onChange={switchMode} options={[{ value: "quick", label: "Quick edit" }, { value: "advanced", label: "Advanced" }]} />
            <span className="text-xs text-faint">{mode === "quick" ? "The essentials" : "Every control"}</span>
          </div>
          {mode === "quick" ? (
            <Card className="p-4">
              <QuickPanel d={draft} set={set} setStyle={setStyle} presets={presets} srcW={clip.source_width} srcH={clip.source_height} onAdvanced={(p) => { setPanel(p); switchMode("advanced"); }} e={draft.effects} setEffects={setEffects} tpl={tpl} stream={streamCtx} />
            </Card>
          ) : (
          <Card className="overflow-hidden">
            <div className="grid grid-cols-5 border-b border-line">
              {([["captions", Captions, "Style"], ["text", Type, "Text"], ["frame", Crop, "Frame"], ["effects", Palette, "Effects"], ["details", FileText, "Details"]] as const).map(([k, Icon, label]) => (
                <button key={k} onClick={() => setPanel(k)} className={clsx("flex flex-col items-center gap-1 border-b-2 py-2.5 text-xs font-medium transition-colors", panel === k ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg")}>
                  <Icon className="size-4" /> {label}
                </button>
              ))}
            </div>
            <div className="max-h-[calc(100dvh-220px)] overflow-auto p-4">
              {panel === "captions" && <StylePanel d={draft} presets={presets} set={set} setStyle={setStyle} tpl={tpl} />}
              {panel === "text" && <TextPanel words={words} perLine={draft.caption_style.words_per_line} dirty={wordsDirty} overridden={clip.words_overridden} activeIndex={editWord} onPickWord={(i) => { setEditWord(i); setView("live"); seekRef.current?.(draft.start_s + words[i].s); }} onChange={(w) => { setWords(w); setWordsDirty(true); }} onReset={() => { setWords(clip.context_words.filter((w) => w.e > draft.start_s && w.s < draft.end_s).map((w) => ({ w: w.w, s: +Math.max(0, w.s - draft.start_s).toFixed(3), e: +(Math.min(draft.end_s, w.e) - draft.start_s).toFixed(3) }))); setWordsDirty(true); }} onSeek={(rel) => { setView("live"); seekRef.current?.(draft.start_s + rel); }} />}
              {panel === "frame" && <FramePanel d={draft} set={set} srcW={clip.source_width} srcH={clip.source_height} stream={streamCtx} />}
              {panel === "effects" && <EffectsPanel e={draft.effects} setEffects={setEffects} />}
              {panel === "details" && <DetailsPanel d={draft} set={set} clip={clip} />}
            </div>
          </Card>
          )}

          <Card className="mt-4 p-4">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold"><Download className="size-4 text-accent" /> Export</h2>
            {hasOutput && !rendering ? (
              <div className="space-y-2">
                {clip.has_captioned && <Button href={`/api/clips/${clip.id}/file?variant=captioned&download=true&v=${clip.version}`} className="w-full justify-between"><span>MP4 with captions</span><span className="text-xs opacity-75">{clip.output_width}×{clip.output_height}</span></Button>}
                {clip.has_clean && <Button href={`/api/clips/${clip.id}/file?variant=clean&download=true&v=${clip.version}`} variant="secondary" className="w-full justify-between"><span>Clean MP4 (no captions)</span><span className="text-xs text-faint">{clip.output_width}×{clip.output_height}</span></Button>}
                <Button href={`/api/clips/${clip.id}/captions.srt`} variant="ghost" className="w-full justify-between"><span>Captions (.srt)</span><span className="text-xs text-faint">for uploading separately</span></Button>
                {dirty && <p className="pt-1 text-xs text-warn">These files don&apos;t include your unsaved changes yet. Save & render first.</p>}
              </div>
            ) : (
              <p className="text-sm text-muted">{rendering ? "Rendering… downloads will appear here." : "Render the clip to download it."}</p>
            )}
          </Card>
        </div>
      </div>

      <Confirm open={split} onClose={() => setSplit(false)} onConfirm={doSplit} title="Split this clip?" confirmLabel="Split" busy={saving === "split"}>
        Cuts the clip at <strong className="text-fg">{fmtTimePrecise(relPlayhead)}</strong> into two clips. Both keep your captions, style and effects and are re-rendered. {dirty && "Your unsaved changes are saved first."}
      </Confirm>
      <SaveTemplateDialog open={saveTpl} onClose={() => setSaveTpl(false)} look={draft}
        onSaved={(t) => { setTemplates((xs) => [t, ...(xs ?? [])]); toast(`Saved template "${t.name}"`); }} />
      <Confirm open={regen} onClose={() => setRegen(false)} onConfirm={regenerate} title="Redo AI framing & captions?" confirmLabel="Redo & render">
        Re-runs AI framing (face tracking or smart crop) and rebuilds the caption words from the transcript, then renders. Your caption style, look, effects, aspect, trim and framing mode are kept{dirty ? " (your unsaved changes are saved first)" : ""}. Only manual crop positions, keyframes and edited caption words are reset, so a fixed crop goes back to Smart crop. To render exactly what you see, use <strong className="text-fg">{dirty ? "Save & render" : "Re-render"}</strong> instead.
      </Confirm>
    </div>
  );
}

/* ------------------------------------------------------------------ trim bar */

function TrimBar({ winStart, winEnd, start, end, playhead, words, onChange, onSeek, keyframes = [], onKeyframeClick }: {
  winStart: number; winEnd: number; start: number; end: number; playhead: number; words: Word[];
  onChange: (s: number, e: number) => void; onSeek: (t: number) => void; keyframes?: [number, number][]; onKeyframeClick?: (relT: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const span = Math.max(1, winEnd - winStart);
  const pct = (t: number) => ((t - winStart) / span) * 100;
  const toTime = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    return winStart + Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * span;
  };
  const drag = (which: "s" | "e") => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const move = (ev: PointerEvent) => {
      const t = toTime(ev.clientX);
      if (which === "s") onChange(t, end);
      else onChange(start, t);
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const key = (which: "s" | "e") => (e: React.KeyboardEvent) => {
    const d = e.shiftKey ? 1 : 0.1;
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const delta = e.key === "ArrowLeft" ? -d : d;
    if (which === "s") onChange(start + delta, end);
    else onChange(start, end + delta);
  };
  return (
    <div>
      <div ref={ref} onClick={(e) => onSeek(Math.max(start, Math.min(end, toTime(e.clientX))))} className="relative h-14 cursor-pointer select-none overflow-hidden rounded-lg bg-surface-2">
        {/* word density */}
        {words.map((w, i) => (
          <span key={i} className="absolute bottom-2 top-2 rounded-[1px] bg-faint/40" style={{ left: `${pct(w.s)}%`, width: `max(1px, ${((w.e - w.s) / span) * 100 * 0.8}%)` }} />
        ))}
        <div className="absolute inset-y-0 bg-black/45" style={{ left: 0, width: `${pct(start)}%` }} />
        <div className="absolute inset-y-0 bg-black/45" style={{ left: `${pct(end)}%`, right: 0 }} />
        <div className="absolute inset-y-0 border-y-2 border-accent" style={{ left: `${pct(start)}%`, width: `${pct(end) - pct(start)}%` }} />
        {keyframes.map(([t], i) => (
          <button key={i} onClick={(e) => { e.stopPropagation(); onKeyframeClick?.(t); }} className="absolute top-0.5 z-10 size-3 -translate-x-1/2 rotate-45 rounded-[2px] border border-white/70 bg-accent-2 shadow" style={{ left: `${pct(start + t)}%` }} aria-label={`Keyframe at ${t.toFixed(1)}s`} title={`Keyframe ${t.toFixed(1)}s`} />
        ))}
        {playhead >= winStart && playhead <= winEnd && <div className="pointer-events-none absolute inset-y-0 w-px bg-fg" style={{ left: `${pct(playhead)}%` }} />}
        {(["s", "e"] as const).map((k) => (
          <div
            key={k}
            role="slider"
            tabIndex={0}
            aria-label={k === "s" ? "Clip start" : "Clip end"}
            aria-valuenow={k === "s" ? start : end}
            aria-valuemin={winStart}
            aria-valuemax={winEnd}
            onPointerDown={drag(k)}
            onKeyDown={key(k)}
            onClick={(e) => e.stopPropagation()}
            className="absolute inset-y-0 z-10 flex w-3 -translate-x-1/2 cursor-ew-resize items-center justify-center rounded-sm bg-accent"
            style={{ left: `${pct(k === "s" ? start : end)}%` }}
          >
            <span className="h-5 w-0.5 rounded bg-white/80" />
          </div>
        ))}
      </div>
      <div className="tabular mt-1.5 flex justify-between font-mono text-[10px] text-faint">
        <span>{fmtTime(winStart)}</span>
        <span>{fmtTime((winStart + winEnd) / 2)}</span>
        <span>{fmtTime(winEnd)}</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ quick edit */

const QUICK_PRESETS = ["bold", "vice", "karaoke", "comic", "gamer", "minimal"];

const PRESET_LABELS: Record<string, string> = { vice: "Vice · GTA 6", lowkey: "Lowkey" };
const presetLabel = (p: string) => PRESET_LABELS[p] ?? p.charAt(0).toUpperCase() + p.slice(1);

type TplProps = { templates: Template[] | null; defaultId: string | null; onApply: (t: Template) => void; onSave: () => void };

/** "My templates" block: saved looks to apply, plus saving the current one. */
function MyTemplates({ d, tpl, limit }: { d: Draft; tpl: TplProps; limit?: number }) {
  const list = tpl.templates ?? [];
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <Label>My templates</Label>
        <button type="button" onClick={tpl.onSave} className="flex items-center gap-1 text-xs font-medium text-accent-2 hover:underline"><Bookmark className="size-3.5" /> Save as template</button>
      </div>
      {tpl.templates === null ? <div className="skeleton h-14 rounded-xl" /> : list.length ? (
        <TemplateGrid templates={limit ? list.slice(0, limit) : list} active={(t) => templateMatches(t, d)} onApply={tpl.onApply} defaultId={tpl.defaultId} />
      ) : (
        <p className="rounded-xl border border-dashed border-line px-3 py-2.5 text-xs text-muted">Style this clip the way you like, then save it as a template to reuse on other clips and whole projects.</p>
      )}
    </div>
  );
}

function QuickPanel({ d, set, setStyle, presets, srcW, srcH, onAdvanced, e, setEffects, tpl, stream }: {
  d: Draft; set: <K extends keyof Draft>(k: K, v: Draft[K]) => void; setStyle: (p: Partial<CaptionStyle>) => void; presets: CaptionStyle[];
  srcW: number; srcH: number; onAdvanced: (p: "captions" | "text" | "frame" | "effects" | "details") => void; e: Effects; setEffects: (p: Partial<Effects>) => void;
  tpl: TplProps; stream: StreamCtx;
}) {
  const st = d.caption_style;
  const shown = presets.filter((p) => QUICK_PRESETS.includes(p.preset) && !p.locked);
  const canPan = srcW / Math.max(1, srcH) > ASPECT[d.aspect] + 0.01;
  return (
    <div className="space-y-6">
      <div>
        <Label htmlFor="qt">Clip title</Label>
        <Input id="qt" value={d.title} onChange={(e) => set("title", e.target.value)} maxLength={200} placeholder="Give this clip a name" />
      </div>

      <MyTemplates d={d} tpl={tpl} limit={4} />

      <div>
        <div className="mb-2 flex items-center justify-between">
          <Label>Captions</Label>
          <Toggle checked={d.captions_enabled} onChange={(v) => set("captions_enabled", v)} label="Captions on or off" />
        </div>
        <div className={clsx("grid grid-cols-3 gap-2", !d.captions_enabled && "pointer-events-none opacity-40")}>
          {shown.map((p) => (
            <button key={p.preset} type="button" onClick={() => set("caption_style", cleanStyle({ ...p }))}
              className={clsx("rounded-xl border p-2 text-left transition-colors", st.preset === p.preset ? "border-accent bg-accent-soft" : "border-line bg-inset hover:border-line-strong")}>
              <StyleSwatch style={p} />
              <span className="mt-1.5 block text-[11px] font-medium">{presetLabel(p.preset)}</span>
            </button>
          ))}
        </div>
        <div className={clsx("mt-3", !d.captions_enabled && "pointer-events-none opacity-40")}>
          <Row label="Caption size" hint={`${st.font_size}px`}><input type="range" min={36} max={130} value={st.font_size} onChange={(e) => setStyle({ font_size: +e.target.value })} className="w-32" aria-label="Caption size" /></Row>
          <Row label="Position">
            <Segmented value={st.position} onChange={(v) => setStyle({ position: v, y_offset: v === "middle" ? 0 : st.y_offset || 18 })} options={[{ value: "top", label: "Top" }, { value: "middle", label: "Mid" }, { value: "bottom", label: "Low" }]} />
          </Row>
        </div>
      </div>

      {d.crop_mode === "stream" ? (
        <div>
          <div className="mb-2 flex items-center justify-between">
            <Label>Stream layout</Label>
            <button type="button" onClick={() => onAdvanced("frame")} className="text-xs font-medium text-accent-2 hover:underline">Adjust the facecam box</button>
          </div>
          <StreamControls d={d} set={set} srcW={srcW} srcH={srcH} stream={stream} compact />
        </div>
      ) : (
      <div>
        <Label>Shape</Label>
        <Segmented className="w-full" value={d.aspect} onChange={(v) => set("aspect", v)} options={[{ value: "9:16", label: "9:16 Shorts" }, { value: "4:5", label: "4:5 Feed" }, { value: "1:1", label: "Square" }]} />
        {canPan && d.crop_mode !== "blur" && (
          <div className="mt-3">
            <Row label="Framing" hint={d.crop_x !== null ? `${Math.round(d.crop_x * 100)}% from left` : d.crop_mode === "center" ? "smart crop" : "follows the speaker"}>
              <input type="range" min={0} max={1} step={0.005} value={d.crop_x ?? 0.5} onChange={(e) => { set("crop_x", +e.target.value); if (d.crop_mode === "face") set("crop_mode", "center"); }} className="w-32" aria-label="Horizontal framing" />
            </Row>
            {d.crop_x !== null && <button type="button" onClick={() => { set("crop_x", null); set("crop_mode", "face"); }} className="text-xs text-accent-2 hover:underline">Back to auto (follow the speaker)</button>}
          </div>
        )}
      </div>
      )}

      <div>
        <Label>Look</Label>
        <LooksGrid e={e} setEffects={setEffects} compact />
      </div>

      <div>
        <Label>Speed</Label>
        <SpeedPicker e={e} setEffects={setEffects} />
      </div>

      <div>
        <Row label="Volume" hint={`${Math.round(d.volume * 100)}%`}>
          <input type="range" min={0} max={2} step={0.05} value={d.volume} onChange={(e) => set("volume", +e.target.value)} className="w-32" aria-label="Volume" />
        </Row>
      </div>

      <div className="rounded-xl border border-line bg-inset p-3 text-xs text-muted">
        Need more? <button type="button" onClick={() => onAdvanced("text")} className="text-accent-2 hover:underline">Fix caption words</button>,{" "}
        <button type="button" onClick={() => onAdvanced("captions")} className="text-accent-2 hover:underline">colours & outline</button> or{" "}
        <button type="button" onClick={() => onAdvanced("frame")} className="text-accent-2 hover:underline">blurred background</button> and{" "}
        <button type="button" onClick={() => onAdvanced("effects")} className="text-accent-2 hover:underline">brightness, fades & fine speed</button> are in Advanced. Split and keyframes live under the timeline.
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ effects */

function kfAt(kfs: [number, number][], t: number): number {
  if (!kfs.length) return 0.5;
  if (t <= kfs[0][0]) return kfs[0][1];
  for (let i = 0; i < kfs.length - 1; i++) {
    const [t0, x0] = kfs[i];
    const [t1, x1] = kfs[i + 1];
    if (t >= t0 && t <= t1) return x0 + ((x1 - x0) * (t - t0)) / Math.max(1e-3, t1 - t0);
  }
  return kfs[kfs.length - 1][1];
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

function LooksGrid({ e, setEffects, compact }: { e: Effects; setEffects: (p: Partial<Effects>) => void; compact?: boolean }) {
  return (
    <div className={clsx("grid gap-2", compact ? "grid-cols-4" : "grid-cols-4")}>
      {LOOKS.map((l) => (
        <button key={l.id} type="button" onClick={() => setEffects({ look: l.id })} className={clsx("rounded-xl border p-1.5 text-left transition-colors", e.look === l.id ? "border-accent bg-accent-soft" : "border-line bg-inset hover:border-line-strong")} title={l.label}>
          <span className="block aspect-[4/3] w-full overflow-hidden rounded-lg" style={{ filter: l.css || undefined, background: "linear-gradient(135deg,#f59e4b 0%,#e85d75 35%,#7c3aed 70%,#22d3ee 100%)" }} />
          <span className="mt-1 block truncate text-center text-[10px] font-medium">{l.label}</span>
        </button>
      ))}
    </div>
  );
}

function SpeedPicker({ e, setEffects }: { e: Effects; setEffects: (p: Partial<Effects>) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {SPEEDS.map((sp) => (
        <button key={sp} type="button" onClick={() => setEffects({ speed: sp })} className={clsx("rounded-full border px-3 py-1 text-xs font-medium transition-colors", e.speed === sp ? "border-accent bg-accent-soft text-fg" : "border-line text-muted hover:text-fg")}>
          {sp}×
        </button>
      ))}
    </div>
  );
}

function EffectsPanel({ e, setEffects }: { e: Effects; setEffects: (p: Partial<Effects>) => void }) {
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <Label>Look</Label>
        {!isDefaultEffects(e) && <button onClick={() => setEffects({ ...DEFAULT_EFFECTS, keyframes: e.keyframes })} className="text-xs text-faint hover:text-fg">Reset effects</button>}
      </div>
      <LooksGrid e={e} setEffects={setEffects} />
      <div className="space-y-1 border-t border-line pt-4">
        <Row label="Brightness" hint={`${e.brightness > 0 ? "+" : ""}${Math.round(e.brightness * 100)}`}><input type="range" min={-0.3} max={0.3} step={0.01} value={e.brightness} onChange={(ev) => setEffects({ brightness: +ev.target.value })} className="w-32" aria-label="Brightness" /></Row>
        <Row label="Contrast" hint={`${Math.round(e.contrast * 100)}%`}><input type="range" min={0.6} max={1.6} step={0.01} value={e.contrast} onChange={(ev) => setEffects({ contrast: +ev.target.value })} className="w-32" aria-label="Contrast" /></Row>
        <Row label="Saturation" hint={`${Math.round(e.saturation * 100)}%`}><input type="range" min={0} max={2} step={0.01} value={e.saturation} onChange={(ev) => setEffects({ saturation: +ev.target.value })} className="w-32" aria-label="Saturation" /></Row>
      </div>
      <div className="border-t border-line pt-4">
        <Label hint="audio pitch is preserved">Speed</Label>
        <SpeedPicker e={e} setEffects={setEffects} />
        <input type="range" min={0.5} max={2} step={0.05} value={e.speed} onChange={(ev) => setEffects({ speed: +ev.target.value })} className="mt-2 w-full" aria-label="Speed" />
      </div>
      <div className="space-y-1 border-t border-line pt-4">
        <Row label="Fade in" hint={`${e.fade_in.toFixed(1)}s`}><input type="range" min={0} max={3} step={0.1} value={e.fade_in} onChange={(ev) => setEffects({ fade_in: +ev.target.value })} className="w-32" aria-label="Fade in" /></Row>
        <Row label="Fade out" hint={`${e.fade_out.toFixed(1)}s`}><input type="range" min={0} max={3} step={0.1} value={e.fade_out} onChange={(ev) => setEffects({ fade_out: +ev.target.value })} className="w-32" aria-label="Fade out" /></Row>
      </div>
      <p className="text-[11px] leading-relaxed text-faint">Framing keyframes are set from the timeline (“Add keyframe” at the playhead). Everything here is applied in the final render; the preview is an approximation.</p>
    </div>
  );
}

/* ------------------------------------------------------------------ panels */

function Row({ label, children, hint }: { label: string; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-1.5">
      <span className="text-[13px] text-fg/85">{label}{hint !== undefined && <span className="ml-1.5 text-xs text-faint">{hint}</span>}</span>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

function ColorInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <label className="flex items-center gap-2 rounded-md border border-line bg-surface px-1.5 py-1">
      <input type="color" value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} className="size-5 cursor-pointer rounded border-0 bg-transparent p-0" aria-label={label} />
      <span className="font-mono text-[11px] text-muted">{value.toUpperCase()}</span>
    </label>
  );
}

function StylePanel({ d, presets, set, setStyle, tpl }: { d: Draft; presets: CaptionStyle[]; set: <K extends keyof Draft>(k: K, v: Draft[K]) => void; setStyle: (p: Partial<CaptionStyle>) => void; tpl: TplProps }) {
  const st = d.caption_style;
  return (
    <div>
      <div className="mb-5 border-b border-line pb-5"><MyTemplates d={d} tpl={tpl} /></div>
      <Row label="Burn in captions"><Toggle checked={d.captions_enabled} onChange={(v) => set("captions_enabled", v)} label="Burn in captions" /></Row>
      <div className={clsx(!d.captions_enabled && "pointer-events-none opacity-40")}>
        <Label>Template</Label>
        <div className="grid grid-cols-3 gap-2">
          {presets.map((p) => (
            <button
              key={p.preset}
              onClick={() => !p.locked && set("caption_style", cleanStyle({ ...p }))}
              disabled={p.locked}
              title={p.locked ? "Not included in the free plan" : undefined}
              className={clsx("relative overflow-hidden rounded-lg border p-2 text-left transition-colors", st.preset === p.preset ? "border-accent bg-accent-soft" : "border-line bg-surface hover:border-line-strong", p.locked && "opacity-50")}
            >
              <StyleSwatch style={p} className="rounded" />
              <span className="mt-1.5 flex items-center justify-between text-[11px] font-medium">{presetLabel(p.preset)}{p.locked && <Lock className="size-3 text-faint" />}</span>
            </button>
          ))}
        </div>

        <div className="mt-5 space-y-1 border-t border-line pt-4">
          <Row label="Font">
            <select value={st.font} onChange={(e) => setStyle({ font: e.target.value, bold: e.target.value === "Inter" || e.target.value === "Mukta" ? st.bold : false })}
              className="h-8 rounded-md border border-line bg-surface px-2 text-sm" aria-label="Caption font">
              {CAPTION_FONTS.map((f) => <option key={f} value={f} style={{ fontFamily: f }}>{f}</option>)}
            </select>
          </Row>
          <Row label="Font size" hint={`${st.font_size}px`}><input type="range" min={36} max={130} value={st.font_size} onChange={(e) => setStyle({ font_size: +e.target.value })} className="w-32" /></Row>
          <Row label="Words per line" hint={st.words_per_line}><input type="range" min={1} max={8} value={st.words_per_line} onChange={(e) => setStyle({ words_per_line: +e.target.value })} className="w-32" /></Row>
          <Row label="Bold"><Toggle checked={st.bold} onChange={(v) => setStyle({ bold: v })} label="Bold" /></Row>
          <Row label="Uppercase"><Toggle checked={st.uppercase} onChange={(v) => setStyle({ uppercase: v })} label="Uppercase" /></Row>
          <Row label="Pop active word"><Toggle checked={st.pop} onChange={(v) => setStyle({ pop: v })} label="Pop active word" /></Row>
          <Row label="Box active word"><Toggle checked={!!st.box_active} onChange={(v) => setStyle({ box_active: v })} label="Box active word" /></Row>
          <Row label="Karaoke fill" hint="spoken words stay lit"><Toggle checked={!!st.fill_past} onChange={(v) => setStyle({ fill_past: v })} label="Karaoke fill" /></Row>
          <Row label="Lowercase"><Toggle checked={!!st.lowercase} onChange={(v) => setStyle({ lowercase: v, uppercase: v ? false : st.uppercase })} label="Lowercase" /></Row>
          <Row label="Glow" hint={st.glow ? String(st.glow) : "off"}><input type="range" min={0} max={10} value={st.glow ?? 0} onChange={(e) => setStyle({ glow: +e.target.value })} className="w-32" aria-label="Glow" /></Row>
        </div>
        <div className="mt-3 space-y-1 border-t border-line pt-4">
          <Row label="Text"><ColorInput value={st.text_color} onChange={(v) => setStyle({ text_color: v })} label="Text colour" /></Row>
          <Row label="Active word"><ColorInput value={st.highlight_color} onChange={(v) => setStyle({ highlight_color: v })} label="Highlight colour" /></Row>
          <Row label="Active word outline" hint={st.highlight_outline ? undefined : "same as text"}>
            <Toggle checked={!!st.highlight_outline} onChange={(v) => setStyle({ highlight_outline: v ? "#FF2E88" : "" })} label="Two-tone outline on the active word" />
            {!!st.highlight_outline && <ColorInput value={st.highlight_outline} onChange={(v) => setStyle({ highlight_outline: v })} label="Active word outline colour" />}
          </Row>
          <Row label="Outline" hint={st.outline}><input type="range" min={0} max={12} value={st.outline} onChange={(e) => setStyle({ outline: +e.target.value })} className="w-24" /><ColorInput value={st.outline_color} onChange={(v) => setStyle({ outline_color: v })} label="Outline colour" /></Row>
          <Row label="Background box"><Toggle checked={st.background} onChange={(v) => setStyle({ background: v, bg_opacity: v && !st.bg_opacity ? 0.75 : st.bg_opacity })} label="Background box" /></Row>
          {st.background && (
            <Row label="Box" hint={`${Math.round(st.bg_opacity * 100)}%`}><input type="range" min={0.1} max={1} step={0.05} value={st.bg_opacity} onChange={(e) => setStyle({ bg_opacity: +e.target.value })} className="w-24" /><ColorInput value={st.bg_color} onChange={(v) => setStyle({ bg_color: v })} label="Box colour" /></Row>
          )}
        </div>
        <div className="mt-3 space-y-2 border-t border-line pt-4">
          <Label>Position</Label>
          <Segmented className="w-full" value={st.position} onChange={(v) => setStyle({ position: v, y_offset: v === "middle" ? 0 : st.y_offset || 18 })} options={[{ value: "top", label: "Top" }, { value: "middle", label: "Middle" }, { value: "bottom", label: "Bottom" }]} />
          <Row label={st.position === "middle" ? "Vertical shift" : "Distance from edge"} hint={`${st.y_offset}%`}>
            <input type="range" min={st.position === "middle" ? -30 : 0} max={st.position === "middle" ? 30 : 45} value={st.y_offset} onChange={(e) => setStyle({ y_offset: +e.target.value })} className="w-32" />
          </Row>
        </div>
      </div>
    </div>
  );
}

const FILLERS = /^(um+|uh+|erm+|ah+|hmm+|like,|you know,?)$/i;

function TextPanel({ words, perLine, dirty, overridden, onChange, onReset, onSeek, activeIndex, onPickWord }: {
  words: Word[]; perLine: number; dirty: boolean; overridden: boolean; onChange: (w: Word[]) => void; onReset: () => void; onSeek: (rel: number) => void;
  activeIndex: number | null; onPickWord: (i: number) => void;
}) {
  const groups = useMemo(() => groupWords(words, Math.max(1, perLine)), [words, perLine]);
  const [find, setFind] = useState("");
  const [replace, setReplace] = useState("");
  const [view, setView] = useState<"lines" | "words">("lines");
  const update = (gi: number, text: string) => {
    const next = groups.flatMap((g, i) => (i === gi ? retimeLine(g, text) : g));
    onChange(next);
  };
  const matches = find ? words.filter((w) => w.w.toLowerCase().includes(find.toLowerCase())).length : 0;
  const doReplace = () => {
    if (!find) return;
    const re = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    onChange(words.map((w) => ({ ...w, w: w.w.replace(re, replace) })).filter((w) => w.w.trim()));
    setFind("");
  };
  const removeFillers = () => onChange(words.filter((w) => !FILLERS.test(w.w.replace(/[.,!?]+$/, ""))));
  const sentenceCase = () => {
    let cap = true;
    onChange(words.map((w) => {
      const t = cap ? w.w.charAt(0).toUpperCase() + w.w.slice(1) : w.w;
      cap = /[.!?]$/.test(w.w);
      return { ...w, w: t };
    }));
  };
  if (!words.length) return <p className="text-sm text-muted">No speech in this range. Captions will be empty.</p>;
  const fillerCount = words.filter((w) => FILLERS.test(w.w.replace(/[.,!?]+$/, ""))).length;
  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <Segmented value={view} onChange={setView} options={[{ value: "lines", label: "Lines" }, { value: "words", label: "Words" }]} />
        {(dirty || overridden) && <Button variant="ghost" size="sm" onClick={onReset}><RotateCcw className="size-3.5" /> From transcript</Button>}
      </div>
      <div className="mb-3 rounded-xl border border-line bg-inset p-2.5">
        <div className="flex items-center gap-2">
          <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find" className="h-8 text-xs" aria-label="Find" />
          <Input value={replace} onChange={(e) => setReplace(e.target.value)} placeholder="Replace with" className="h-8 text-xs" aria-label="Replace with" onKeyDown={(e) => e.key === "Enter" && doReplace()} />
          <Button size="sm" variant="secondary" onClick={doReplace} disabled={!find || !matches}>Replace{matches ? ` ${matches}` : ""}</Button>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Button size="sm" variant="ghost" onClick={removeFillers} disabled={!fillerCount}>Remove fillers{fillerCount ? ` (${fillerCount})` : ""}</Button>
          <Button size="sm" variant="ghost" onClick={sentenceCase}>Sentence case</Button>
          <Button size="sm" variant="ghost" onClick={() => onChange(words.map((w) => ({ ...w, w: w.w.replace(/[.,;:]+$/, "") })))}>Strip punctuation</Button>
        </div>
      </div>
      <p className="mb-2 text-[11px] text-faint">Tip: click any word in the preview to fix it in place.</p>
      {view === "words" ? (
        <div className="flex flex-wrap gap-1">
          {words.map((w, i) => (
            <button key={`${i}-${w.s}`} onClick={() => onPickWord(i)} className={clsx("rounded-md border px-1.5 py-0.5 text-xs transition-colors", activeIndex === i ? "border-accent bg-accent-soft text-fg" : "border-line bg-inset text-fg/85 hover:border-line-strong")} title={`${w.s.toFixed(1)}s`}>
              {w.w}
            </button>
          ))}
        </div>
      ) : null}
      {view === "lines" && (
      <>
      <div className="space-y-1.5">
        {groups.map((g, i) => (
          <div key={`${i}-${g[0].s}`} className="group flex items-start gap-2">
            <button onClick={() => onSeek(g[0].s)} className="tabular mt-2 w-10 shrink-0 text-left font-mono text-[10px] text-faint hover:text-accent" title="Jump to line">{g[0].s.toFixed(1)}s</button>
            <LineInput value={g.map((w) => w.w).join(" ")} onCommit={(v) => update(i, v)} />
          </div>
        ))}
      </div>
      </>
      )}
    </div>
  );
}

function LineInput({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <Input value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v.trim() && v !== value && onCommit(v)} onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()} className="h-9" />
  );
}

// crop_mode "center" means Smart crop while crop_x is null (AI picks a steady position per shot)
// and Fixed crop once the user sets a position
const REFRAMING = [
  ["face", "Follow the speaker", "AI face tracking with smooth pans, and a cut when the speaker changes."],
  ["smart", "Smart crop", "AI finds the speaker and holds a steady crop on them. It never pans, and only moves on a scene cut or when someone else starts talking."],
  ["fixed", "Fixed crop", "A steady crop at the position you set below."],
  ["blur", "Fit with blurred background", "Shows the full frame. Nothing gets cut off."],
  ["stream", "Stream: facecam + gameplay", "For gaming streams. The streamer's facecam fills the top, the gameplay the rest (30 / 70)."],
] as const;

type StreamCtx = { clipId: string; src: string; hasSource: boolean; playhead: number; onError: (m: string) => void; onInfo: (m: string) => void };
type SetDraft = <K extends keyof Draft>(k: K, v: Draft[K]) => void;

function FramePanel({ d, set, srcW, srcH, stream }: { d: Draft; set: SetDraft; srcW: number; srcH: number; stream: StreamCtx }) {
  const canPan = srcW / Math.max(1, srcH) > ASPECT[d.aspect] + 0.01;
  const isStream = d.crop_mode === "stream";
  const reframing = isStream ? "stream" : d.crop_mode === "blur" ? "blur" : d.crop_x !== null ? "fixed" : d.crop_mode === "center" ? "smart" : "face";
  return (
    <div className="space-y-5">
      {!isStream && (
        <div>
          <Label>Aspect ratio</Label>
          <Segmented className="w-full" value={d.aspect} onChange={(v) => set("aspect", v)} options={[{ value: "9:16", label: "9:16 Shorts" }, { value: "4:5", label: "4:5 Feed" }, { value: "1:1", label: "1:1 Square" }]} />
        </div>
      )}
      <div>
        <Label>Reframing</Label>
        <div className="space-y-2">
          {REFRAMING.map(([v, t, s]) => (
            <button key={v} onClick={() => {
              set("crop_mode", v === "face" || v === "blur" || v === "stream" ? v : "center");
              set("crop_x", v === "fixed" ? (d.crop_x ?? 0.5) : null);
              if (v === "stream") set("aspect", "9:16");
            }}
              className={clsx("w-full rounded-lg border p-3 text-left transition-colors", reframing === v ? "border-accent bg-accent-soft" : "border-line bg-surface hover:border-line-strong")}>
              <span className="flex items-center gap-1.5 text-sm font-medium">{v === "stream" && <Gamepad2 className="size-4 text-accent" />}{t}</span>
              <span className="mt-0.5 block text-xs text-muted">{s}</span>
            </button>
          ))}
        </div>
      </div>
      {isStream && <StreamControls d={d} set={set} srcW={srcW} srcH={srcH} stream={stream} />}
      {!isStream && d.crop_mode !== "blur" && canPan && (
        <div>
          <Label hint={d.crop_x === null ? "auto" : `${Math.round(d.crop_x * 100)}%`}>Horizontal position</Label>
          <div className="flex items-center gap-3">
            <input type="range" min={0} max={1} step={0.005} value={d.crop_x ?? 0.5} onChange={(e) => { set("crop_x", +e.target.value); if (d.crop_mode === "face") set("crop_mode", "center"); }} className="flex-1" aria-label="Crop position" />
            <Button variant="ghost" size="sm" onClick={() => set("crop_x", 0.5)} title="Centre"><AlignCenter className="size-4" /></Button>
          </div>
          <p className="mt-1.5 text-xs text-faint">Moving this switches to a fixed crop. Choose &ldquo;Follow the speaker&rdquo; or &ldquo;Smart crop&rdquo; to go back to AI framing.</p>
        </div>
      )}
      {!isStream && !canPan && d.crop_mode !== "blur" && <Alert tone="info">The source is already narrower than {d.aspect}, so it&apos;s scaled to fit. There&apos;s nothing to pan.</Alert>}
      <div className="border-t border-line pt-4">
        <Label hint={`${Math.round(d.volume * 100)}%`}>Audio volume</Label>
        <input type="range" min={0} max={2} step={0.05} value={d.volume} onChange={(e) => set("volume", +e.target.value)} className="w-full" aria-label="Volume" />
        <p className="mt-1 text-xs text-faint">Above 100% boosts quiet recordings. The preview is capped at 100%, but the render isn&apos;t.</p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ stream layout */

/** width / height of the facecam panel in a 1080×1920 output (mirrors stream.py panel_aspect) */
const panelAspect = (split: number) => 1080 / (1920 * split);

/** Reshape a cam box (fractions of the source) to the panel shape around its centre, keeping its width, inside the frame. */
function shapeCam(cam: [number, number, number, number], split: number, srcW: number, srcH: number): [number, number, number, number] {
  const [x, y, w0, h0] = cam;
  const cx = x + w0 / 2;
  const cy = y + h0 / 2;
  let w = Math.min(1, w0);
  let h = (w * srcW) / panelAspect(split) / srcH;
  if (h > 1) {
    h = 1;
    w = (h * srcH * panelAspect(split)) / srcW;
  }
  return [Math.max(0, Math.min(1 - w, cx - w / 2)), Math.max(0, Math.min(1 - h, cy - h / 2)), w, h];
}

function StreamControls({ d, set, srcW, srcH, stream, compact }: { d: Draft; set: SetDraft; srcW: number; srcH: number; stream: StreamCtx; compact?: boolean }) {
  const L = d.stream_layout;
  const [busy, setBusy] = useState(false);
  const setL = (patch: Partial<StreamLayout>) => set("stream_layout", { ...L, ...patch });
  const setSplit = (split: number) => setL({ split, cam: L.cam ? shapeCam(L.cam, split, srcW, srcH) : null });
  const detect = async () => {
    setBusy(true);
    try {
      const r = await api<StreamLayout & { found: boolean }>(`/clips/${stream.clipId}/detect-facecam?split=${L.split}`, { method: "POST" });
      set("stream_layout", { cam: r.cam, split: r.split, game_x: r.game_x, game_fit: L.game_fit, auto: true });
      if (r.found) stream.onInfo("Facecam found");
      else stream.onError("No facecam found in this clip. Drag the box onto the streamer instead.");
    } catch (e) {
      stream.onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const placeByHand = () => {
    const w = 0.26;
    const h = (w * srcW) / panelAspect(L.split) / srcH;
    setL({ cam: [0.72, Math.max(0, 0.97 - h), w, h], auto: false });
  };
  const seamOffset = Math.round(L.split * 100 - 50 + 4);
  const captionsOnSeam = d.caption_style.position === "middle" && d.caption_style.y_offset === seamOffset;
  return (
    <div className="space-y-4 rounded-xl border border-line bg-inset p-3.5">
      <div>
        <Label hint={`${Math.round(L.split * 100)} / ${Math.round(100 - L.split * 100)}`}>Facecam / gameplay split</Label>
        <input type="range" min={0.2} max={0.5} step={0.01} value={L.split} onChange={(e) => setSplit(+e.target.value)} className="w-full" aria-label="Facecam share of the height" />
      </div>
      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <Label>Facecam</Label>
          <span className="text-[11px] text-faint">{L.cam ? (L.auto ? "found automatically" : "placed by you") : L.auto ? "found when you render" : "not set"}</span>
        </div>
        {stream.hasSource && !compact && (
          <FacecamPicker src={stream.src} time={stream.playhead} layout={L} srcW={srcW} srcH={srcH} onChange={(cam) => setL({ cam, auto: false })} />
        )}
        <div className="mt-2 flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={detect} loading={busy} disabled={!stream.hasSource}><ScanFace className="size-4" /> Find facecam</Button>
          {!L.cam && !compact && <Button variant="ghost" size="sm" onClick={placeByHand}>Place it by hand</Button>}
        </div>
        {!compact && <p className="mt-1.5 text-xs text-faint">Drag the box onto the streamer&apos;s webcam, and drag its corner to resize. It keeps the shape of the top panel.</p>}
      </div>
      <div>
        <Label>Gameplay</Label>
        <Segmented className="w-full" value={L.game_fit} onChange={(v) => setL({ game_fit: v })} options={[{ value: "crop", label: "Crop to fill" }, { value: "fit", label: "Show whole frame" }]} />
        {L.game_fit === "crop" && (
          <div className="mt-2 flex items-center gap-3">
            <span className="text-xs text-muted">Position</span>
            <input type="range" min={0} max={1} step={0.005} value={L.game_x} onChange={(e) => setL({ game_x: +e.target.value })} className="flex-1" aria-label="Gameplay crop position" />
            <Button variant="ghost" size="sm" onClick={() => setL({ game_x: 0.5 })} title="Centre"><AlignCenter className="size-4" /></Button>
          </div>
        )}
      </div>
      {!captionsOnSeam && (
        <button type="button" onClick={() => set("caption_style", { ...d.caption_style, position: "middle", y_offset: seamOffset })} className="text-xs font-medium text-accent-2 hover:underline">
          Put captions on the split line
        </button>
      )}
    </div>
  );
}

/** The source frame at the playhead with the facecam box on it: drag to move, drag the corner to resize. */
function FacecamPicker({ src, time, layout, srcW, srcH, onChange }: {
  src: string; time: number; layout: StreamLayout; srcW: number; srcH: number; onChange: (cam: [number, number, number, number]) => void;
}) {
  const vid = useRef<HTMLVideoElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ kind: "move" | "size"; px: number; py: number; cam: [number, number, number, number] } | null>(null);
  useEffect(() => {
    const v = vid.current;
    if (v && v.readyState >= 1 && Math.abs(v.currentTime - time) > 0.3) v.currentTime = time;
  }, [time]);
  const cam = layout.cam;
  // the share of the source width the gameplay crop shows (mirrors stream.py filtergraph)
  const gw = Math.min(1, (srcH * (1080 / (1920 * (1 - layout.split)))) / Math.max(1, srcW));

  const onDown = (kind: "move" | "size") => (e: React.PointerEvent) => {
    if (!cam) return;
    e.preventDefault();
    e.stopPropagation();
    box.current?.setPointerCapture(e.pointerId);
    drag.current = { kind, px: e.clientX, py: e.clientY, cam: [...cam] as [number, number, number, number] };
  };
  const onMove = (e: React.PointerEvent) => {
    const g = drag.current;
    const r = box.current?.getBoundingClientRect();
    if (!g || !r) return;
    const dx = (e.clientX - g.px) / r.width;
    const dy = (e.clientY - g.py) / r.height;
    const [x, y, w, h] = g.cam;
    if (g.kind === "move") {
      onChange([Math.max(0, Math.min(1 - w, x + dx)), Math.max(0, Math.min(1 - h, y + dy)), w, h]);
    } else {
      const ratio = srcW / Math.max(1, srcH) / panelAspect(layout.split); // keeps the panel shape: h = w * ratio
      let nw = Math.max(0.05, Math.min(1 - x, w + dx));
      if (y + nw * ratio > 1) nw = (1 - y) / ratio;
      onChange([x, y, nw, nw * ratio]);
    }
  };
  const onUp = () => {
    drag.current = null;
  };

  return (
    <div ref={box} className="relative w-full touch-none select-none overflow-hidden rounded-lg bg-black" style={{ aspectRatio: `${srcW || 16} / ${srcH || 9}` }}
      onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      <video ref={vid} src={src} muted playsInline preload="auto" className="pointer-events-none absolute inset-0 size-full object-fill"
        onLoadedMetadata={(e) => { e.currentTarget.currentTime = time; }} aria-label="Source frame" />
      {layout.game_fit === "crop" && gw < 0.999 && (
        <div className="pointer-events-none absolute inset-y-0 border-x-2 border-dashed border-white/50" style={{ left: `${Math.max(0, Math.min(1 - gw, layout.game_x - gw / 2)) * 100}%`, width: `${gw * 100}%` }}>
          <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1 text-[10px] text-white">gameplay</span>
        </div>
      )}
      {cam && (
        <div onPointerDown={onDown("move")} className="absolute cursor-move rounded-sm border-2 border-accent bg-accent/15 shadow-[0_0_0_9999px_rgba(0,0,0,.35)]"
          style={{ left: `${cam[0] * 100}%`, top: `${cam[1] * 100}%`, width: `${cam[2] * 100}%`, height: `${cam[3] * 100}%` }}>
          <span className="pointer-events-none absolute left-1 top-1 rounded bg-black/60 px-1 text-[10px] text-white">facecam</span>
          <span onPointerDown={onDown("size")} className="absolute -bottom-1.5 -right-1.5 size-3.5 cursor-nwse-resize rounded-full border-2 border-white bg-accent" aria-label="Resize facecam box" />
        </div>
      )}
    </div>
  );
}

function DetailsPanel({ d, set, clip }: { d: Draft; set: <K extends keyof Draft>(k: K, v: Draft[K]) => void; clip: ClipDetail }) {
  const labels: Record<string, string> = { hook: "Hook", insight: "Insight", emotion: "Emotion", story: "Story", humor: "Humour", education: "Educational", surprise: "Surprise", self_contained: "Stands alone", energy: "Vocal energy", pace: "Pace", visual: "Visual pace" };
  const entries = Object.entries(clip.score_breakdown).filter(([k]) => k in labels);
  return (
    <div className="space-y-5">
      <div><Label htmlFor="ttl">Title</Label><Input id="ttl" value={d.title} onChange={(e) => set("title", e.target.value)} maxLength={200} /></div>
      <div><Label htmlFor="cap" hint="for your post">Social caption</Label><Textarea id="cap" rows={3} value={d.caption} onChange={(e) => set("caption", e.target.value)} /></div>
      <div className="rounded-lg border border-line bg-surface-2/50 p-3.5">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-sm font-medium"><SlidersHorizontal className="size-4 text-accent" /> Editorial score</span>
          <span className="tabular text-lg font-semibold">{clip.score}<span className="text-xs font-normal text-faint">/100</span></span>
        </div>
        {entries.length > 0 && (
          <div className="mt-3 space-y-1.5">
            {entries.map(([k, v]) => (
              <div key={k} className="flex items-center gap-2 text-xs">
                <span className="w-24 text-muted">{labels[k]}</span>
                <div className="h-1 flex-1 overflow-hidden rounded bg-surface-3"><div className="h-full bg-accent/80" style={{ width: `${Math.round(v * 100)}%` }} /></div>
              </div>
            ))}
          </div>
        )}
        <p className="mt-3 flex gap-1.5 text-[11px] leading-relaxed text-faint"><Info className="mt-px size-3 shrink-0" /> An editorial suggestion for which clips to try first, not a prediction of views.</p>
      </div>
      {clip.hook && <div><Label>Opening hook</Label><p className="text-sm italic text-fg/80">&ldquo;{clip.hook}&rdquo;</p></div>}
      {clip.reason && <div><Label>Why this moment</Label><p className="text-sm text-muted">{clip.reason}</p></div>}
    </div>
  );
}
