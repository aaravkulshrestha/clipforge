"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api } from "./api";
import { useAuth } from "./auth";
import type { Theme } from "./types";

const KEY = "cf-theme";

/** Inline in <head> so the right theme is applied before first paint (no flash). */
export const THEME_BOOT_SCRIPT = `(function(){try{var t=localStorage.getItem('${KEY}')||'system';var r=t==='system'?(matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):t;document.documentElement.setAttribute('data-theme',r);}catch(e){document.documentElement.setAttribute('data-theme','dark');}})();`;

type Ctx = { theme: Theme; resolved: "dark" | "light"; setTheme: (t: Theme) => void };
const ThemeCtx = createContext<Ctx>({ theme: "system", resolved: "dark", setTheme: () => {} });

function resolve(t: Theme): "dark" | "light" {
  if (t !== "system") return t;
  return typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

function apply(t: Theme) {
  const r = resolve(t);
  const el = document.documentElement;
  // smooth cross-fade between themes (skipped for reduced motion)
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    el.classList.add("theme-transition");
    window.setTimeout(() => el.classList.remove("theme-transition"), 450);
  }
  el.setAttribute("data-theme", r);
  return r;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const { user, setUser } = useAuth();
  const [theme, setThemeState] = useState<Theme>("system");
  const [resolved, setResolved] = useState<"dark" | "light">("dark");

  useEffect(() => {
    let t: Theme = "system";
    try {
      t = (localStorage.getItem(KEY) as Theme) || "system";
    } catch {}
    setThemeState(t);
    setResolved(resolve(t));
  }, []);

  // a signed-in user's saved theme wins (so it follows them across devices)
  useEffect(() => {
    const t = user?.onboarded ? user.preferences?.theme : undefined;
    if (!t) return;
    setThemeState(t);
    try {
      localStorage.setItem(KEY, t);
    } catch {}
    setResolved(apply(t));
  }, [user?.onboarded, user?.preferences?.theme]);

  // follow the OS while on "system"
  useEffect(() => {
    if (theme !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const h = () => setResolved(apply("system"));
    mq.addEventListener("change", h);
    return () => mq.removeEventListener("change", h);
  }, [theme]);

  const setTheme = useCallback(
    (t: Theme) => {
      setThemeState(t);
      try {
        localStorage.setItem(KEY, t);
      } catch {}
      setResolved(apply(t));
      if (user?.onboarded) {
        api<typeof user>("/auth/me/preferences", { method: "PUT", json: { theme: t } }).then((u) => u && setUser(u)).catch(() => {});
      }
    },
    [user, setUser],
  );

  return <ThemeCtx.Provider value={{ theme, resolved, setTheme }}>{children}</ThemeCtx.Provider>;
}

export const useTheme = () => useContext(ThemeCtx);
