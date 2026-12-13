"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { Confirm } from "@/components/modal";
import { CaptionFields, CaptionPreview, FramingFields, StyleFields, styleFor, usePrefsDraft, usePresets } from "@/components/preferences-form";
import { TemplateManager } from "@/components/templates";
import { ThemeSwitch } from "@/components/theme-toggle";
import { useToast } from "@/components/toast";
import { Alert, Button, Card, Input, Label, Progress, Segmented, Toggle } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { Stats, User } from "@/lib/types";

export default function SettingsPage() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const router = useRouter();
  const [name, setName] = useState(user?.name ?? "");
  const [cur, setCur] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [del, setDel] = useState(false);
  const [stats, setStats] = useState<Stats | null>(null);

  useEffect(() => {
    api<Stats>("/stats").then(setStats).catch(() => {});
  }, []);
  if (!user) return null;

  const patch = async (body: Record<string, unknown>, what: string) => {
    setBusy(what);
    setErr("");
    try {
      setUser(await api<User>("/auth/me", { method: "PATCH", json: body }));
      toast("Saved");
      return true;
    } catch (e) {
      setErr((e as Error).message);
      return false;
    } finally {
      setBusy("");
    }
  };

  const q = stats?.quota;
  return (
    <div className="mx-auto max-w-3xl px-5 py-8 lg:px-8">
      <PageHeader title="Account settings" sub={user.email} />
      {err && <Alert tone="bad" className="mb-5" onClose={() => setErr("")}>{err}</Alert>}
      <div className="space-y-5">
        <Card className="p-5">
          <h2 className="text-[15px] font-semibold">Profile</h2>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1"><Label htmlFor="nm">Display name</Label><Input id="nm" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></div>
            <Button variant="secondary" onClick={() => patch({ name }, "name")} loading={busy === "name"} disabled={name === user.name}>Save</Button>
          </div>
        </Card>

        <Card className="p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-[15px] font-semibold">Appearance</h2>
              <p className="mt-1 text-sm text-muted">System follows your device&apos;s light/dark setting.</p>
            </div>
            <ThemeSwitch layoutId="theme-pill-settings" />
          </div>
        </Card>

        <Personalization />

        <Card className="p-5" id="templates">
          <h2 className="text-[15px] font-semibold">Templates</h2>
          <p className="mt-1 text-sm text-muted">Your saved clip looks. Apply one in the clip editor or to a whole project, or make one the default for every new clip.</p>
          <TemplateManager defaultId={user.preferences.template_id}
            onDefaultChange={async (id) => {
              setUser(await api<User>("/auth/me/preferences", { method: "PUT", json: { template_id: id } }));
              toast(id ? "New clips will start from this template" : "Default template removed");
            }} />
        </Card>

        <Card className="p-5">
          <h2 className="text-[15px] font-semibold">Plan & usage</h2>
          {q ? (
            q.unlimited ? <p className="mt-2 text-sm text-muted">Unlimited (admin account or developer mode).</p> : (
              <div className="mt-4 grid gap-5 sm:grid-cols-2">
                <div><div className="flex justify-between text-sm"><span className="text-muted">Processing minutes</span><span className="tabular">{q.minutes_used} / {q.minutes_limit}</span></div><Progress value={(q.minutes_used / Math.max(1, q.minutes_limit)) * 100} className="mt-2" /></div>
                <div><div className="flex justify-between text-sm"><span className="text-muted">Clips</span><span className="tabular">{q.clips_used} / {q.clips_limit}</span></div><Progress value={(q.clips_used / Math.max(1, q.clips_limit)) * 100} className="mt-2" /></div>
                <p className="text-xs text-faint sm:col-span-2">Free plan · period {q.period} · resets on the 1st of each month (UTC).</p>
              </div>
            )
          ) : <div className="skeleton mt-4 h-10 rounded" />}
        </Card>

        <Card className="p-5">
          <h2 className="text-[15px] font-semibold">Privacy & storage</h2>
          <div className="mt-4 flex items-start justify-between gap-6">
            <div>
              <p className="text-sm">Automatically delete source videos</p>
              <p className="mt-1 text-xs leading-relaxed text-muted">Uploaded originals are removed after the server&apos;s retention window. Rendered clips are kept until you delete the project. If you turn this off, you can keep re-editing old projects, but your files stay on the server.</p>
            </div>
            <Toggle checked={user.auto_delete_sources} onChange={(v) => patch({ auto_delete_sources: v }, "ret")} disabled={busy === "ret"} label="Automatically delete source videos" />
          </div>
        </Card>

        {user.has_password && (
          <Card className="p-5">
            <h2 className="text-[15px] font-semibold">Password</h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div><Label htmlFor="cpw">Current password</Label><Input id="cpw" type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" /></div>
              <div><Label htmlFor="npw" hint="8+ characters">New password</Label><Input id="npw" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" /></div>
            </div>
            <div className="mt-4 flex justify-end">
              <Button variant="secondary" loading={busy === "pw"} disabled={!cur || pw.length < 8} onClick={async () => { if (await patch({ current_password: cur, new_password: pw }, "pw")) { setCur(""); setPw(""); } }}>Change password</Button>
            </div>
          </Card>
        )}

        <Card className="border-bad/30 p-5">
          <h2 className="text-[15px] font-semibold text-bad">Delete account</h2>
          <p className="mt-1 text-sm text-muted">Permanently delete your account, every project, every uploaded video and every rendered clip.</p>
          <Button variant="danger" className="mt-4" onClick={() => setDel(true)}>Delete my account</Button>
        </Card>
      </div>
      <Confirm open={del} onClose={() => setDel(false)} danger busy={busy === "del"} title="Delete your account?" confirmLabel="Delete everything"
        onConfirm={async () => {
          setBusy("del");
          try { await api("/auth/me", { method: "DELETE" }); setUser(null); router.replace("/"); }
          catch (e) { setErr((e as Error).message); setBusy(""); setDel(false); }
        }}>
        This removes all your data from Clip Farm immediately. It can&apos;t be undone.
      </Confirm>
    </div>
  );
}

