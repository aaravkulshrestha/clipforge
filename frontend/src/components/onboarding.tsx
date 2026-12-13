"use client";

import clsx from "clsx";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, ArrowRight, Sparkles } from "lucide-react";
import { useState } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useTheme } from "@/lib/theme";
import type { User } from "@/lib/types";
import { CaptionFields, CaptionPreview, FramingFields, StyleFields, styleFor, usePrefsDraft, usePresets } from "./preferences-form";
import { ThemeSwitch } from "./theme-toggle";
import { Alert, Button, Logo } from "./ui";

const STEPS = [
  { key: "hello", title: "Welcome to Clip Farm", sub: "Tell us how you like your Shorts. Every new clip will start this way — you can change it any time in Settings → Personalization." },
  { key: "captions", title: "How should captions look?", sub: "Pick a style. The preview updates live." },
  { key: "framing", title: "How should we frame the shot?", sub: "Landscape video has to become vertical. Choose how." },
  { key: "style", title: "Finishing touches", sub: "A default colour look and how many clips you usually want." },
] as const;

/** First-run wizard. Shown once, when the signed-in user has no saved preferences. */
export function Onboarding() {
  const { user, setUser } = useAuth();
  const { theme } = useTheme();
  const presets = usePresets();
  const { p, set } = usePrefsDraft(user?.preferences);
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const save = async (useDefaults = false) => {
    setBusy(true);
    setErr("");
    try {
      const body = useDefaults ? { theme } : { ...p, theme };
      setUser(await api<User>("/auth/me/preferences", { method: "PUT", json: body }));
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  const go = (d: number) => {
    setDir(d);
    setStep((s) => Math.max(0, Math.min(STEPS.length - 1, s + d)));
  };
  const last = step === STEPS.length - 1;
  const s = STEPS[step];

  return (
    <motion.div className="fixed inset-0 z-[80] overflow-y-auto bg-bg/80 backdrop-blur-xl" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} role="dialog" aria-modal="true" aria-label="Set up your preferences">
      <div className="ambient" aria-hidden />
      <div className="relative mx-auto flex min-h-full max-w-5xl flex-col px-5 py-8">
        <div className="flex items-center justify-between">
          <Logo />
          <button className="text-sm text-muted transition-colors hover:text-fg" onClick={() => save(true)} disabled={busy}>Skip for now</button>
        </div>

        {/* progress */}
        <div className="mt-8 flex gap-2">
          {STEPS.map((x, i) => (
            <div key={x.key} className="h-1 flex-1 overflow-hidden rounded-full bg-inset-strong">
              <motion.div className="h-full rounded-full bg-gradient-to-r from-accent to-accent-2" initial={false} animate={{ width: i <= step ? "100%" : "0%" }} transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }} />
            </div>
          ))}
        </div>

        <div className="mt-8 grid flex-1 items-start gap-10 lg:grid-cols-[1fr_auto]">
          <div className="min-w-0">
            <AnimatePresence mode="wait" custom={dir}>
              <motion.div
                key={s.key}
                custom={dir}
                initial={{ opacity: 0, x: dir * 40, filter: "blur(6px)" }}
                animate={{ opacity: 1, x: 0, filter: "blur(0px)" }}
                exit={{ opacity: 0, x: dir * -40, filter: "blur(6px)" }}
                transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
              >
                <p className="text-xs font-medium uppercase tracking-[0.18em] text-accent-2">Step {step + 1} of {STEPS.length}</p>
                <h1 className="display mt-2 text-[34px] sm:text-[44px]">{s.title}</h1>
                <p className="mt-2 max-w-xl text-[15px] text-muted">{s.sub}</p>
                <div className="mt-7">
                  {s.key === "hello" && (
                    <div className="space-y-6">
                      <div>
                        <p className="mb-2 text-sm font-medium">Appearance</p>
                        <ThemeSwitch layoutId="theme-pill-onboard" />
                      </div>
                      <div className="grid gap-3 sm:grid-cols-3">
                        {["Caption style", "Framing", "Look & length"].map((t, i) => (
                          <motion.div key={t} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 + i * 0.08 }} className="panel rounded-2xl p-4">
                            <p className="text-2xl font-semibold text-accent-2 tabular">0{i + 1}</p>
                            <p className="mt-1 text-sm font-medium">{t}</p>
                          </motion.div>
                        ))}
                      </div>
                    </div>
                  )}
                  {s.key === "captions" && <CaptionFields p={p} set={set} presets={presets} />}
                  {s.key === "framing" && <FramingFields p={p} set={set} />}
                  {s.key === "style" && <StyleFields p={p} set={set} />}
                </div>
              </motion.div>
            </AnimatePresence>
          </div>

          <div className="hidden lg:block lg:sticky lg:top-8">
            <motion.div initial={{ opacity: 0, scale: 0.94, rotate: -2 }} animate={{ opacity: 1, scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 140, damping: 18 }}>
              <CaptionPreview style={styleFor(p, presets)} enabled={p.captions_enabled} look={p.look} height={460} />
            </motion.div>
            <p className="mt-3 flex items-center justify-center gap-1.5 text-xs text-faint"><Sparkles className="size-3.5" /> Live preview</p>
          </div>
        </div>

        {err && <Alert tone="bad" className="mt-6" onClose={() => setErr("")}>{err}</Alert>}

        <div className="sticky bottom-0 mt-8 flex items-center justify-between gap-3 py-4">
          <Button variant="ghost" onClick={() => go(-1)} className={clsx(step === 0 && "invisible")}><ArrowLeft className="size-4" /> Back</Button>
          {last ? (
            <Button onClick={() => save(false)} loading={busy} size="lg">Save & start clipping <ArrowRight className="size-4" /></Button>
          ) : (
            <Button onClick={() => go(1)} size="lg">Continue <ArrowRight className="size-4" /></Button>
          )}
        </div>
      </div>
    </motion.div>
  );
}
