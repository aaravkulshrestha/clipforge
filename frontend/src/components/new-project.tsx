"use client";

import clsx from "clsx";
import { ArrowLeft, Captions, FileVideo, Gamepad2, Link2, Loader2, Mic, ShieldCheck, UploadCloud, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { PageHeader, useCaps } from "@/components/app-shell";
import { Alert, Button, Card, Input, Label, Progress, Select, Stepper } from "@/components/ui";
import { api, fmtTime, upload } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { LANGUAGES, PRESETS } from "@/lib/constants";
import type { Job, Project, Stats, YTMeta } from "@/lib/types";

const YT_RE = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/;
const VIDEO_EXT = /\.(mp4|mov|webm|m4v)$/i;

type LocalMeta = { duration: number; width: number; height: number; thumb: string | null };

type ContentType = "talk" | "stream";

export function NewProject({ initialType }: { initialType?: ContentType }) {
  const router = useRouter();
  const params = useSearchParams();
  const [contentType, setContentType] = useState<ContentType>(initialType ?? (params.get("type") === "stream" ? "stream" : "talk"));
  const isStream = contentType === "stream";
  const caps = useCaps();
  const [ytUrl, setYtUrl] = useState(params.get("url") ?? "");
  const [yt, setYt] = useState<YTMeta | null>(null);
  const [ytBusy, setYtBusy] = useState(false);
  const [ytErr, setYtErr] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [meta, setMeta] = useState<LocalMeta | null>(null);
  const [srt, setSrt] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [language, setLanguage] = useState("auto");
  const { user } = useAuth();
  const [preset, setPreset] = useState<string>(user?.preferences?.clip_length ?? "30-45");
  const [maxClips, setMaxClips] = useState<number>(user?.preferences?.clip_count ?? 6);
  const [rights, setRights] = useState(false);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState<"" | "upload" | "start">("");
  const [pct, setPct] = useState(0);
  const [err, setErr] = useState("");
  const [stats, setStats] = useState<Stats | null>(null);
  const abortRef = useRef<() => void>(() => {});

  useEffect(() => {
    api<Stats>("/stats").then(setStats).catch(() => {});
  }, []);

  const lookup = useCallback(async (u: string) => {
    setYtErr("");
    setYt(null);
    if (!u.trim()) return;
    if (!YT_RE.test(u)) return setYtErr("That doesn't look like a YouTube video link.");
    setYtBusy(true);
    try {
      const m = await api<YTMeta>(`/youtube/metadata?url=${encodeURIComponent(u)}`);
      setYt(m);
      if (m.title) setTitle((t) => t || m.title!);
    } catch (e) {
      setYtErr((e as Error).message);
    } finally {
      setYtBusy(false);
    }
  }, []);

  useEffect(() => {
    const u = params.get("url");
    if (u) lookup(u);
  }, [params, lookup]);

  const pickFile = (f: File | null) => {
    setErr("");
    setMeta(null);
    if (!f) return setFile(null);
    if (!VIDEO_EXT.test(f.name)) return setErr("Unsupported file type. Choose an MP4, MOV or WebM video.");
    setFile(f);
    if (!title) setTitle(f.name.replace(/\.[^.]+$/, ""));
    // read duration / resolution / a poster frame locally, before uploading
    const url = URL.createObjectURL(f);
    const v = document.createElement("video");
    v.preload = "metadata";
    v.muted = true;
    v.src = url;
    v.onloadedmetadata = () => {
      const m: LocalMeta = { duration: v.duration, width: v.videoWidth, height: v.videoHeight, thumb: null };
      setMeta(m);
      v.currentTime = Math.min(5, v.duration * 0.1);
    };
    v.onseeked = () => {
      try {
        const c = document.createElement("canvas");
        c.width = 320;
        c.height = Math.round((320 * v.videoHeight) / Math.max(1, v.videoWidth));
        c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height);
        const thumb = c.toDataURL("image/jpeg", 0.7);
        setMeta((m) => (m ? { ...m, thumb } : m));
      } catch {}
      URL.revokeObjectURL(url);
    };
    v.onerror = () => URL.revokeObjectURL(url);
  };

  const q = stats?.quota;
  const needMin = meta ? meta.duration / 60 : 0;
  const overQuota = !!(q && !q.unlimited && meta && q.minutes_remaining !== null && needMin > q.minutes_remaining + 0.01);

  const submit = async (processNow: boolean) => {
    setErr("");
    if (processNow && !file) return setErr("Upload the video file to process it. Clip Farm can't download videos from YouTube.");
    if (processNow && !rights) return setErr("Please confirm you own this video or are authorised to use it.");
    if (!file && !yt) return setErr("Add a video file or a YouTube link.");
    const form = new FormData();
    form.set("title", title);
    form.set("language", language);
    form.set("duration_preset", preset);
    form.set("max_clips", String(maxClips));
    form.set("content_type", contentType);
    if (yt) form.set("youtube_url", yt.url);
    if (file) form.set("file", file);
    if (srt) form.set("captions", srt);
    setBusy("upload");
    setPct(0);
    try {
      const up = upload<Project>("/projects", form, setPct);
      abortRef.current = up.abort;
      const project = await up.promise;
      if (processNow) {
        setBusy("start");
        await api<Job>(`/projects/${project.id}/process`, { method: "POST", json: { rights_confirmed: true } });
      }
      router.push(`/projects/${project.id}`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy("");
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-5 py-8 lg:px-8">
      <PageHeader
        back={<Link href="/dashboard" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-fg"><ArrowLeft className="size-4" /> Dashboard</Link>}
        title={isStream ? "Stream clips" : "New project"}
        sub={isStream
          ? "Upload a stream VOD you own (GTA, any game). Each clip puts the streamer's facecam on top and the gameplay below."
          : "Upload a long video you own. We'll suggest the best short clips from it."}
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="What kind of video is this?">
        {([
          ["talk", Mic, "Talking video", "Podcasts, interviews, vlogs. AI keeps the speaker in frame."],
          ["stream", Gamepad2, "Gaming stream", "Facecam on top, gameplay below. Picks hype moments: chases, fails, reactions."],
        ] as const).map(([v, Icon, t, d]) => (
          <button key={v} type="button" role="radio" aria-checked={contentType === v} onClick={() => setContentType(v)}
            className={clsx("flex items-start gap-3 rounded-xl border p-3.5 text-left transition-colors", contentType === v ? "border-accent bg-accent-soft" : "border-line bg-surface hover:border-line-strong")}>
            {v === "stream" ? <StreamLayoutArt active={contentType === v} /> : <Icon className="mt-0.5 size-5 shrink-0 text-accent" />}
            <span>
              <span className="flex items-center gap-1.5 text-sm font-semibold">{v === "stream" && <Icon className="size-4 text-accent" />}{t}</span>
              <span className="mt-0.5 block text-xs text-muted">{d}</span>
            </span>
          </button>
        ))}
      </div>

      {caps?.transcription_demo && (
        <Alert tone="warn" className="mb-6">
          <strong>Demo transcription mode.</strong> This server has no speech model installed, so videos get placeholder captions.
          Clip cutting, reframing and rendering are still real. To get a real transcript, attach an SRT/VTT file below or ask the admin to install faster-whisper.
        </Alert>
      )}

      <div className="space-y-5">
        <Card className="p-5">
          <h2 className="text-[15px] font-semibold">1. Source video</h2>

          <div className="mt-4">
            <Label htmlFor="yt" hint="optional: fills in title & thumbnail">YouTube link</Label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Link2 className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
                <Input id="yt" value={ytUrl} onChange={(e) => setYtUrl(e.target.value)} onBlur={() => ytUrl !== (yt?.url ?? "") && lookup(ytUrl)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), lookup(ytUrl))} placeholder="https://www.youtube.com/watch?v=…" className="pl-9" />
              </div>
              <Button variant="secondary" onClick={() => lookup(ytUrl)} loading={ytBusy} disabled={!ytUrl.trim()}>Look up</Button>
            </div>
            {ytErr && <p className="mt-2 text-xs text-bad">{ytErr}</p>}
            {yt && (
              <div className="mt-3 flex gap-3 rounded-lg border border-line bg-surface-2 p-2.5">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={yt.thumbnail_url} alt="" className="aspect-video w-28 shrink-0 rounded bg-surface-3 object-cover" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
                <div className="min-w-0 flex-1 text-sm">
                  <p className="line-clamp-2 font-medium">{yt.title ?? "YouTube video"}</p>
                  <p className="mt-0.5 text-xs text-muted">{yt.author}{yt.duration_s ? ` · ${fmtTime(yt.duration_s)}` : ""}</p>
                  <p className="mt-1.5 text-xs text-faint">Only metadata was fetched. Upload your own copy of this video below to process it.</p>
                </div>
                <button onClick={() => { setYt(null); setYtUrl(""); }} className="self-start text-faint hover:text-fg" aria-label="Remove YouTube link"><X className="size-4" /></button>
              </div>
            )}
          </div>

          <div className="mt-5">
            <Label hint="MP4, MOV or WebM">Video file</Label>
            {file ? (
              <div className="flex items-center gap-3 rounded-lg border border-line bg-surface-2 p-2.5">
                {meta?.thumb ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={meta.thumb} alt="" className="aspect-video w-28 shrink-0 rounded object-cover" />
                ) : (
                  <div className="grid aspect-video w-28 shrink-0 place-items-center rounded bg-surface-3"><FileVideo className="size-5 text-faint" /></div>
                )}
                <div className="min-w-0 flex-1 text-sm">
                  <p className="truncate font-medium">{file.name}</p>
                  <p className="tabular mt-0.5 text-xs text-muted">
                    {(file.size / 1024 / 1024).toFixed(1)} MB
                    {meta && ` · ${fmtTime(meta.duration)} · ${meta.width}×${meta.height}`}
                  </p>
                </div>
                <button onClick={() => pickFile(null)} disabled={!!busy} className="text-faint hover:text-fg" aria-label="Remove file"><X className="size-4" /></button>
              </div>
            ) : (
              <label
                onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => { e.preventDefault(); setDrag(false); pickFile(e.dataTransfer.files[0] ?? null); }}
                className={clsx(
                  "flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed px-4 py-10 text-center transition-colors",
                  drag ? "border-accent bg-accent-soft" : "border-line-strong bg-surface-2/50 hover:border-faint",
                )}
              >
                <UploadCloud className="size-6 text-muted" />
                <span className="mt-2 text-sm font-medium">Drop your video here, or click to browse</span>
                <span className="mt-1 text-xs text-faint">Up to {stats?.quota.unlimited ? "4 GB" : "1 GB"} · your own or licensed footage only</span>
                <input type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.m4v" className="sr-only" onChange={(e) => pickFile(e.target.files?.[0] ?? null)} />
              </label>
            )}
          </div>

          <div className="mt-5">
            <Label hint="optional: .srt or .vtt">Your own captions</Label>
            <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-muted transition-colors hover:border-line-strong">
              <Captions className="size-4" />
              <span className="flex-1 truncate">{srt ? srt.name : "Use an existing transcript instead of AI transcription"}</span>
              {srt && <button onClick={(e) => { e.preventDefault(); setSrt(null); }} aria-label="Remove captions"><X className="size-4" /></button>}
              <input type="file" accept=".srt,.vtt" className="sr-only" onChange={(e) => setSrt(e.target.files?.[0] ?? null)} />
            </label>
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="text-[15px] font-semibold">2. Clip settings</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label htmlFor="title">Project title</Label>
              <Input id="title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Podcast ep. 42" maxLength={300} />
            </div>
            <div>
              <Label htmlFor="lang">Spoken language</Label>
              <Select id="lang" value={language} onChange={(e) => setLanguage(e.target.value)}>
                {LANGUAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </div>
            <div>
              <Label hint="1–12">How many clips</Label>
              <div className="flex items-center gap-3">
                <Stepper value={maxClips} onChange={setMaxClips} min={1} max={12} label="How many clips" />
                <span className="text-sm text-muted">{maxClips === 1 ? "clip" : "clips"} from this video</span>
              </div>
            </div>
          </div>
          <div className="mt-4">
            <Label>Clip length</Label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {PRESETS.map((p) => (
                <button key={p.value} type="button" onClick={() => setPreset(p.value)} aria-pressed={preset === p.value}
                  className={clsx("rounded-lg border px-3 py-2.5 text-left transition-colors", preset === p.value ? "border-accent bg-accent-soft" : "border-line bg-surface hover:border-line-strong")}>
                  <span className="block text-sm font-medium">{p.label}</span>
                  <span className="block text-xs text-faint">{p.hint}</span>
                </button>
              ))}
            </div>
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold"><ShieldCheck className="size-4 text-accent" /> 3. Rights confirmation</h2>
          <label className="mt-4 flex cursor-pointer gap-3 rounded-lg border border-line bg-surface-2/50 p-3.5">
            <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} className="mt-0.5 size-4 shrink-0" />
            <span className="text-sm leading-relaxed text-fg/90">
              I own this video or have permission from the rights holder to edit and republish it, including any music, footage or other third-party content in it.
              <span className="mt-1.5 block text-xs text-muted">
                AI-generated clips don't grant copyright permission or guarantee fair use or fair dealing. We record this confirmation with a timestamp. See the{" "}
                <Link href="/legal/copyright" className="underline" target="_blank">copyright policy</Link>.
              </span>
            </span>
          </label>
        </Card>

        {overQuota && q && (
          <Alert tone="warn">
            This video is {needMin.toFixed(1)} minutes long, but you have {q.minutes_remaining} free minutes left this month. Trim the video before uploading, or wait for the reset on the 1st.
          </Alert>
        )}
        {err && <Alert tone="bad">{err}</Alert>}

        {busy ? (
          <Card className="p-5">
            <div className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-2"><Loader2 className="size-4 animate-spin text-accent" /> {busy === "upload" ? (pct < 1 ? "Uploading…" : "Checking the video…") : "Starting processing…"}</span>
              <span className="tabular text-muted">{Math.round(pct * 100)}%</span>
            </div>
            <Progress value={pct * 100} className="mt-3" />
            {busy === "upload" && pct < 1 && <Button variant="ghost" size="sm" className="mt-3" onClick={() => abortRef.current()}>Cancel upload</Button>}
          </Card>
        ) : (
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={() => submit(false)} disabled={!file && !yt}>Save as draft</Button>
            <Button onClick={() => submit(true)} disabled={!file || !rights || overQuota}>Upload & generate clips</Button>
          </div>
        )}
      </div>
    </div>
  );
}

/** A tiny 9:16 phone showing the stream layout: facecam (30%) over gameplay (70%). */
function StreamLayoutArt({ active }: { active: boolean }) {
  return (
    <span className={clsx("flex h-14 w-8 shrink-0 flex-col overflow-hidden rounded-md border", active ? "border-accent" : "border-line-strong")} aria-hidden>
      <span className="grid h-[30%] place-items-center bg-[linear-gradient(135deg,#3b2a5c,#1e1533)]">
        <span className="size-2 rounded-full bg-[#f2c6a0]" />
      </span>
      <span className="flex-1 bg-[linear-gradient(160deg,#ff7a59,#ff2e88_45%,#3a1c71)]" />
    </span>
  );
}
