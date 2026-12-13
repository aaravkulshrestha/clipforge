"use client";

import { Reveal } from "@/components/motion";
import clsx from "clsx";
import { motion } from "framer-motion";
import {
  ArrowRight, AudioLines, Captions, Check, ChevronDown, Crop, FileVideo, Gauge, Link2, Play, Plus, Scissors, ShieldCheck, Sparkles, Wand2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PhonePreview } from "@/components/phone-preview";
import { MarketingShell } from "@/components/site";
import { Alert, Button, Card } from "@/components/ui";
import { useAuth } from "@/lib/auth";

const YT_RE = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/;

export default function Landing() {
  return (
    <MarketingShell>
      <Hero />
      <HowItWorks />
      <Features />
      <Pricing />
      <FAQ />
      <FinalCta />
    </MarketingShell>
  );
}

function UrlBox() {
  const [url, setUrl] = useState("");
  const [err, setErr] = useState("");
  const { user } = useAuth();
  const router = useRouter();
  const go = (e: React.FormEvent) => {
    e.preventDefault();
    const u = url.trim();
    if (u && !YT_RE.test(u)) return setErr("Paste a YouTube video link (youtube.com/watch?v=… or youtu.be/…), or leave it empty to upload a file.");
    const dest = `/projects/new${u ? `?url=${encodeURIComponent(u)}` : ""}`;
    router.push(user ? dest : `/register?next=${encodeURIComponent(dest)}`);
  };
  return (
    <form onSubmit={go} className="w-full max-w-xl">
      <div className="glass flex flex-col gap-2 rounded-full p-1.5 sm:flex-row">
        <div className="flex flex-1 items-center gap-2 px-3">
          <Link2 className="size-4 shrink-0 text-faint" />
          <input
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setErr("");
            }}
            placeholder="Paste a YouTube link to your video"
            aria-label="YouTube video URL"
            className="h-11 w-full bg-transparent text-sm outline-none placeholder:text-faint"
          />
        </div>
        <Button type="submit" variant="accent" size="lg" className="h-11">
          Clip this video <ArrowRight className="size-4" />
        </Button>
      </div>
      {err ? (
        <p className="mt-2 text-center text-xs text-bad">{err}</p>
      ) : (
        <p className="mt-2 text-center text-xs text-faint">
          The link fills in the title and thumbnail. You then upload your own copy of the video. We never download from YouTube.
        </p>
      )}
    </form>
  );
}

function Hero() {
  return (
    <section className="relative overflow-hidden">
      <div className="relative mx-auto max-w-[1200px] px-5 pb-24 pt-12 text-center md:pt-20">
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }} className="flex flex-col items-center">
          <span className="glass inline-flex items-center gap-2.5 rounded-full px-5 py-2 text-[12px] font-medium uppercase tracking-[0.18em] text-fg/85">
            <span className="size-1.5 rounded-full bg-accent shadow-[0_0_12px_2px_rgb(139_92_246/0.8)]" /> AI video clipping for creators
          </span>
          <h1 className="display mt-8 max-w-[14ch] text-[48px] sm:text-[72px] lg:text-[92px]">
            Turn Long Videos Into Shorts <span className="grad-text">That Get Watched.</span>
          </h1>
          <p className="mt-7 max-w-[46ch] text-[18px] leading-relaxed text-muted sm:text-[22px]">
            Upload your video, let AI find the moments that stand on their own, and get share-ready vertical clips with
            animated captions in minutes.
          </p>
          <div className="mt-10 flex flex-col items-center gap-3 sm:flex-row">
            <Button href="/register" size="lg" className="h-14 px-8 text-[16px]">
              <Plus className="size-5" /> Start Clipping Free
            </Button>
            <Button href="#how" variant="secondary" size="lg" className="h-14 px-8 text-[16px]">
              See How It Works
            </Button>
          </div>
          <div className="mt-10 w-full max-w-xl">
            <UrlBox />
          </div>
          <a href="#how" className="glass mt-12 flex w-full max-w-md items-center gap-4 rounded-full p-2.5 pr-6 text-left transition-colors hover:bg-surface-2">
            <span className="grid size-12 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#a78bfa] to-[#6d28d9] shadow-[0_10px_30px_-10px_rgb(139_92_246)]">
              <Play className="ml-0.5 size-5 fill-white text-white" />
            </span>
            <span className="flex-1">
              <span className="block text-[16px] font-semibold">See how it works</span>
              <span className="block text-sm text-muted">Four steps, no editing skills needed</span>
            </span>
            <ArrowRight className="size-5 text-muted" />
          </a>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.15 }}
          className="mx-auto mt-20 grid w-full max-w-3xl grid-cols-3 items-end gap-4"
        >
          <PhonePreview scene="podcast" captionStyle="podcast" highlight="#a78bfa" score={71} title="Why most founders skip the one step that matters" words={["Most", "founders", "skip", "this", "step"]} className="translate-y-6" />
          <PhonePreview scene="studio" captionStyle="bold" highlight="#facc15" score={86} title="The lesson that cost me two years" words={["TALK", "TO", "USERS", "FIRST"]} />
          <PhonePreview scene="desk" captionStyle="minimal" highlight="#ffffff" score={64} title="Five emails a day, for a month" words={["Send", "five", "emails", "tomorrow"]} className="translate-y-10" />
        </motion.div>
      </div>
    </section>
  );
}

