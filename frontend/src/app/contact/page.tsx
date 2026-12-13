"use client";

import { Mail, ShieldAlert, Terminal } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { CONTACT_EMAIL, MarketingShell } from "@/components/site";
import { Button, Card } from "@/components/ui";

function Contact() {
  const topic = useSearchParams().get("topic");
  const subject = topic === "creator-plan" ? "Notify me about the Creator plan" : topic === "self-host" ? "Self-hosting Clip Farm" : "Hello";
  return (
    <div className="mx-auto max-w-3xl px-5 py-16">
      <h1 className="text-3xl font-semibold tracking-tight">Contact</h1>
      <p className="mt-2 text-muted">We read every message.</p>
      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        <Card className="p-5">
          <Mail className="size-5 text-accent" />
          <h2 className="mt-3 font-semibold">General & plans</h2>
          <p className="mt-1 text-sm text-muted">Questions, feedback, or to hear when paid plans launch.</p>
          <Button href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}`} variant="secondary" size="sm" className="mt-4">{CONTACT_EMAIL}</Button>
        </Card>
        <Card className="p-5">
          <ShieldAlert className="size-5 text-accent" />
          <h2 className="mt-3 font-semibold">Copyright complaints</h2>
          <p className="mt-1 text-sm text-muted">Report material you believe infringes your rights.</p>
          <Button href="/legal/copyright#report" variant="secondary" size="sm" className="mt-4">Open the report form</Button>
        </Card>
      </div>
      {topic === "self-host" && (
        <Card className="mt-4 p-5">
          <Terminal className="size-5 text-accent" />
          <h2 className="mt-3 font-semibold">Self-hosting</h2>
          <p className="mt-1 text-sm text-muted">Clip Farm runs with Docker Compose (Postgres, Redis, API, worker, web). Clone the repository and run:</p>
          <pre className="mt-3 overflow-x-auto rounded-lg bg-surface-2 p-3 font-mono text-xs text-fg/90">cp .env.example .env{"\n"}docker compose up --build</pre>
          <p className="mt-3 text-sm text-muted">The README covers GPU Whisper, connecting an LLM (Groq, OpenRouter or a local Ollama) and S3-compatible storage.</p>
        </Card>
      )}
    </div>
  );
}

export default function Page() {
  return (
    <MarketingShell>
      <Suspense>
        <Contact />
      </Suspense>
    </MarketingShell>
  );
}
