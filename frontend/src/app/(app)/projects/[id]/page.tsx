"use client";

import { Stagger, StaggerItem } from "@/components/motion";
import clsx from "clsx";
import {
  ArrowLeft, Bookmark, Check, Clapperboard, Copy, Download, FileText, Loader2, Pencil, Play, RefreshCw, ShieldCheck, Trash2, UploadCloud,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { Confirm, Modal } from "@/components/modal";
import { StatusBadge } from "@/components/project-card";
import { ApplyTemplateDialog } from "@/components/templates";
import { useToast } from "@/components/toast";
import { Alert, Badge, Button, Card, EmptyState, Input, Label, Progress, ScorePill, Segmented, Select, Spinner, Stepper } from "@/components/ui";
import { api, fmtDate, fmtTime, upload } from "@/lib/api";
import { LANGUAGES, PRESETS } from "@/lib/constants";
import type { Clip, Job, Project, Segment } from "@/lib/types";

const STAGES = [
  ["queued", "Queued"], ["extracting_audio", "Audio"], ["transcribing", "Transcribe"], ["detecting_highlights", "Find moments"], ["rendering", "Render clips"],
] as const;

export default function ProjectPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();
  const [p, setP] = useState<(Project & { clips: Clip[]; latest_job: Job | null }) | null>(null);
  const [err, setErr] = useState("");
  const [tab, setTab] = useState<"clips" | "transcript">("clips");
  const [del, setDel] = useState(false);
  const [delBusy, setDelBusy] = useState(false);
  const [rerun, setRerun] = useState(false);
  const [applyTpl, setApplyTpl] = useState(false);
  const [editTitle, setEditTitle] = useState<string | null>(null);
  const [player, setPlayer] = useState<Clip | null>(null);

  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    try {
      const data = await api<Project & { clips: Clip[]; latest_job: Job | null }>(`/projects/${id}`);
      if (seq !== loadSeq.current) return; // ignore out-of-order responses
      setP(data);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const busy = p && (p.status === "queued" || p.status === "processing" || p.clips.some((c) => c.status === "rendering"));
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(load, 1500);
    return () => clearInterval(t);
  }, [busy, load]);

  // toast when processing finishes while the page is open
  const prev = useRef<string | null>(null);
  useEffect(() => {
    if (prev.current && ["queued", "processing"].includes(prev.current) && p?.status === "ready") toast(`${p.clips.length} clips are ready`);
    if (prev.current && ["queued", "processing"].includes(prev.current) && p?.status === "failed") toast("Processing failed", "bad");
    prev.current = p?.status ?? null;
  }, [p?.status, p?.clips.length, toast]);

  if (err) return <div className="mx-auto max-w-[1480px] px-5 py-8 lg:px-10"><Alert tone="bad">{err}</Alert><Button href="/projects" variant="secondary" className="mt-4">Back to projects</Button></div>;
  if (!p) return <div className="grid min-h-[60vh] place-items-center"><Spinner /></div>;

  const saveTitle = async () => {
    if (editTitle === null) return;
    const t = editTitle.trim();
    setEditTitle(null);
    if (!t || t === p.title) return;
    setP({ ...p, title: t });
    await api(`/projects/${p.id}`, { method: "PATCH", json: { title: t } }).catch((e) => toast(e.message, "bad"));
  };

  const remove = async () => {
    setDelBusy(true);
    try {
      await api(`/projects/${p.id}`, { method: "DELETE" });
      toast("Project deleted");
      router.replace("/projects");
    } catch (e) {
      toast((e as Error).message, "bad");
      setDelBusy(false);
      setDel(false);
    }
  };

  const job = p.latest_job;
  const showSetup = (p.status === "draft" || p.status === "failed") && !busy;

  return (
    <div className="mx-auto max-w-[1480px] px-5 py-8 lg:px-10">
      <PageHeader
        back={<Link href="/projects" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-fg"><ArrowLeft className="size-4" /> Projects</Link>}
        title={
          editTitle !== null ? (
            <Input autoFocus value={editTitle} onChange={(e) => setEditTitle(e.target.value)} onBlur={saveTitle} onKeyDown={(e) => e.key === "Enter" && saveTitle()} className="h-9 max-w-md text-xl font-semibold" />
          ) : (
            <button onClick={() => setEditTitle(p.title)} className="group flex items-center gap-2 text-left" title="Rename">
              <span className="line-clamp-1">{p.title}</span>
              <Pencil className="size-4 shrink-0 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
            </button>
          )
        }
        sub={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <StatusBadge status={p.status} />
            {p.content_type === "stream" && <Badge tone="accent">Gaming stream · facecam + gameplay</Badge>}
            {p.duration_s > 0 &&<span className="tabular">{fmtTime(p.duration_s)}</span>}
            {p.width > 0 && <span className="tabular">{p.width}×{p.height}</span>}
            <span>{LANGUAGES.find(([v]) => v === p.language)?.[1] ?? p.language}</span>
            <span>{p.clip_min_s}–{p.clip_max_s}s · {p.max_clips} clip{p.max_clips === 1 ? "" : "s"} requested</span>
            <span>{fmtDate(p.created_at)}</span>
            {p.youtube_url && <a href={p.youtube_url} target="_blank" rel="noreferrer" className="underline-offset-2 hover:underline">YouTube ↗</a>}
          </span>
        }
        actions={
          <>
            {p.status === "ready" && p.has_source && <Button variant="secondary" onClick={() => setRerun(true)}><RefreshCw className="size-4" /> Regenerate clips</Button>}
            <Button variant="ghost" onClick={() => setDel(true)} disabled={!!busy} aria-label="Delete project"><Trash2 className="size-4" /> Delete</Button>
          </>
        }
      />

      {p.is_demo && (
        <Alert tone="warn" className="mb-5">
          <strong>Demo transcript.</strong> No speech model was available, so the captions and clip choices come from placeholder text, not your audio. The cuts, reframing and renders are real.
          Attach an SRT/VTT or install faster-whisper, then regenerate.
        </Alert>
      )}
      {p.source_deleted_at && (
        <Alert tone="info" className="mb-5">The source video was deleted automatically on {fmtDate(p.source_deleted_at)}, as set by your retention settings. Your rendered clips are still available. Re-upload the source to edit or re-render.</Alert>
      )}

      {busy && p.status !== "ready" && <ProcessingCard job={job} />}
      {p.status === "failed" && p.error && <Alert tone="bad" className="mb-5"><strong>Processing failed.</strong> {p.error}</Alert>}
      {showSetup && <SetupCard p={p} onStarted={load} />}

      {p.status === "ready" && p.latest_job?.kind === "process" && p.latest_job.status === "done" && p.clips.length < p.max_clips && (
        <Alert tone="info" className="mb-5">{p.latest_job.message}</Alert>
      )}
      {(p.status === "ready" || p.clips.length > 0) && (
        <>
          <div className="mb-5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Segmented value={tab} onChange={setTab} options={[{ value: "clips", label: <span className="flex items-center gap-1.5"><Clapperboard className="size-3.5" /> Clips ({p.clips.length})</span> }, { value: "transcript", label: <span className="flex items-center gap-1.5"><FileText className="size-3.5" /> Transcript</span> }]} />
              {p.status === "ready" && p.clips.length > 0 && (
                <Button variant="ghost" size="sm" onClick={() => setApplyTpl(true)} disabled={!!busy} title={busy ? "Wait for rendering to finish" : "Give every clip one of your saved looks"}>
                  <Bookmark className="size-4" /> Apply template
                </Button>
              )}
            </div>
            <span className="hidden text-xs text-faint sm:block">
              {p.transcript_provider && <>Transcript: {p.transcript_provider} · </>}Moments: {p.highlight_provider ?? "n/a"}
            </span>
          </div>
          {tab === "clips" ? (
            p.clips.length ? (
              <Stagger className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {p.clips.map((c) => <StaggerItem key={c.id} className="flex"><ClipCard c={c} onPlay={() => setPlayer(c)} /></StaggerItem>)}
              </Stagger>
            ) : (
              <Card><EmptyState icon={Clapperboard} title="No clips">Try a shorter clip length, or a video with more speech.</EmptyState></Card>
            )
          ) : (
            <Transcript projectId={p.id} clips={p.clips} />
          )}
        </>
      )}

      <Confirm open={del} onClose={() => setDel(false)} onConfirm={remove} busy={delBusy} danger title="Delete this project?" confirmLabel="Delete permanently">
        This deletes the source video, transcript and all {p.clips.length} rendered clips from our storage. It can&apos;t be undone.
      </Confirm>
      <RerunModal open={rerun} onClose={() => setRerun(false)} p={p} onStarted={() => { setRerun(false); load(); }} />
      <ApplyTemplateDialog open={applyTpl} onClose={() => setApplyTpl(false)} projectId={p.id} canRender={p.has_source}
        onApplied={(n, r) => { toast(r ? `Applied to ${n} clips. Re-rendering ${r}…` : `Applied to ${n} clips`); load(); }} />
      <Modal open={!!player} onClose={() => setPlayer(null)} title={player?.title}>
        {player && (
          <div>
            <video key={player.id + player.version} src={`/api/clips/${player.id}/file?v=${player.version}`} controls autoPlay playsInline className="mx-auto max-h-[70dvh] rounded-lg bg-black" />
            <div className="mt-4 flex gap-2">
              <Button href={`/clips/${player.id}`} variant="secondary" className="flex-1"><Pencil className="size-4" /> Edit</Button>
              <DownloadLinks c={player} />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function ProcessingCard({ job }: { job: Job | null }) {
  const stage = job?.stage ?? "queued";
  const idx = Math.max(0, STAGES.findIndex(([s]) => s === stage));
  return (
    <Card className="mb-6 p-5">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <Loader2 className="size-4 animate-spin text-accent" />
          <span className="text-sm font-medium">{job?.message || "Waiting for a worker"}</span>
        </div>
        <span className="tabular text-sm text-muted">{Math.round(job?.progress ?? 0)}%</span>
      </div>
      <Progress value={job?.progress ?? 0} className="mt-4" />
      <ol className="mt-4 grid grid-cols-5 gap-2 text-[11px]">
        {STAGES.map(([s, label], i) => (
          <li key={s} className={clsx("flex items-center gap-1.5", i < idx ? "text-ok" : i === idx ? "text-fg" : "text-faint")}>
            {i < idx ? <Check className="size-3.5" /> : <span className={clsx("size-1.5 rounded-full", i === idx ? "bg-accent" : "bg-line-strong")} />}
            <span className="truncate">{label}</span>
          </li>
        ))}
      </ol>
      <p className="mt-4 text-xs text-faint">You can leave this page. Processing continues on the server.</p>
    </Card>
  );
}

function RightsBox({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer gap-3 rounded-lg border border-line bg-surface-2/50 p-3.5">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 shrink-0" />
      <span className="text-sm leading-relaxed text-fg/90">
        I own this video or am authorised by the rights holder to edit and republish it, including any third-party music or footage in it.
        <span className="mt-1 block text-xs text-muted">Generated clips don&apos;t grant copyright permission or guarantee fair use. <Link href="/legal/copyright" target="_blank" className="underline">Policy</Link></span>
      </span>
    </label>
  );
}

function SetupCard({ p, onStarted }: { p: Project; onStarted: () => void }) {
  const toast = useToast();
  const [rights, setRights] = useState(false);
  const [language, setLanguage] = useState(p.language);
  const [preset, setPreset] = useState(`${p.clip_min_s}-${p.clip_max_s}`);
  const [maxClips, setMaxClips] = useState(p.max_clips);
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState<number | null>(null);
  const [err, setErr] = useState("");

  const start = async () => {
    setErr("");
    if (!rights) return setErr("Please confirm you own this video or are authorised to use it.");
    const [mn, mx] = preset.split("-").map(Number);
    setBusy(true);
    try {
      await api(`/projects/${p.id}/process`, { method: "POST", json: { rights_confirmed: true, language, clip_min_s: mn, clip_max_s: mx, max_clips: maxClips } });
      onStarted();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const uploadSource = async (f: File | undefined) => {
    if (!f) return;
    const fd = new FormData();
    fd.set("file", f);
    setPct(0);
    setErr("");
    try {
      await upload(`/projects/${p.id}/source`, fd, setPct).promise;
      toast("Video uploaded");
      onStarted();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setPct(null);
    }
  };

  return (
    <Card className="mb-6 p-5">
      <h2 className="text-[15px] font-semibold">{p.status === "failed" ? "Try again" : p.has_source ? "Ready to generate clips" : "Upload the video file"}</h2>
      {!p.has_source ? (
        <div className="mt-4">
          {p.youtube_url && (
            <p className="mb-3 text-sm text-muted">
              This project has YouTube metadata only. Clip Farm doesn&apos;t download from YouTube, so upload your own copy of the video (for your own channel, use YouTube Studio → Content → Download).
            </p>
          )}
          {pct !== null ? (
            <div><p className="mb-2 text-sm">Uploading… {Math.round(pct * 100)}%</p><Progress value={pct * 100} /></div>
          ) : (
            <label className="flex cursor-pointer flex-col items-center rounded-lg border border-dashed border-line-strong bg-surface-2/50 px-4 py-8 text-center hover:border-faint">
              <UploadCloud className="size-6 text-muted" />
              <span className="mt-2 text-sm font-medium">Choose an MP4, MOV or WebM file</span>
              <input type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.m4v" className="sr-only" onChange={(e) => uploadSource(e.target.files?.[0])} />
            </label>
          )}
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <Label>Language</Label>
              <Select value={language} onChange={(e) => setLanguage(e.target.value)}>{LANGUAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
            </div>
            <div>
              <Label>Clip length</Label>
              <Select value={preset} onChange={(e) => setPreset(e.target.value)}>
                {PRESETS.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
                {!PRESETS.some((x) => x.value === preset) && <option value={preset}>{preset.replace("-", "–")}s</option>}
              </Select>
            </div>
            <div>
              <Label hint="1–12">How many clips</Label>
              <Stepper value={maxClips} onChange={setMaxClips} min={1} max={12} label="How many clips" />
            </div>
          </div>
          <RightsBox checked={rights} onChange={setRights} />
        </div>
      )}
      {err && <Alert tone="bad" className="mt-4">{err}</Alert>}
      {p.has_source && (
        <div className="mt-4 flex justify-end">
          <Button onClick={start} loading={busy} disabled={!rights}><ShieldCheck className="size-4" /> Generate clips</Button>
        </div>
      )}
    </Card>
  );
}

function RerunModal({ open, onClose, p, onStarted }: { open: boolean; onClose: () => void; p: Project; onStarted: () => void }) {
  const [rights, setRights] = useState(false);
  const [preset, setPreset] = useState(`${p.clip_min_s}-${p.clip_max_s}`);
  const [maxClips, setMaxClips] = useState(p.max_clips);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const go = async () => {
    const [mn, mx] = preset.split("-").map(Number);
    setBusy(true);
    setErr("");
    try {
      await api(`/projects/${p.id}/process`, { method: "POST", json: { rights_confirmed: rights, clip_min_s: mn, clip_max_s: mx, max_clips: maxClips } });
      onStarted();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="Regenerate all clips">
      <p className="text-sm text-muted">This re-runs transcription and moment detection and replaces the current clips, including your edits. It doesn&apos;t use extra processing minutes, but new clips count toward your monthly clip limit.</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div><Label>Clip length</Label><Select value={preset} onChange={(e) => setPreset(e.target.value)}>{PRESETS.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</Select></div>
        <div><Label hint="1–12">How many clips</Label><Stepper value={maxClips} onChange={setMaxClips} min={1} max={12} label="How many clips" /></div>
      </div>
      <div className="mt-4"><RightsBox checked={rights} onChange={setRights} /></div>
      {err && <Alert tone="bad" className="mt-4">{err}</Alert>}
      <div className="mt-5 flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={go} loading={busy} disabled={!rights}>Regenerate</Button></div>
    </Modal>
  );
}

function DownloadLinks({ c }: { c: Clip }) {
  return (
    <>
      {c.has_captioned && <Button href={`/api/clips/${c.id}/file?variant=captioned&download=true&v=${c.version}`} className="flex-1"><Download className="size-4" /> MP4</Button>}
      {c.has_clean && <Button href={`/api/clips/${c.id}/file?variant=clean&download=true&v=${c.version}`} variant="secondary" className="flex-1" ><Download className="size-4" /> Clean</Button>}
    </>
  );
}

function ClipCard({ c, onPlay }: { c: Clip; onPlay: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(c.caption || c.title).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const ready = c.status === "ready";
  return (
    <Card className="lift flex w-full flex-col overflow-hidden">
      <button onClick={ready ? onPlay : undefined} className="group relative aspect-[9/16] max-h-[420px] w-full bg-surface-2" disabled={!ready} aria-label={`Play ${c.title}`}>
        {ready && (c.has_captioned || c.has_clean) ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/clips/${c.id}/file?variant=thumb&v=${c.version}`} alt="" className="size-full object-cover" loading="lazy" />
        ) : (
          <div className="grid size-full place-items-center text-sm text-muted">
            {c.status === "failed" ? <span className="px-4 text-bad">Render failed</span> : c.status === "pending" ? <span className="text-faint">Queued</span> : <span className="flex items-center gap-2"><Loader2 className="size-4 animate-spin" /> Rendering</span>}
          </div>
        )}
        {ready && (
          <span className="absolute inset-0 grid place-items-center bg-black/0 opacity-0 transition group-hover:bg-black/30 group-hover:opacity-100">
            <span className="grid size-12 place-items-center rounded-full bg-white/90 text-black"><Play className="ml-0.5 size-5 fill-current" /></span>
          </span>
        )}
        <span className="absolute left-2 top-2"><ScorePill score={c.score} /></span>
        <span className="tabular absolute right-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] font-medium backdrop-blur text-white">{fmtTime(c.duration_s)}</span>
      </button>
      <div className="flex flex-1 flex-col p-3.5">
        <h3 className="line-clamp-2 text-sm font-semibold leading-snug">{c.title}</h3>
        <p className="tabular mt-1 text-[11px] text-faint">{fmtTime(c.start_s)} → {fmtTime(c.end_s)} · {c.aspect}{c.crop_mode === "blur" ? " · blur fill" : c.crop_x !== null ? " · manual crop" : c.crop_mode === "face" ? " · face tracked" : " · smart crop"}</p>
        <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-muted">{c.reason}</p>
        {c.hook && <p className="mt-2 line-clamp-2 border-l-2 border-accent/50 pl-2 text-xs italic text-fg/70">&ldquo;{c.hook}&rdquo;</p>}
        {c.error && <p className="mt-2 line-clamp-3 text-xs text-bad">{c.error}</p>}
        <div className="mt-auto flex gap-1.5 pt-3.5">
          <Button href={`/clips/${c.id}`} variant="secondary" size="sm" className="flex-1"><Pencil className="size-3.5" /> Edit</Button>
          {c.has_captioned || c.has_clean ? (
            <Button href={`/api/clips/${c.id}/file?variant=${c.has_captioned ? "captioned" : "clean"}&download=true&v=${c.version}`} size="sm" className="flex-1" ><Download className="size-3.5" /> MP4</Button>
          ) : null}
          <Button variant="ghost" size="sm" onClick={copy} title="Copy social caption" aria-label="Copy social caption">{copied ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}</Button>
        </div>
      </div>
    </Card>
  );
}

function Transcript({ projectId, clips }: { projectId: string; clips: Clip[] }) {
  const [segs, setSegs] = useState<Segment[] | null>(null);
  const [meta, setMeta] = useState<{ provider: string; is_demo: boolean } | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api<{ segments: Segment[]; provider: string; is_demo: boolean }>(`/projects/${projectId}/transcript`)
      .then((r) => { setSegs(r.segments); setMeta(r); })
      .catch((e) => setErr(e.message));
  }, [projectId]);
  if (err) return <Alert tone="bad">{err}</Alert>;
  if (!segs) return <Spinner />;
  const inClip = (s: Segment) => clips.find((c) => s.start < c.end_s && s.end > c.start_s);
  return (
    <Card className="divide-y divide-line">
      <div className="flex items-center justify-between px-4 py-3 text-xs text-faint">
        <span>{segs.length} segments · {meta?.provider}{meta?.is_demo && <Badge tone="warn" className="ml-2">demo</Badge>}</span>
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-sm bg-accent/60" /> part of a clip</span>
      </div>
      <div className="max-h-[65vh] overflow-auto">
        {segs.map((s, i) => {
          const c = inClip(s);
          const newSpeaker = i === 0 || segs[i - 1].speaker !== s.speaker;
          return (
            <div key={i} className={clsx("flex gap-4 px-4 py-2.5", c && "bg-accent-soft/50")}>
              <span className="tabular w-12 shrink-0 pt-0.5 font-mono text-[11px] text-faint">{fmtTime(s.start)}</span>
              <div className="min-w-0 flex-1">
                {newSpeaker && s.speaker !== undefined && <p className="mb-0.5 text-[11px] font-medium text-muted">Speaker {s.speaker + 1}</p>}
                <p className="text-sm leading-relaxed text-fg/90">{s.text}</p>
              </div>
              {c && <Link href={`/clips/${c.id}`} className="shrink-0 self-start text-[11px] text-accent-2 hover:underline">Clip {c.idx + 1}</Link>}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