const STEPS = [
  { icon: FileVideo, title: "Upload your video", body: "MP4, MOV or WebM. Optionally paste the YouTube link for the title and thumbnail, or add your own SRT captions." },
  { icon: AudioLines, title: "Transcribe", body: "faster-whisper makes a word-timed transcript in 20+ languages, with speaker turns marked." },
  { icon: Wand2, title: "Find the moments", body: "An LLM reads the whole transcript and picks clips with a strong hook and a complete thought, and explains each choice." },
  { icon: Crop, title: "Reframe & caption", body: "Face tracking keeps the speaker in a 9:16 frame. Animated captions are burned in, and a clean copy is exported too." },
];

function HowItWorks() {
  return (
    <section id="how" className="scroll-mt-24 border-t border-line/60">
      <div className="mx-auto max-w-6xl px-5 py-20">
        <SectionHead eyebrow="How it works" title="From a one-hour upload to a set of Shorts in four steps" />
        <div className="mt-12 grid gap-4 md:grid-cols-4">
          {STEPS.map((s, i) => (
            <Reveal key={s.title} delay={i * 0.08} className="flex">
            <Card className="lift relative w-full p-6">
              <span className="tabular absolute right-5 top-5 font-mono text-xs text-faint">0{i + 1}</span>
              <span className="grid size-10 place-items-center rounded-xl bg-accent-soft"><s.icon className="size-5 text-accent-2" /></span>
              <h3 className="mt-4 text-[15px] font-semibold">{s.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{s.body}</p>
            </Card>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

const FEATURES = [
  { icon: Sparkles, title: "Highlight detection", body: "Each moment is scored for hook, insight, emotion, story, humour, teaching value, surprise and whether it stands alone." },
  { icon: Crop, title: "Speaker-aware reframing", body: "Smoothed face tracking with hard cuts when the speaker changes. Falls back to a blurred background so faces are never cut off." },
  { icon: Captions, title: "Animated captions", body: "Word-level highlight in five presets: Minimal, Bold, Podcast, Creator and Highlight. Set font, size, colours, outline and position." },
  { icon: Scissors, title: "Real editor", body: "Trim with the transcript, fix caption words, drag the crop, change the aspect ratio and volume, then re-render." },
  { icon: Gauge, title: "Honest scores", body: "Scores are editorial suggestions for which clips to try first. They don't predict views, and we don't pretend they do." },
  { icon: ShieldCheck, title: "Rights first", body: "Every job needs your confirmation that you own the video. Source files are deleted automatically, and nothing is downloaded from YouTube." },
];

function Features() {
  return (
    <section id="features" className="scroll-mt-24 border-t border-line/60">
      <div className="mx-auto max-w-6xl px-5 py-20">
        <SectionHead eyebrow="Features" title="Everything between “long video” and “posted”" />
        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f, i) => (
            <Reveal key={f.title} delay={(i % 3) * 0.08} className="flex">
            <Card className="lift w-full p-6">
              <span className="grid size-10 place-items-center rounded-xl bg-accent-soft"><f.icon className="size-5 text-accent-2" /></span>
              <h3 className="mt-4 text-[15px] font-semibold">{f.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{f.body}</p>
            </Card>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

function Pricing() {
  const tiers = [
    {
      name: "Free", price: "₹0", note: "per month", cta: "Start Clipping Free", href: "/register", primary: true,
      items: ["30 processing minutes / month", "Up to 10 clips / month", "1080×1920 export", "Minimal, Bold & Podcast captions", "Project history"],
    },
    {
      name: "Creator", price: "Soon", note: "paid plans are not live yet", cta: "Get notified", href: "/contact?topic=creator-plan", primary: false,
      items: ["More minutes & clips", "All caption templates", "Priority processing", "Bigger uploads"],
    },
    {
      name: "Self-hosted", price: "Free", note: "your hardware, your limits", cta: "Read the setup guide", href: "/contact?topic=self-host", primary: false,
      items: ["Run it on your own machine or server", "Limits set in the admin panel", "Bring your own LLM (Ollama, Groq…)", "GPU Whisper for speed"],
    },
  ];
  return (
    <section id="pricing" className="scroll-mt-24 border-t border-line/60">
      <div className="mx-auto max-w-6xl px-5 py-20">
        <SectionHead eyebrow="Pricing" title="Start free. No card needed." />
        <div className="mt-12 grid gap-4 lg:grid-cols-3">
          {tiers.map((t) => (
            <Card key={t.name} className={t.primary ? "glass-strong p-6 ring-1 ring-accent/40" : "p-6"}>
              <h3 className="text-sm font-semibold text-muted">{t.name}</h3>
              <div className="mt-3 flex items-baseline gap-2">
                <span className={clsx("display text-[40px]", t.primary && "grad-text")}>{t.price}</span>
                <span className="text-sm text-faint">{t.note}</span>
              </div>
              <ul className="mt-6 space-y-2.5">
                {t.items.map((i) => (
                  <li key={i} className="flex gap-2 text-sm text-fg/85">
                    <Check className="mt-0.5 size-4 shrink-0 text-accent-2" /> {i}
                  </li>
                ))}
              </ul>
              <Button href={t.href} variant={t.primary ? "primary" : "secondary"} className="mt-7 w-full">
                {t.cta}
              </Button>
            </Card>
          ))}
        </div>
      </div>
    </section>
  );
}

const FAQS = [
  ["Can I paste any YouTube link and get clips?",
    "No. Clip Farm never downloads from YouTube, because that would bypass YouTube's terms and creators' rights. A YouTube link only fills in the title and thumbnail. To make clips, upload your own copy of the video, for example the original file or a download from YouTube Studio for your own channel."],
  ["Do I need to own the video?",
    "You need to own it or have permission from whoever does. You confirm this before each processing job. Generating a clip doesn't give you any copyright permission and doesn't make a use \"fair use\" or \"fair dealing\". Third-party music and footage inside your video keep their own rights."],
  ["How accurate are the engagement scores?",
    "They're editorial suggestions that help you decide which clips to look at first. No tool can reliably predict views or virality, and Clip Farm doesn't claim to."],
  ["What AI models are used?",
    "faster-whisper (open-source Whisper) for transcription, any OpenAI-compatible LLM for picking moments (a local model through Ollama works), and OpenCV face detection for reframing. If no LLM is configured, a transparent heuristic scorer picks the moments, and the app shows you which one was used."],
  ["What happens to my uploads?",
    "Source videos are deleted automatically after the retention window (72 hours by default; you can turn this off in Settings). Rendered clips stay until you delete the project. You can delete a project, or your whole account, at any time."],
  ["Which languages are supported?",
    "Whisper can detect the language automatically or you can pick one, including English, Hindi, Spanish, Portuguese, French, German, Japanese, Korean, Arabic and more."],
];

function FAQ() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section id="faq" className="scroll-mt-24 border-t border-line/60">
      <div className="mx-auto max-w-3xl px-5 py-20">
        <SectionHead eyebrow="FAQ" title="Questions, answered straight" />
        <div className="glass mt-10 divide-y divide-line rounded-[var(--radius-card)]">
          {FAQS.map(([q, a], i) => (
            <div key={q}>
              <button
                onClick={() => setOpen(open === i ? null : i)}
                aria-expanded={open === i}
                className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-[15px] font-medium"
              >
                {q}
                <ChevronDown className={`size-4 shrink-0 text-muted transition-transform ${open === i ? "rotate-180" : ""}`} />
              </button>
              <motion.div initial={false} animate={{ height: open === i ? "auto" : 0, opacity: open === i ? 1 : 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                <p className="px-5 pb-5 text-sm leading-relaxed text-muted">{a}</p>
              </motion.div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function FinalCta() {
  return (
    <section className="border-t border-line/60">
      <div className="mx-auto max-w-6xl px-5 py-20">
        <Card className="glass-strong flex flex-col items-start justify-between gap-6 p-10 md:flex-row md:items-center">
          <div>
            <h2 className="display text-[30px] sm:text-[36px]">Your next ten Shorts are <span className="grad-text">already in your last video.</span></h2>
            <p className="mt-2 text-muted">Upload it and get your first clips in a few minutes.</p>
          </div>
          <Button href="/register" size="lg">
            Start Clipping Free <ArrowRight className="size-4" />
          </Button>
        </Card>
        <Alert tone="info" className="mt-6">
          Clip Farm only processes videos you own or are authorised to use. AI-generated clips don't grant copyright permission or
          guarantee fair use. See our <a className="underline" href="/legal/copyright">copyright policy</a>.
        </Alert>
      </div>
    </section>
  );
}

function SectionHead({ eyebrow, title }: { eyebrow: string; title: string }) {
  return (
    <Reveal>
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent-2">{eyebrow}</p>
      <h2 className="display mt-4 max-w-2xl text-[32px] sm:text-[44px]">{title}</h2>
    </Reveal>
  );
}
