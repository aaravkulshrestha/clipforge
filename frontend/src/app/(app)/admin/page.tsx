"use client";

import { useCallback, useEffect, useState } from "react";
import { PageHeader, useCaps } from "@/components/app-shell";
import { useToast } from "@/components/toast";
import { Alert, Badge, Button, Card, Input, Label, Select, Spinner, Toggle } from "@/components/ui";
import { api, fmtDate } from "@/lib/api";
import { useRequireAuth } from "@/lib/auth";
import type { Job } from "@/lib/types";

type PlanSettings = { monthly_minutes: number; monthly_clips: number; max_upload_mb: number; max_source_minutes: number; export_max_height: number; retention_hours: number; premium_templates_free: boolean };
type Overview = {
  totals: Record<string, number>;
  users: { id: string; email: string; name: string; is_admin: boolean; created_at: string; projects: number; minutes_used: number; clips_used: number }[];
  reports: { id: number; reference: string; reporter_name: string; reporter_email: string; work_description: string; infringing_reference: string; status: string; created_at: string }[];
  recent_jobs: Job[];
};

const FIELDS: [keyof PlanSettings, string, string][] = [
  ["monthly_minutes", "Free minutes / month", "min"], ["monthly_clips", "Free clips / month", "clips"], ["max_upload_mb", "Max upload size", "MB"],
  ["max_source_minutes", "Max source length", "min"], ["export_max_height", "Max export height", "px"], ["retention_hours", "Delete sources after", "hours (0 = never)"],
];

