"use client";

import clsx from "clsx";
import { AnimatePresence, motion } from "framer-motion";
import { Bell, Check, FileDown, Gamepad2, FolderOpen, LayoutDashboard, Loader2, LogOut, Settings, Shield, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api, fmtDate } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { Job } from "@/lib/types";
import { ThemeCycleButton, ThemeSwitch } from "./theme-toggle";
import { Logo } from "./ui";

type Item = { href: string; label: string; icon?: React.ElementType; match?: (p: string) => boolean };

const APP_ITEMS: Item[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/stream", label: "Stream clips", icon: Gamepad2 },
  { href: "/projects", label: "Projects", icon: FolderOpen, match: (p) => p === "/projects" || (p.startsWith("/projects/") && p !== "/projects/new") || p.startsWith("/clips") },
  { href: "/settings", label: "Settings", icon: Settings },
];
const SITE_ITEMS: Item[] = [
  { href: "/#how", label: "How it works" },
  { href: "/#features", label: "Features" },
  { href: "/#pricing", label: "Pricing" },
  { href: "/#faq", label: "FAQ" },
];

/** Floating pill navigation shared by the marketing site and the app. */
export function FloatingNav({ mode }: { mode: "site" | "app" }) {
  const { user, loading, logout } = useAuth();
  const path = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const items = mode === "app" && user ? APP_ITEMS : SITE_ITEMS;
  const active = (it: Item) => (it.match ? it.match(path) : mode === "app" && path.startsWith(it.href));

  useEffect(() => setOpen(false), [path]);

  return (
    <header className="sticky top-0 z-40">
      <div className="mx-auto flex h-[76px] max-w-[1480px] items-center justify-between gap-3 px-5 lg:px-10">
        <Link href={user ? "/dashboard" : "/"} aria-label="Clip Farm home" className="shrink-0">
          <Logo />
        </Link>

        <nav className="glass-strong absolute left-1/2 hidden -translate-x-1/2 items-center gap-1 rounded-full p-1.5 md:flex" aria-label="Main">
          {items.map((it) => (
            <Link
              key={it.href}
              href={it.href}
              className={clsx(
                "relative flex items-center gap-2 rounded-full px-4 py-2 text-[14px] font-medium transition-colors",
                active(it) ? "text-fg" : "text-muted hover:text-fg",
              )}
            >
              {active(it) && <motion.span layoutId="nav-pill" className="absolute inset-0 -z-10 rounded-full bg-active shadow-[0_1px_0_rgb(255_255_255/0.08)_inset]" transition={{ type: "spring", stiffness: 420, damping: 36 }} />}
              {it.icon && <it.icon className="size-4" />}
              {it.label}
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          {loading ? null : user ? (
            <>
              <NotificationBell />
              <ProfileMenu />
            </>
          ) : (
            <>
              <ThemeCycleButton />
              <Link href="/login" className="hidden rounded-full px-4 py-2 text-sm text-muted transition-colors hover:text-fg sm:block">Log in</Link>
              <Link href="/register" className="rounded-full bg-cta px-4 py-2 text-sm font-medium text-cta-fg transition-colors hover:bg-cta-hover">Start clipping free</Link>
            </>
          )}
          <button className="glass grid size-10 place-items-center rounded-full text-muted md:hidden" onClick={() => setOpen(!open)} aria-label="Menu" aria-expanded={open}>
            {open ? <X className="size-5" /> : <span className="flex flex-col gap-1"><span className="h-px w-4 bg-current" /><span className="h-px w-4 bg-current" /></span>}
          </button>
        </div>
      </div>

      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.15 }} className="px-5 pb-4 md:hidden">
            <div className="panel rounded-3xl p-2">
              {items.map((it) => (
                <Link key={it.href} href={it.href} className={clsx("flex items-center gap-2.5 rounded-2xl px-4 py-3 text-[15px]", active(it) ? "bg-active text-fg" : "text-muted")}>
                  {it.icon && <it.icon className="size-4" />} {it.label}
                </Link>
              ))}
              {user && (
                <>
                  <Link href="/downloader" className="flex items-center gap-2.5 rounded-2xl px-4 py-3 text-[15px] text-muted"><FileDown className="size-4" /> YouTube → MP4</Link>
                  {user.is_admin && <Link href="/admin" className="flex items-center gap-2.5 rounded-2xl px-4 py-3 text-[15px] text-muted"><Shield className="size-4" /> Admin</Link>}
                  <button onClick={async () => { await logout(); router.replace("/"); }} className="flex w-full items-center gap-2.5 rounded-2xl px-4 py-3 text-[15px] text-muted"><LogOut className="size-4" /> Log out</button>
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}

function useOutside(ref: React.RefObject<HTMLElement | null>, onClose: () => void) {
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onClose();
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", h);
    document.addEventListener("keydown", k);
    return () => { document.removeEventListener("mousedown", h); document.removeEventListener("keydown", k); };
  }, [ref, onClose]);
}

/** Bell: live view of the user's jobs (what used to be the "processing history" list). */
function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [jobs, setJobs] = useState<Job[]>([]);
  const ref = useRef<HTMLDivElement>(null);
  useOutside(ref, () => setOpen(false));

  const load = () => api<Job[]>("/jobs?limit=8").then(setJobs).catch(() => {});
  useEffect(() => {
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, []);

  const running = jobs.filter((j) => j.status === "running" || j.status === "queued").length;
  const label = (j: Job) => (j.kind === "process" ? "Generate clips" : j.kind === "download" ? "YouTube → MP4" : "Re-render clip");
  const href = (j: Job) => (j.kind === "download" ? "/downloader" : j.clip_id ? `/clips/${j.clip_id}` : j.project_id ? `/projects/${j.project_id}` : "/projects");

  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen(!open)} className="glass relative grid size-10 place-items-center rounded-full text-muted transition-colors hover:text-fg" aria-label="Activity" aria-expanded={open}>
        <Bell className="size-[18px]" />
        {running > 0 && <span className="absolute right-2 top-2 size-2 rounded-full bg-accent shadow-[0_0_0_3px_rgb(8_7_13)]" />}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0, y: 6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 4 }} transition={{ duration: 0.15 }} className="panel absolute right-0 top-12 w-[320px] overflow-hidden rounded-2xl">
            <div className="flex items-center justify-between px-4 py-3 text-sm font-semibold">
              Activity {running > 0 && <span className="text-xs font-normal text-accent-2">{running} running</span>}
            </div>
            <div className="max-h-[360px] divide-y divide-line overflow-auto">
              {jobs.length === 0 && <p className="px-4 py-6 text-center text-sm text-faint">Nothing yet. Jobs you run will show here.</p>}
              {jobs.map((j) => (
                <Link key={j.id} href={href(j)} onClick={() => setOpen(false)} className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-hover">
                  <span className={clsx("mt-0.5 grid size-6 shrink-0 place-items-center rounded-full", j.status === "done" ? "bg-ok/15 text-ok" : j.status === "failed" ? "bg-bad/15 text-bad" : "bg-accent-soft text-accent-2")}>
                    {j.status === "done" ? <Check className="size-3.5" /> : j.status === "failed" ? <X className="size-3.5" /> : <Loader2 className="size-3.5 animate-spin" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">{label(j)}</span>
                    <span className="block truncate text-xs text-faint">{j.status === "running" ? `${Math.round(j.progress)}% · ${j.message}` : j.error ? j.error.slice(0, 80) : j.message || j.status} · {fmtDate(j.created_at)}</span>
                  </span>
                </Link>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function ProfileMenu() {
  const { user, logout } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useOutside(ref, () => setOpen(false));
  if (!user) return null;
  const initial = (user.name || user.email)[0].toUpperCase();
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen(!open)} className="grid size-10 place-items-center rounded-full bg-gradient-to-br from-[#c4b5fd] to-[#7c3aed] text-[15px] font-semibold text-white shadow-[0_8px_24px_-8px_rgb(139_92_246/0.9)] transition-transform hover:scale-[1.04]" aria-label="Account menu" aria-expanded={open}>
        {initial}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0, y: 6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 4 }} transition={{ duration: 0.15 }} className="panel absolute right-0 top-12 w-[260px] overflow-hidden rounded-2xl p-1.5">
            <div className="px-3 py-2.5">
              <p className="truncate text-sm font-medium">{user.name || "You"}</p>
              <p className="truncate text-xs text-faint">{user.email}</p>
            </div>
            <div className="px-1.5 pb-1.5">
              <ThemeSwitch className="w-full" layoutId="theme-pill-menu" />
            </div>
            <div className="my-1 h-px bg-line" />
            <MenuLink href="/settings" icon={Settings} onClick={() => setOpen(false)}>Settings</MenuLink>
            <MenuLink href="/downloader" icon={FileDown} onClick={() => setOpen(false)}>YouTube → MP4</MenuLink>
            {user.is_admin && <MenuLink href="/admin" icon={Shield} onClick={() => setOpen(false)}>Admin</MenuLink>}
            <div className="my-1 h-px bg-line" />
            <button onClick={async () => { await logout(); router.replace("/"); }} className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm text-muted transition-colors hover:bg-hover hover:text-fg">
              <LogOut className="size-4" /> Log out
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function MenuLink({ href, icon: Icon, children, onClick }: { href: string; icon: React.ElementType; children: React.ReactNode; onClick: () => void }) {
  return (
    <Link href={href} onClick={onClick} className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm text-muted transition-colors hover:bg-hover hover:text-fg">
      <Icon className="size-4" /> {children}
    </Link>
  );
}
