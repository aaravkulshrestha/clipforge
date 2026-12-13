"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useRequireAuth } from "@/lib/auth";
import type { Capabilities } from "@/lib/types";
import { AnimatePresence } from "framer-motion";
import { FloatingNav } from "./nav";
import { Onboarding } from "./onboarding";
import { Spinner } from "./ui";

const CapsCtx = createContext<Capabilities | null>(null);
export const useCaps = () => useContext(CapsCtx);

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading } = useRequireAuth();
  const [caps, setCaps] = useState<Capabilities | null>(null);

  useEffect(() => {
    api<Capabilities>("/capabilities").then(setCaps).catch(() => {});
  }, []);

  if (loading || !user)
    return (
      <div className="grid min-h-dvh place-items-center">
        <Spinner />
      </div>
    );

  return (
    <CapsCtx.Provider value={caps}>
      <div className="min-h-dvh">
        <FloatingNav mode="app" />
        <main className="pb-16">{children}</main>
      </div>
      <AnimatePresence>{!user.onboarded && <Onboarding key="onboarding" />}</AnimatePresence>
    </CapsCtx.Provider>
  );
}

export function PageHeader({ title, sub, actions, back }: { title: React.ReactNode; sub?: React.ReactNode; actions?: React.ReactNode; back?: React.ReactNode }) {
  return (
    <div className="mb-8">
      {back}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="display text-[34px] sm:text-[40px]">{title}</h1>
          {sub && <div className="mt-2 text-[15px] text-muted">{sub}</div>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
      </div>
    </div>
  );
}

/** Small "which AI is active" line, shown where it matters (new project, admin). */
export function EngineStatus({ className }: { className?: string }) {
  const caps = useCaps();
  if (!caps) return null;
  return (
    <p className={className ?? "text-xs text-faint"}>
      Speech: <span className={caps.transcription_demo ? "text-warn" : "text-fg/80"}>{caps.transcription_demo ? "demo mode" : caps.transcriber.replace("faster-whisper:", "whisper ")}</span>
      {" · "}Moments: <span className="text-fg/80">{caps.highlights.startsWith("llm") ? "LLM" : "heuristic"}</span>
    </p>
  );
}