export default function Admin() {
  const { user } = useRequireAuth(true);
  const caps = useCaps();
  const toast = useToast();
  const [s, setS] = useState<PlanSettings | null>(null);
  const [o, setO] = useState<Overview | null>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(() => {
    Promise.all([api<PlanSettings>("/admin/settings"), api<Overview>("/admin/overview")]).then(([a, b]) => { setS(a); setO(b); }).catch((e) => setErr(e.message));
  }, []);
  useEffect(() => { if (user) load(); }, [user, load]);

  if (!user) return null;
  if (!s || !o) return <div className="grid min-h-[50vh] place-items-center">{err ? <Alert tone="bad">{err}</Alert> : <Spinner />}</div>;

  const save = async () => {
    setBusy("save");
    try { setS(await api("/admin/settings", { method: "PUT", json: s })); toast("Plan settings saved"); }
    catch (e) { toast((e as Error).message, "bad"); }
    finally { setBusy(""); }
  };

  return (
    <div className="mx-auto max-w-[1480px] px-5 py-8 lg:px-10">
      <PageHeader title="Admin" sub="Free-tier limits, users, jobs and copyright reports." actions={
        <Button variant="secondary" loading={busy === "sweep"} onClick={async () => { setBusy("sweep"); try { const r = await api<{ deleted_sources: number }>("/admin/cleanup", { method: "POST" }); toast(`Deleted ${r.deleted_sources} expired source files`); } finally { setBusy(""); } }}>Run retention cleanup now</Button>
      } />
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {Object.entries(o.totals).map(([k, v]) => (
          <Card key={k} className="p-4"><p className="text-xs capitalize text-muted">{k.replace("_", " ")}</p><p className="tabular mt-1 text-xl font-semibold">{v}</p></Card>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Card className="p-5">
          <h2 className="text-[15px] font-semibold">Free plan limits</h2>
          <p className="mt-1 text-xs text-muted">These apply to every non-admin user and take effect immediately. Set <code className="text-fg/80">DEV_UNLIMITED=true</code> on the server to turn quotas off for local testing.</p>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            {FIELDS.map(([k, label, unit]) => (
              <div key={k}>
                <Label htmlFor={k} hint={unit}>{label}</Label>
                {k === "export_max_height" ? (
                  <Select id={k} value={s[k] as number} onChange={(e) => setS({ ...s, [k]: +e.target.value })}>
                    {[720, 1080, 1280, 1920, 2560, 3840].map((v) => <option key={v} value={v}>{v}px{v === 1920 ? " (1080×1920)" : ""}</option>)}
                  </Select>
                ) : (
                  <Input id={k} type="number" min={0} value={s[k] as number} onChange={(e) => setS({ ...s, [k]: Math.max(0, +e.target.value) })} />
                )}
              </div>
            ))}
          </div>
          <div className="mt-5 flex items-center justify-between rounded-lg border border-line p-3.5">
            <div><p className="text-sm">Premium caption templates on the free plan</p><p className="text-xs text-muted">Creator and Highlight</p></div>
            <Toggle checked={s.premium_templates_free} onChange={(v) => setS({ ...s, premium_templates_free: v })} label="Premium templates free" />
          </div>
          <div className="mt-5 flex justify-end"><Button onClick={save} loading={busy === "save"}>Save limits</Button></div>
        </Card>

        <Card className="p-5">
          <h2 className="text-[15px] font-semibold">Server capabilities</h2>
          {caps && (
            <dl className="mt-3 space-y-2 text-sm">
              {[["FFmpeg", caps.ffmpeg ? "installed" : "missing"], ["Transcription", caps.transcription_demo ? "DEMO (install faster-whisper)" : caps.transcriber], ["Highlights", caps.highlights], ["Jobs", caps.jobs], ["Storage", caps.storage], ["Google sign-in", caps.google_auth ? "on" : "off"], ["Dev unlimited", caps.dev_unlimited ? "on" : "off"]].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3"><dt className="text-muted">{k}</dt><dd className={`text-right ${String(v).includes("DEMO") || v === "missing" ? "text-warn" : ""}`}>{v}</dd></div>
              ))}
            </dl>
          )}
        </Card>
      </div>

      <Card className="mt-6 overflow-hidden">
        <h2 className="border-b border-line px-5 py-3.5 text-[15px] font-semibold">Copyright reports</h2>
        {o.reports.length === 0 ? <p className="p-5 text-sm text-muted">No reports.</p> : (
          <div className="divide-y divide-line">
            {o.reports.map((r) => (
              <div key={r.id} className="grid gap-3 p-5 md:grid-cols-[1fr_160px]">
                <div className="min-w-0 text-sm">
                  <p className="font-medium">{r.reference} · {r.reporter_name} <span className="text-muted">&lt;{r.reporter_email}&gt;</span> <span className="text-xs text-faint">{fmtDate(r.created_at)}</span></p>
                  <p className="mt-2 text-muted"><span className="text-faint">Work: </span>{r.work_description}</p>
                  <p className="mt-1 break-words text-muted"><span className="text-faint">Material: </span>{r.infringing_reference}</p>
                </div>
                <Select value={r.status} onChange={async (e) => { await api(`/admin/reports/${r.id}?status=${e.target.value}`, { method: "POST" }); load(); }}>
                  {["open", "reviewing", "actioned", "rejected"].map((x) => <option key={x}>{x}</option>)}
                </Select>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card className="mt-6 overflow-x-auto">
        <h2 className="border-b border-line px-5 py-3.5 text-[15px] font-semibold">Users</h2>
        <table className="w-full min-w-[640px] text-sm">
          <thead className="text-left text-xs text-faint"><tr>{["User", "Joined", "Projects", "Min this month", "Clips this month", "Role"].map((h) => <th key={h} className="px-5 py-2.5 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {o.users.map((u) => (
              <tr key={u.id}>
                <td className="px-5 py-2.5"><p>{u.name}</p><p className="text-xs text-faint">{u.email}</p></td>
                <td className="px-5 py-2.5 text-muted">{fmtDate(u.created_at)}</td>
                <td className="tabular px-5 py-2.5">{u.projects}</td>
                <td className="tabular px-5 py-2.5">{u.minutes_used}</td>
                <td className="tabular px-5 py-2.5">{u.clips_used}</td>
                <td className="px-5 py-2.5">
                  <button disabled={u.id === user.id} onClick={async () => { try { await api(`/admin/users/${u.id}/admin?make_admin=${!u.is_admin}`, { method: "POST" }); load(); } catch (e) { toast((e as Error).message, "bad"); } }} className="disabled:cursor-not-allowed" title={u.id === user.id ? "You" : u.is_admin ? "Remove admin" : "Make admin"}>
                    {u.is_admin ? <Badge tone="accent">admin</Badge> : <Badge>user</Badge>}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card className="mt-6 overflow-hidden">
        <h2 className="border-b border-line px-5 py-3.5 text-[15px] font-semibold">Recent jobs</h2>
        <div className="divide-y divide-line">
          {o.recent_jobs.map((j) => (
            <div key={j.id} className="flex items-center justify-between gap-4 px-5 py-2.5 text-sm">
              <span className="min-w-0 truncate">{j.kind} · <span className="text-muted">{j.message}</span>{j.error && <span className="text-bad"> · {j.error.slice(0, 120)}</span>}</span>
              <Badge tone={j.status === "done" ? "ok" : j.status === "failed" ? "bad" : "accent"}>{j.status}</Badge>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
