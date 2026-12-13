"use client";

import clsx from "clsx";
import { AlertTriangle, CheckCircle2, Download, Link2, Loader2, MonitorPlay, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { Confirm } from "@/components/modal";
import { useToast } from "@/components/toast";
import { Alert, Badge, Button, Card, EmptyState, Input, Progress, Segmented, Spinner } from "@/components/ui";
import { api, fmtDate, fmtTime } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { DownloadItem, DownloaderStatus } from "@/lib/types";

const YT_RE = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/;
type Quality = "best" | "1080" | "720" | "480";

export default function DownloaderPage() {
  const toast = useToast();
  const [status, setStatus] = useState<DownloaderStatus | null>(null);
  const [items, setItems] = useState<DownloadItem[] | null>(null);
  const [url, setUrl] = useState("");
  const [quality, setQuality] = useState<Quality>("best");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [del, setDel] = useState<DownloadItem | null>(null);
  const [setup, setSetup] = useState<{ job_id: string; status: string; message: string; progress: number; error?: string | null } | null>(null);
  const { user } = useAuth();

  const load = useCallback(async () => {
    try {
      setItems(await api<DownloadItem[]>("/downloads"));
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => {
    api<DownloaderStatus>("/downloads/status").then(setStatus).catch((e) => setErr(e.message));
    load();
  }, [load]);

  // poll the one-click setup job
  useEffect(() => {
    if (!setup || (setup.status !== "queued" && setup.status !== "running")) return;
    const t = setInterval(async () => {
      try {
        const s = await api<typeof setup>(`/downloads/setup/${setup.job_id}`);
        setSetup(s);
        if (s && s.status === "done") {
          toast("Downloader is ready");
          api<DownloaderStatus>("/downloads/status").then(setStatus).catch(() => {});
        }
        if (s && s.status === "failed") toast("Setup failed", "bad");
      } catch {}
    }, 2000);
    return () => clearInterval(t);
  }, [setup, toast]);

  const startSetup = async () => {
    setErr("");
    try {
      setSetup(await api("/downloads/setup", { method: "POST" }));
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const active = items?.some((d) => d.status === "queued" || d.status === "running");
  useEffect(() => {
    if (!active) return;
    const t = setInterval(load, 1500);
    return () => clearInterval(t);
  }, [active, load]);

  // toast when something finishes while the page is open
  const [seen, setSeen] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!items) return;
    for (const d of items) {
      const prev = seen[d.id];
      if (prev && prev !== d.status && (prev === "running" || prev === "queued")) {
        if (d.status === "done") toast(`Downloaded “${d.title ?? "video"}”`);
        if (d.status === "failed") toast("Download failed", "bad");
      }
    }
    setSeen(Object.fromEntries(items.map((d) => [d.id, d.status])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    if (!YT_RE.test(url.trim())) return setErr("Paste a link to a single YouTube video (youtube.com/watch?v=…, youtu.be/…, or /shorts/…).");
    setBusy(true);
    try {
      await api("/downloads", { method: "POST", json: { url: url.trim(), quality } });
      setUrl("");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!del) return;
    try {
      await api(`/downloads/${del.id}`, { method: "DELETE" });
      setItems((x) => x?.filter((d) => d.id !== del.id) ?? null);
      toast("Download deleted");
    } catch (e) {
      toast((e as Error).message, "bad");
    } finally {
      setDel(null);
    }
  };

  const disabled = !status?.ready;

  return (
    <div className="mx-auto max-w-4xl px-5 py-8 lg:px-8">
      <PageHeader title="YouTube → MP4" sub="Paste a YouTube link and download the video as an MP4 file." />

      {status && !status.enabled && <Alert tone="warn" className="mb-5">The downloader is turned off on this server (YOUTUBE_DOWNLOADER=false).</Alert>}
      {status?.enabled && status.problems.length > 0 && (
        <Alert tone="warn" className="mb-5">
          <strong>The downloader isn&apos;t set up yet.</strong>
          <ul className="mt-1 list-disc pl-4">
            {status.problems.map((p) => <li key={p}>{p}</li>)}
          </ul>
          {setup && (setup.status === "queued" || setup.status === "running") ? (
            <div className="mt-3">
              <div className="mb-1.5 flex items-center justify-between text-xs"><span className="flex items-center gap-1.5"><Loader2 className="size-3.5 animate-spin" /> {setup.message}</span><span className="tabular">{Math.round(setup.progress)}%</span></div>
              <Progress value={setup.progress} />
            </div>
          ) : setup?.status === "failed" ? (
            <p className="mt-2 text-bad">{setup.error}</p>
          ) : null}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {user?.is_admin ? (
              <Button size="sm" variant="accent" onClick={startSetup} loading={setup?.status === "queued" || setup?.status === "running"}>
                <Download className="size-3.5" /> Set up now (installs yt-dlp{status.js_runtime ? "" : " + Deno"})
              </Button>
            ) : (
              <span className="text-xs">Ask an admin to open this page and click “Set up now”.</span>
            )}
            <span className="text-xs text-faint">Takes about a minute. No restart needed.</span>
          </div>
        </Alert>
      )}

      <Card className="p-5">
        <form onSubmit={start} className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Link2 className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
              <Input value={url} onChange={(e) => { setUrl(e.target.value); setErr(""); }} placeholder="https://www.youtube.com/watch?v=…" className="h-11 pl-9" aria-label="YouTube link" disabled={disabled} />
            </div>
            <Button type="submit" size="lg" className="h-11" loading={busy} disabled={disabled || !url.trim()}>
              <Download className="size-4" /> Download MP4
            </Button>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <Segmented value={quality} onChange={setQuality} options={[{ value: "best", label: "Best" }, { value: "1080", label: "1080p" }, { value: "720", label: "720p" }, { value: "480", label: "480p" }]} />
            {status && (
              <span className="text-xs text-faint">
                {status.yt_dlp ? `yt-dlp ${status.yt_dlp}` : "yt-dlp not installed"} · JS runtime: {status.js_runtime ?? "none"}
              </span>
            )}
          </div>
          {err && <Alert tone="bad">{err}</Alert>}
        </form>
      </Card>

      <h2 className="mb-3 mt-8 text-[15px] font-semibold">Your downloads</h2>
      {items === null ? (
        <div className="grid place-items-center py-10"><Spinner /></div>
      ) : items.length === 0 ? (
        <Card><EmptyState icon={MonitorPlay} title="No downloads yet">Paste a YouTube link above to get an MP4.</EmptyState></Card>
      ) : (
        <div className="space-y-3">
          {items.map((d) => {
            const running = d.status === "queued" || d.status === "running";
            return (
              <Card key={d.id} className="flex flex-col gap-4 p-3.5 sm:flex-row sm:items-center">
                <div className="relative aspect-video w-full shrink-0 overflow-hidden rounded-lg bg-surface-2 sm:w-40">
                  {d.thumbnail && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={d.thumbnail} alt="" className="size-full object-cover" loading="lazy" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
                  )}
                  {d.duration ? <span className="tabular absolute bottom-1.5 right-1.5 rounded bg-black/75 px-1 py-0.5 text-[10px] font-medium text-white">{fmtTime(d.duration)}</span> : null}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start gap-2">
                    <p className="line-clamp-2 text-sm font-medium">{d.title ?? d.url}</p>
                  </div>
                  <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-faint">
                    <Badge>{d.quality === "best" ? "Best quality" : `${d.quality}p`}</Badge>
                    {d.created_at && <span>{fmtDate(d.created_at)}</span>}
                    {d.bytes ? <span className="tabular">{(d.bytes / 1048576).toFixed(1)} MB</span> : null}
                  </p>
                  {running && (
                    <div className="mt-2.5">
                      <div className="mb-1.5 flex items-center justify-between text-xs">
                        <span className="flex items-center gap-1.5 text-muted"><Loader2 className="size-3.5 animate-spin text-accent" /> {d.message || "Waiting"}</span>
                        <span className="tabular text-faint">{Math.round(d.progress)}%</span>
                      </div>
                      <Progress value={d.progress} />
                    </div>
                  )}
                  {d.status === "failed" && <p className="mt-2 flex gap-1.5 text-xs text-bad"><AlertTriangle className="mt-px size-3.5 shrink-0" /> {d.error}</p>}
                  {d.status === "done" && <p className="mt-2 flex items-center gap-1.5 text-xs text-ok"><CheckCircle2 className="size-3.5" /> Ready</p>}
                </div>
                <div className={clsx("flex shrink-0 gap-2", running && "opacity-60")}>
                  {d.has_file && <Button href={`/api/downloads/${d.id}/file?download=true`} size="sm"><Download className="size-3.5" /> MP4</Button>}
                  <Button variant="ghost" size="sm" onClick={() => setDel(d)} disabled={running} aria-label="Delete download"><Trash2 className="size-3.5" /></Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Confirm open={!!del} onClose={() => setDel(null)} onConfirm={remove} danger title="Delete this download?" confirmLabel="Delete">
        This removes the MP4 file from Clip Farm&apos;s storage. Copies you already saved to your computer aren&apos;t affected.
      </Confirm>
    </div>
  );
}