function Personalization() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const presets = usePresets();
  const { p, setP, set, dirty } = usePrefsDraft(user?.preferences);
  const [tab, setTab] = useState<"captions" | "framing" | "style">("captions");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!user) return null;
  const save = async () => {
    setBusy(true);
    setErr("");
    try {
      // theme is saved by the Appearance switch, the default template by the Templates card
      const { theme: _t, template_id: _d, ...rest } = p;
      void _t;
      void _d;
      const u = await api<User>("/auth/me/preferences", { method: "PUT", json: rest });
      setUser(u);
      setP(u.preferences);
      toast("Preferences saved. New clips will use them.");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="p-5" id="personalization">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-[15px] font-semibold">Personalization</h2>
          <p className="mt-1 text-sm text-muted">How every new clip starts out. Existing clips keep their own settings.</p>
        </div>
        <Segmented value={tab} onChange={setTab} options={[{ value: "captions", label: "Captions" }, { value: "framing", label: "Framing" }, { value: "style", label: "Look & length" }]} />
      </div>
      {err && <Alert tone="bad" className="mt-4" onClose={() => setErr("")}>{err}</Alert>}
      {user.preferences.template_id && (
        <Alert tone="info" className="mt-4">New clips start from your default template (see Templates below), which replaces the caption style here and any look, shape or framing it includes.</Alert>
      )}
      <div className="mt-5 grid gap-6 md:grid-cols-[1fr_auto]">
        <div className="min-w-0">
          {tab === "captions" && <CaptionFields p={p} set={set} presets={presets} />}
          {tab === "framing" && <FramingFields p={p} set={set} />}
          {tab === "style" && <StyleFields p={p} set={set} />}
        </div>
        <div className="hidden md:block">
          <CaptionPreview style={styleFor(p, presets)} enabled={p.captions_enabled} look={p.look} height={300} />
        </div>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" disabled={!dirty || busy} onClick={() => setP(user.preferences)}>Discard</Button>
        <Button onClick={save} loading={busy} disabled={!dirty}>Save preferences</Button>
      </div>
    </Card>
  );
}
