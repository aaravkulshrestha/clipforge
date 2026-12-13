"use client";

// Custom templates: a user's saved clip look (caption style + optionally colour grade, shape and framing).
// Backend: app/templates.py, /api/templates.
import clsx from "clsx";
import { Bookmark, Check, Lock, Star, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { FALLBACK_STYLE, fontStack } from "@/lib/captions";
import { LOOKS } from "@/lib/effects";
import type { CaptionStyle, Effects, Preferences, Template, TemplateGrade } from "@/lib/types";
import { Modal } from "./modal";
import { Alert, Button, Input, Label, Toggle } from "./ui";

const STYLE_KEYS = [...Object.keys(FALLBACK_STYLE), "box_active"] as (keyof CaptionStyle)[];
const styleKey = (s: CaptionStyle) => JSON.stringify(STYLE_KEYS.map((k) => (s[k] === "" ? null : s[k] ?? null)));
const FRAMING_LABEL: Record<Preferences["framing"], string> = { face: "Follow the speaker", center: "Smart crop", blur: "Blurred background", stream: "Stream layout" };

/** The editable parts of a clip that a template can capture or change. */
export type ClipLook = {
  caption_style: CaptionStyle; captions_enabled: boolean; effects: Effects;
  aspect: Preferences["aspect"]; crop_mode: Preferences["framing"]; crop_x: number | null;
};

export function useTemplates() {
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const reload = useCallback(() => api<Template[]>("/templates").then(setTemplates).catch(() => setTemplates([])), []);
  useEffect(() => {
    reload();
  }, [reload]);
  return { templates, setTemplates, reload };
}

/** What a clip looks like after applying a template (parts the template doesn't carry are kept). */
export function applyTemplate<T extends ClipLook>(d: T, t: Template): T {
  const effects = { ...d.effects, ...(t.grade ?? {}) };
  if (t.framing) effects.keyframes = []; // manual pans give way to the template's framing mode
  return {
    ...d,
    caption_style: { ...FALLBACK_STYLE, ...t.caption_style },
    captions_enabled: t.captions_enabled,
    effects,
    aspect: t.aspect ?? d.aspect,
    crop_mode: t.framing ?? d.crop_mode,
    crop_x: t.framing ? null : d.crop_x,
  };
}

export function templateMatches(t: Template, d: ClipLook): boolean {
  if (styleKey({ ...FALLBACK_STYLE, ...t.caption_style }) !== styleKey(d.caption_style) || t.captions_enabled !== d.captions_enabled) return false;
  if (t.grade && (Object.keys(t.grade) as (keyof TemplateGrade)[]).some((k) => t.grade![k] !== d.effects[k])) return false;
  if (t.aspect && t.aspect !== d.aspect) return false;
  if (t.framing && (t.framing !== d.crop_mode || d.crop_x !== null)) return false;
  return true;
}

export function StyleSwatch({ style, className }: { style: CaptionStyle; className?: string }) {
  return (
    <span className={clsx("flex h-9 items-center justify-center overflow-hidden rounded-lg bg-black/60 px-1 text-[11px]", className)}
      style={{
        fontFamily: fontStack(style.font), fontWeight: style.bold ? 800 : style.font === "Inter" ? 500 : 400, fontSize: style.font === "Inter" ? 11 : 13,
        textTransform: style.uppercase ? "uppercase" : style.lowercase ? "lowercase" : "none", color: style.fill_past ? style.highlight_color : style.text_color,
        textShadow: [style.outline > 3 ? `0 0 1px ${style.outline_color}, 1px 1px 0 ${style.outline_color}` : "", style.glow ? `0 0 6px ${style.outline_color}` : ""].filter(Boolean).join(",") || undefined,
      }}>
      <span style={style.background ? { background: style.bg_color, padding: "1px 4px", borderRadius: 3 } : undefined}>
        Get{" "}
        <span style={style.box_active ? { background: style.highlight_color, padding: "0 3px", borderRadius: 3, color: style.text_color }
          : { color: style.highlight_color, textShadow: style.highlight_outline ? `0 0 2px ${style.highlight_outline}, 1px 1px 0 ${style.highlight_outline}` : undefined }}>this</span>{" "}
        <span style={{ color: style.text_color }}>one</span>
      </span>
    </span>
  );
}

function parts(t: Template): string {
  const out: string[] = [t.captions_enabled ? "Captions" : "No captions"];
  if (t.grade) out.push(LOOKS.find((l) => l.id === t.grade!.look)?.label ?? "Colour");
  if (t.aspect) out.push(t.aspect);
  if (t.framing) out.push(FRAMING_LABEL[t.framing]);
  return out.join(" · ");
}

/** Template tiles: click to apply. */
export function TemplateGrid({ templates, active, onApply, defaultId }: {
  templates: Template[]; active?: (t: Template) => boolean; onApply: (t: Template) => void; defaultId?: string | null;
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {templates.map((t) => {
        const on = active?.(t) ?? false;
        return (
          <button key={t.id} type="button" onClick={() => onApply(t)} title={parts(t)}
            className={clsx("relative rounded-xl border p-2 text-left transition-colors", on ? "border-accent bg-accent-soft" : "border-line bg-inset hover:border-line-strong")}>
            <StyleSwatch style={{ ...FALLBACK_STYLE, ...t.caption_style }} />
            <span className="mt-1.5 flex items-center gap-1 text-[11px] font-medium">
              <span className="truncate">{t.name}</span>
              {t.id === defaultId && <Star className="size-3 shrink-0 fill-current text-accent" aria-label="Default for new clips" />}
              {on && <Check className="ml-auto size-3 shrink-0 text-accent" />}
            </span>
            <span className="block truncate text-[10px] text-faint">{parts(t)}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Save the clip's current look as a new template. */
export function SaveTemplateDialog({ open, onClose, look, onSaved }: { open: boolean; onClose: () => void; look: ClipLook; onSaved: (t: Template) => void }) {
  const [name, setName] = useState("");
  const [grade, setGrade] = useState(true);
  const [shape, setShape] = useState(false);
  const [framing, setFraming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (open) {
      setErr("");
      setGrade(look.effects.look !== "none" || look.effects.brightness !== 0 || look.effects.contrast !== 1 || look.effects.saturation !== 1);
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const lookLabel = LOOKS.find((l) => l.id === look.effects.look)?.label ?? "None";
  const save = async () => {
    setBusy(true);
    setErr("");
    try {
      const e = look.effects;
      const t = await api<Template>("/templates", {
        method: "POST",
        json: {
          name: name.trim(), caption_style: look.caption_style, captions_enabled: look.captions_enabled,
          grade: grade ? { look: e.look, brightness: e.brightness, contrast: e.contrast, saturation: e.saturation } : null,
          aspect: shape ? look.aspect : null,
          framing: framing ? look.crop_mode : null,
        },
      });
      onSaved(t);
      setName("");
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="Save as template">
      <p className="mb-4 text-sm text-muted">Saves this clip&apos;s caption style so you can reuse it on any clip, apply it to a whole project, or make it the default for new clips.</p>
      {err && <Alert tone="bad" className="mb-3" onClose={() => setErr("")}>{err}</Alert>}
      <Label htmlFor="tpl-name">Name</Label>
      <Input id="tpl-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="e.g. My podcast style" autoFocus
        onKeyDown={(e) => e.key === "Enter" && name.trim() && !busy && save()} />
      <div className="mt-4 rounded-xl border border-line bg-inset p-3">
        <p className="mb-2 text-xs font-medium text-muted">Also include</p>
        <div className="space-y-2.5">
          <IncludeRow label="Colour grade" detail={`Look: ${lookLabel}`} checked={grade} onChange={setGrade} />
          <IncludeRow label="Shape" detail={look.aspect} checked={shape} onChange={setShape} />
          <IncludeRow label="Framing" detail={look.crop_x !== null && look.crop_mode !== "blur" ? "Smart crop (fixed positions aren't saved)" : FRAMING_LABEL[look.crop_mode]} checked={framing} onChange={setFraming} />
        </div>
        <p className="mt-2.5 text-[11px] text-faint">Anything left out stays as it is on each clip you apply the template to.</p>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button onClick={save} loading={busy} disabled={!name.trim()}><Bookmark className="size-4" /> Save template</Button>
      </div>
    </Modal>
  );
}

function IncludeRow({ label, detail, checked, onChange }: { label: string; detail: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm">{label}</p>
        <p className="truncate text-[11px] text-faint">{detail}</p>
      </div>
      <Toggle checked={checked} onChange={onChange} label={`Include ${label.toLowerCase()}`} />
    </div>
  );
}

/** Settings card: list, set default, delete. */
export function TemplateManager({ defaultId, onDefaultChange }: { defaultId: string | null; onDefaultChange: (id: string | null) => Promise<void> }) {
  const { templates, setTemplates } = useTemplates();
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const remove = async (t: Template) => {
    if (!window.confirm(`Delete the template "${t.name}"? Clips that already use it keep their look.`)) return;
    setBusy(t.id);
    try {
      await api(`/templates/${t.id}`, { method: "DELETE" });
      setTemplates((xs) => (xs ?? []).filter((x) => x.id !== t.id));
      if (t.id === defaultId) await onDefaultChange(null).catch(() => {});
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const toggleDefault = async (t: Template) => {
    setBusy(t.id);
    try {
      await onDefaultChange(t.id === defaultId ? null : t.id);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  if (templates === null) return <div className="skeleton mt-4 h-16 rounded" />;
  return (
    <div className="mt-4">
      {err && <Alert tone="bad" className="mb-3" onClose={() => setErr("")}>{err}</Alert>}
      {templates.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line p-4 text-sm text-muted">
          No templates yet. In the clip editor, style a clip the way you like, then use <strong className="text-fg">Save as template</strong> under Style.
        </p>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line">
          {templates.map((t) => (
            <li key={t.id} className="flex items-center gap-3 p-3">
              <StyleSwatch style={{ ...FALLBACK_STYLE, ...t.caption_style }} className="w-20 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-sm font-medium"><span className="truncate">{t.name}</span>{t.premium && <Lock className="size-3 text-faint" />}</p>
                <p className="truncate text-xs text-faint">{parts(t)}</p>
              </div>
              <Button size="sm" variant={t.id === defaultId ? "primary" : "secondary"} onClick={() => toggleDefault(t)} loading={busy === t.id}
                title={t.id === defaultId ? "New clips start from this template. Click to stop." : "Start every new clip from this template"}>
                <Star className={clsx("size-3.5", t.id === defaultId && "fill-current")} /> {t.id === defaultId ? "Default" : "Make default"}
              </Button>
              <button type="button" onClick={() => remove(t)} disabled={busy === t.id} className="rounded-md p-1.5 text-faint hover:text-bad" aria-label={`Delete ${t.name}`}>
                <Trash2 className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Project page: apply a template to every clip, optionally re-rendering them. */
export function ApplyTemplateDialog({ open, onClose, projectId, canRender, onApplied }: {
  open: boolean; onClose: () => void; projectId: string; canRender: boolean; onApplied: (n: number, rendering: number) => void;
}) {
  const { templates, reload } = useTemplates();
  const [pick, setPick] = useState<string | null>(null);
  const [render, setRender] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (open) {
      reload();
      setErr("");
    }
  }, [open, reload]);
  const apply = async () => {
    if (!pick) return;
    setBusy(true);
    setErr("");
    try {
      const r = await api<{ updated: number; rendering: number }>(`/templates/${pick}/apply`, { method: "POST", json: { project_id: projectId, render: render && canRender } });
      onApplied(r.updated, r.rendering);
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="Apply a template to all clips">
      {err && <Alert tone="bad" className="mb-3" onClose={() => setErr("")}>{err}</Alert>}
      {templates === null ? <div className="skeleton h-24 rounded" /> : templates.length === 0 ? (
        <p className="text-sm text-muted">You haven&apos;t saved any templates yet. Open a clip, style it, and use <strong className="text-fg">Save as template</strong> under Style.</p>
      ) : (
        <>
          <TemplateGrid templates={templates} active={(t) => t.id === pick} onApply={(t) => setPick(t.id)} />
          <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-line bg-inset px-3 py-2.5">
            <div>
              <p className="text-sm">Re-render the clips</p>
              <p className="text-[11px] text-faint">{canRender ? "So downloads match the new look." : "The source video was deleted, so clips can't be re-rendered."}</p>
            </div>
            <Toggle checked={render && canRender} onChange={setRender} disabled={!canRender} label="Re-render the clips" />
          </div>
        </>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button onClick={apply} loading={busy} disabled={!pick}>Apply to all clips</Button>
      </div>
    </Modal>
  );
}
