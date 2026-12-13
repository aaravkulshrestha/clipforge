"use client";

import { Stagger, StaggerItem } from "@/components/motion";
import { FolderOpen, Plus, Search } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { ProjectCard } from "@/components/project-card";
import { Alert, Button, Card, EmptyState, Input, Segmented } from "@/components/ui";
import { api } from "@/lib/api";
import type { Project } from "@/lib/types";

export default function Page() {
  return (
    <Suspense>
      <Projects />
    </Suspense>
  );
}

function Projects() {
  const initialQ = useSearchParams().get("q") ?? "";
  const [rows, setRows] = useState<Project[] | null>(null);
  const [q, setQ] = useState(initialQ);
  const [filter, setFilter] = useState<"all" | "ready" | "active" | "failed">("all");
  const [err, setErr] = useState("");

  useEffect(() => {
    api<Project[]>("/projects").then(setRows).catch((e) => setErr(e.message));
  }, []);

  const shown = useMemo(
    () =>
      (rows ?? []).filter(
        (p) =>
          p.title.toLowerCase().includes(q.toLowerCase()) &&
          (filter === "all" ||
            (filter === "ready" && p.status === "ready") ||
            (filter === "failed" && p.status === "failed") ||
            (filter === "active" && ["draft", "queued", "processing"].includes(p.status))),
      ),
    [rows, q, filter],
  );

  return (
    <div className="mx-auto max-w-[1480px] px-5 py-8 lg:px-10">
      <PageHeader title="Projects" sub="Every video you've uploaded and the clips made from it." actions={<Button href="/projects/new"><Plus className="size-4" /> New project</Button>} />
      {err && <Alert tone="bad" className="mb-6">{err}</Alert>}
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search projects" className="pl-9" aria-label="Search projects" />
        </div>
        <Segmented value={filter} onChange={setFilter} options={[{ value: "all", label: "All" }, { value: "ready", label: "Ready" }, { value: "active", label: "In progress" }, { value: "failed", label: "Failed" }]} />
      </div>
      {rows === null ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="skeleton aspect-[16/12] rounded-[var(--radius-card)]" />)}</div>
      ) : shown.length ? (
        <Stagger className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{shown.map((p) => <StaggerItem key={p.id}><ProjectCard p={p} /></StaggerItem>)}</Stagger>
      ) : (
        <Card>
          <EmptyState icon={FolderOpen} title={rows.length ? "No matching projects" : "No projects yet"} action={!rows.length && <Button href="/projects/new"><Plus className="size-4" /> New project</Button>}>
            {rows.length ? "Try a different search or filter." : "Upload a video you own to get started."}
          </EmptyState>
        </Card>
      )}
    </div>
  );
}
