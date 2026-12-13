"use client";

import clsx from "clsx";
import { motion } from "framer-motion";
import { Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "@/lib/theme";
import type { Theme } from "@/lib/types";

const OPTS: { value: Theme; label: string; icon: React.ElementType }[] = [
  { value: "system", label: "System", icon: Monitor },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "light", label: "Light", icon: Sun },
];

/** Three-way segmented control with a sliding indicator. */
export function ThemeSwitch({ className, showLabels = true, layoutId = "theme-pill" }: { className?: string; showLabels?: boolean; layoutId?: string }) {
  const { theme, setTheme } = useTheme();
  return (
    <div className={clsx("relative inline-flex rounded-full border border-line bg-inset p-1", className)} role="radiogroup" aria-label="Theme">
      {OPTS.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={theme === o.value}
          onClick={() => setTheme(o.value)}
          className={clsx("relative z-10 flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-medium transition-colors", theme === o.value ? "text-fg" : "text-muted hover:text-fg")}
          title={o.label}
        >
          {theme === o.value && <motion.span layoutId={layoutId} className="absolute inset-0 -z-10 rounded-full bg-active shadow-sm" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
          <o.icon className="size-3.5" />
          {showLabels && o.label}
        </button>
      ))}
    </div>
  );
}

/** Single icon button that cycles dark → light → system (for the marketing nav). */
export function ThemeCycleButton() {
  const { theme, resolved, setTheme } = useTheme();
  const next: Theme = theme === "dark" ? "light" : theme === "light" ? "system" : "dark";
  const Icon = theme === "system" ? Monitor : resolved === "light" ? Sun : Moon;
  return (
    <button onClick={() => setTheme(next)} className="glass grid size-10 place-items-center rounded-full text-muted transition-colors hover:text-fg" aria-label={`Theme: ${theme}. Switch to ${next}`} title={`Theme: ${theme}`}>
      <motion.span key={theme} initial={{ rotate: -90, opacity: 0, scale: 0.6 }} animate={{ rotate: 0, opacity: 1, scale: 1 }} transition={{ type: "spring", stiffness: 400, damping: 22 }}>
        <Icon className="size-[18px]" />
      </motion.span>
    </button>
  );
}
