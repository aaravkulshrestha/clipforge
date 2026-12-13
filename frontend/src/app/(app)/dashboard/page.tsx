"use client";

import { CountUp, Stagger, StaggerItem } from "@/components/motion";
import { ArrowRight, Calendar, Clapperboard, Clock, FileDown, FolderOpen, Loader2, Plus, Scissors, Search, Video, Zap } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ProjectCard } from "@/components/project-card";
import { Alert, Button, Card, Progress } from "@/components/ui";
import { api, fmtDate } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { Job, Project, Stats } from "@/lib/types";

export default function Dashboard() {
  const { user } = useAuth();
  const router = useRouter();
  const [stats, setStats] = useState<Stats | null>(null);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const search = useRef<HTMLInputElement>(null);

  const load = () =>
    Promise.all([api<Stats>("/stats"), api<Project[]>("/projects"), api<Job[]>("/jobs?limit=8")])
      .then(([s, p, j]) => {
        setStats(s);
        setProjects(p);
        setJobs(j);
      })
      .catch((e) => setErr(e.message));

  useEffect(() => {
    load();
  }, []);

  // keep the queue live while something is running
  const active = jobs.some((j) => j.status === "running" || j.status === "queued");
  useEffect(() => {
    if (!active) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [active]);

  // Ctrl/⌘+K focuses search
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const quota = stats?.quota;
  const first = user?.name?.trim().split(" ")[0];
  const titleOf = (id: string | null) => projects?.find((p) => p.id === id)?.title ?? "Deleted project";
  const running = jobs.filter((j) => j.status === "running" || j.status === "queued");
  const history = jobs.filter((j) => j.status === "done" || j.status === "failed").slice(0, 5);

  return (
    <div className="mx-auto max-w-[1480px] px-5 pt-6 lg:px-10">
      <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="display text-[44px] sm:text-[64px]">
            Hi{first ? ", " : ""}
            {first && <span className="grad-text">{first}</span>} <span className="inline-block origin-[70%_70%] animate-[wave_1.6s_ease-in-out_1]">👋</span>
          </h1>
          <p className="mt-3 text-[17px] text-muted">Your projects and what&apos;s left on your free plan this month.</p>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            router.push(`/projects${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`);
          }}
          className="glass flex h-12 w-full items-center gap-3 rounded-full px-4 lg:w-[420px]"
        >
          <Search className="size-[18px] shrink-0 text-muted" />
          <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search projects, clips…" className="h-full flex-1 bg-transparent text-sm outline-none placeholder:text-faint" aria-label="Search projects" />
          <kbd className="hidden rounded-md border border-line bg-inset px-1.5 py-0.5 font-mono text-[10px] text-faint sm:block">Ctrl K</kbd>
        </form>
      </div>

      {err && <Alert tone="bad" className="mt-6">{err}</Alert>}

      <div className="mt-10 grid gap-5 lg:grid-cols-[1fr_1fr_1.35fr]">
        <Stat icon={Video} label="Videos processed" value={stats?.videos_processed} art={<Scissors className="size-28 rotate-12 text-fg/[0.05]" />} />
        <Stat icon={Clapperboard} label="Clips generated" value={stats?.clips_generated} art={<Clapperboard className="size-28 -rotate-6 text-fg/[0.05]" />} />
        <Card className="relative overflow-hidden p-6">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-3 text-[15px] font-medium">
              <span className="grid size-10 place-items-center rounded-xl bg-accent-soft"><Clock className="size-5 text-accent-2" /></span>
              Free processing minutes
            </span>
            {quota && <span className="glass inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs text-muted"><Calendar className="size-3.5" /> {quota.period}</span>}
          </div>
          {quota ? (
            quota.unlimited ? (
              <p className="display mt-5 text-[40px]">Unlimited <span className="text-base font-normal text-faint">admin / dev mode</span></p>
            ) : (
              <>
                <p className="tabular mt-5 text-[40px] font-bold leading-none">
                  <span className="grad-text">{quota.minutes_remaining}</span>{" "}
                  <span className="text-lg font-normal text-muted">of {quota.minutes_limit} min left</span>
                </p>
                <Progress value={((quota.minutes_limit - (quota.minutes_remaining ?? 0)) / Math.max(1, quota.minutes_limit)) * 100} className="mt-5" />
                <p className="tabular mt-3 text-sm text-muted">{quota.clips_remaining} of {quota.clips_limit} clips left · resets on the 1st</p>
              </>
            )
          ) : (
            <div className="skeleton mt-5 h-10 w-44 rounded-lg" />
          )}
        </Card>
      </div>

      <div className="mt-12 grid gap-6 lg:grid-cols-[1fr_380px]">
        <section>
          <div className="mb-5 flex items-end justify-between">
            <h2 className="display text-[30px] sm:text-[36px]">Recent Projects</h2>
            {!!projects?.length && (
              <Link href="/projects" className="flex items-center gap-1.5 text-[15px] font-medium text-accent-2 transition-colors hover:text-fg">
                View all <ArrowRight className="size-4" />
              </Link>
            )}
          </div>
          {projects === null ? (
            <div className="grid gap-4 sm:grid-cols-2">{[0, 1].map((i) => <div key={i} className="skeleton aspect-[16/12] rounded-[var(--radius-card)]" />)}</div>
          ) : projects.length ? (
            <Stagger className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{projects.slice(0, 6).map((p) => <StaggerItem key={p.id}><ProjectCard p={p} /></StaggerItem>)}</Stagger>
          ) : (
            <Card className="relative overflow-hidden px-6 py-16 text-center">
              <div className="pointer-events-none absolute -bottom-20 -right-10 size-72 rounded-full bg-accent/20 blur-3xl" />
              <div className="relative mx-auto grid size-16 place-items-center rounded-2xl border border-line-strong bg-accent-soft shadow-[0_0_50px_-10px_rgb(139_92_246/0.9)]">
                <FolderOpen className="size-7 text-accent-2" />
              </div>
              <h3 className="display relative mt-5 text-[28px]">No projects yet</h3>
              <p className="relative mx-auto mt-2 max-w-md text-[15px] text-muted">Upload a video you own and Clip Farm will suggest the best short clips from it.</p>
              <div className="relative mt-7 flex flex-wrap justify-center gap-3">
                <Button href="/projects/new" size="lg"><Plus className="size-5" /> Create your first project</Button>
                <Button href="/downloader" variant="secondary" size="lg"><FileDown className="size-4" /> YouTube → MP4</Button>
              </div>
            </Card>
          )}
          {!!projects?.length && (
            <div className="mt-5 flex flex-wrap gap-3">
              <Button href="/projects/new" size="lg"><Plus className="size-5" /> Create New Project</Button>
              <Button href="/downloader" variant="secondary" size="lg"><FileDown className="size-4" /> YouTube → MP4</Button>
            </div>
          )}
        </section>

        <section>
          <Card className="p-6">
            <div className="grid size-14 place-items-center rounded-2xl border border-line-strong bg-accent-soft shadow-[0_0_40px_-10px_rgb(139_92_246/0.9)]">
              <Zap className="size-6 text-accent-2" />
            </div>
            <h2 className="display mt-4 text-[26px]">Processing Queue</h2>
            {running.length === 0 ? (
              <p className="mt-1.5 text-[15px] text-muted">Your active jobs will appear here.</p>
            ) : (
              <ul className="mt-4 space-y-3">
                {running.map((j) => (
                  <li key={j.id}>
                    <Link href={j.kind === "download" ? "/downloader" : j.clip_id ? `/clips/${j.clip_id}` : `/projects/${j.project_id}`} className="block rounded-2xl border border-line bg-inset p-3.5 transition-colors hover:bg-inset">
                      <div className="flex items-center justify-between gap-2 text-sm">
                        <span className="flex items-center gap-2 truncate font-medium"><Loader2 className="size-4 animate-spin text-accent-2" /> {j.kind === "process" ? "Generate clips" : j.kind === "download" ? "YouTube → MP4" : "Re-render clip"}</span>
                        <span className="tabular text-xs text-muted">{Math.round(j.progress)}%</span>
                      </div>
                      <p className="mt-1 truncate text-xs text-faint">{j.kind === "download" ? j.message : titleOf(j.project_id)}</p>
                      <Progress value={j.progress} className="mt-2.5" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {history.length > 0 && (
              <>
                <h3 className="mt-7 text-xs font-semibold uppercase tracking-[0.16em] text-faint">Recent history</h3>
                <ul className="mt-3 divide-y divide-line">
                  {history.map((j) => (
                    <li key={j.id}>
                      <Link href={j.kind === "download" ? "/downloader" : j.clip_id ? `/clips/${j.clip_id}` : `/projects/${j.project_id}`} className="-mx-2 block rounded-xl px-2 py-2.5 transition-colors hover:bg-hover">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm">{j.kind === "process" ? "Generate clips" : j.kind === "download" ? "YouTube → MP4" : "Re-render clip"}</span>
                          <span className={`text-xs ${j.status === "failed" ? "text-bad" : "text-ok"}`}>{j.status}</span>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-faint">{j.kind === "download" ? "Downloader" : titleOf(j.project_id)} · {fmtDate(j.created_at)}</p>
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>
        </section>
      </div>
    </div>
  );
}

function Stat({ icon: Icon, label, value, art }: { icon: React.ElementType; label: string; value?: number; art: React.ReactNode }) {
  return (
    <Card className="relative overflow-hidden p-6">
      <div className="pointer-events-none absolute -bottom-6 right-4">{art}</div>
      <span className="grid size-10 place-items-center rounded-xl bg-accent-soft"><Icon className="size-5 text-accent-2" /></span>
      <p className="mt-4 text-[15px] font-medium">{label}</p>
      {value === undefined ? <div className="skeleton mt-3 h-10 w-16 rounded-lg" /> : <p className="tabular mt-2 text-[44px] font-bold leading-none"><CountUp value={value} /></p>}
    </Card>
  );
}
