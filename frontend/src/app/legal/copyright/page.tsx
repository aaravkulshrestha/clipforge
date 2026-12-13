"use client";

import { useState } from "react";
import { CONTACT_EMAIL } from "@/components/site";
import { Alert, Button, Card, Input, Label, Textarea } from "@/components/ui";
import { api } from "@/lib/api";

export default function CopyrightPage() {
  return (
    <>
      <article className="prose-legal">
        <h1 className="text-3xl font-semibold tracking-tight">Copyright policy</h1>
        <p className="mt-2 text-sm text-faint">Last updated: November 2026</p>

        <h2>Our approach</h2>
        <ul>
          <li><strong>No YouTube downloading.</strong> Clip Farm doesn&apos;t download, rip or stream media from YouTube or any other platform, and doesn&apos;t get around DRM or download protections. A YouTube link is only used to show the public title and thumbnail.</li>
          <li><strong>You confirm your rights.</strong> Before any video is processed, you must confirm that you own it or are authorised to use it. We keep a record of each confirmation.</li>
          <li><strong>No watermark removal.</strong> Clip Farm doesn&apos;t remove watermarks, logos or credits from source videos.</li>
          <li><strong>Third-party rights stay in place.</strong> Music, footage, images and other material in your video keep their own rights. Clips that contain them may need separate licences.</li>
        </ul>

        <h2>AI clips and fair use</h2>
        <p>
          Making a clip with Clip Farm doesn&apos;t give you permission to use someone else&apos;s work, and doesn&apos;t mean the use counts as
          &ldquo;fair use&rdquo; (US) or &ldquo;fair dealing&rdquo; (UK, India, Canada and others). Those depend on the facts of each case.
          When you&apos;re unsure, get permission or legal advice.
        </p>

        <h2>Getting your own videos from YouTube</h2>
        <p>If the video is on your own channel, you can download the original from YouTube Studio → Content → (video) → Download, then upload that file to Clip Farm.</p>

        <h2>Reporting infringement</h2>
        <p>
          If you believe Clip Farm has been used to process material that infringes your copyright, send a report using the form below or email{" "}
          <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>. Please include the work you own, where the infringing material is, and how to contact you.
          We review every report, remove infringing material and may close the accounts of repeat infringers.
        </p>
      </article>
      <ReportForm />
    </>
  );
}

function ReportForm() {
  const [f, setF] = useState({ reporter_name: "", reporter_email: "", work_description: "", infringing_reference: "", good_faith: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ref, setRef] = useState("");
  const set = (k: keyof typeof f, v: string | boolean) => setF((x) => ({ ...x, [k]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    if (!f.good_faith) return setErr("Please confirm the good-faith statement.");
    setBusy(true);
    try {
      const r = await api<{ reference: string }>("/legal/copyright-report", { method: "POST", json: f });
      setRef(r.reference);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card id="report" className="mt-10 scroll-mt-24 p-6">
      <h2 className="text-lg font-semibold">Copyright complaint</h2>
      {ref ? (
        <Alert tone="ok" className="mt-4">Thanks. Your report reference is <strong>{ref}</strong>. We&apos;ll review it and reply by email.</Alert>
      ) : (
        <form onSubmit={submit} className="mt-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div><Label htmlFor="rn">Your full name</Label><Input id="rn" required minLength={2} value={f.reporter_name} onChange={(e) => set("reporter_name", e.target.value)} /></div>
            <div><Label htmlFor="re">Email</Label><Input id="re" type="email" required value={f.reporter_email} onChange={(e) => set("reporter_email", e.target.value)} /></div>
          </div>
          <div><Label htmlFor="rw">The copyrighted work you own</Label><Textarea id="rw" required minLength={10} rows={3} value={f.work_description} onChange={(e) => set("work_description", e.target.value)} placeholder="Title, original URL, and a description of the work" /></div>
          <div><Label htmlFor="ri">Where the infringing material is</Label><Textarea id="ri" required minLength={3} rows={3} value={f.infringing_reference} onChange={(e) => set("infringing_reference", e.target.value)} placeholder="Links to the published clips, account names, or other details" /></div>
          <label className="flex gap-3 text-sm text-fg/90">
            <input type="checkbox" checked={f.good_faith} onChange={(e) => set("good_faith", e.target.checked)} className="mt-0.5 size-4 shrink-0" />
            I believe in good faith that this use isn&apos;t authorised by the copyright owner, its agent or the law, and the information in this report is accurate.
          </label>
          {err && <Alert tone="bad">{err}</Alert>}
          <Button type="submit" loading={busy}>Submit report</Button>
        </form>
      )}
    </Card>
  );
}
