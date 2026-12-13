"use client";

import clsx from "clsx";
import { Clapperboard, Film } from "lucide-react";
import Link from "next/link";
import { fmtDate, fmtTime } from "@/lib/api";
import type { Project } from "@/lib/types";
import { Badge } from "./ui";

export function StatusBadge({ status }: { status: Project["status"] }) {
  const map = {
    draft: ["neutral", "Draft"], queued: ["accent", "Queued"], processing: ["accent", "Processing"],
    ready: ["ok", "Ready"], failed: ["bad", "Failed"],
  } as const;
  const [tone, label] = map[status];
  return (
    <Badge tone={tone}>
      {(status === "processing" || status === "queued") && <span className="size-1.5 animate-pulse rounded-full bg-current" />}
      {label}
    </Badge>
  );
}

export function projectThumb(p: Project) {
  if (p.has_thumb) return `/api/projects/${p.id}/thumb?v=${encodeURIComponent(p.updated_at)}`;
  return p.thumbnail_url;
}

export function ProjectCard({ p }: { p: Project }) {
  const thumb = projectThumb(p);
  return (
    <Link href={`/projects/${p.id}`} className="glass spotlight lift group block overflow-hidden rounded-[var(--radius-card)] hover:border-line-strong">
      <div className="relative aspect-video bg-inset">
        {thumb ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={thumb} alt="" className="size-full object-cover opacity-90 transition-opacity group-hover:opacity-100" loading="lazy" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
        ) : (
          <div className="grid size-full place-items-center">
            <Film className="size-6 text-faint" />
          </div>
        )}
        {p.duration_s > 0 && (
          <span className="tabular absolute bottom-2 right-2 rounded bg-black/70 px-1.5 py-0.5 text-[11px] font-medium text-white">{fmtTime(p.duration_s)}</span>
        )}
      </div>
      <div className="p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="line-clamp-1 text-sm font-medium">{p.title}</h3>
          <StatusBadge status={p.status} />
        </div>
        <div className="mt-1.5 flex items-center gap-3 text-xs text-faint">
          <span>{fmtDate(p.created_at)}</span>
          <span className={clsx("inline-flex items-center gap-1", p.clip_count && "text-muted")}>
            <Clapperboard className="size-3.5" /> {p.clip_count} clip{p.clip_count === 1 ? "" : "s"}
          </span>
          {p.is_demo && <Badge tone="warn">demo</Badge>}
        </div>
      </div>
    </Link>
  );
}
