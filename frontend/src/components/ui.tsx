"use client";

import clsx from "clsx";
import { AlertTriangle, CheckCircle2, Info, Loader2, X } from "lucide-react";
import Link from "next/link";
import { forwardRef } from "react";

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "accent" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
  href?: string;
};

const btnBase =
  "inline-flex items-center justify-center gap-2 rounded-full font-medium transition-[background,border-color,color,transform,box-shadow] duration-200 active:scale-[.98] disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap select-none";
const btnVariant = {
  // high-contrast primary: white on dark theme, near-black on light theme
  primary: "btn-shine bg-cta text-cta-fg hover:bg-cta-hover hover:-translate-y-px shadow-[0_10px_30px_-12px_var(--color-cta-glow)] hover:shadow-[0_16px_40px_-14px_var(--color-cta-glow)]",
  // soft-violet primary for in-app emphasis
  accent: "btn-shine bg-accent text-white hover:bg-accent-hover hover:-translate-y-px shadow-[0_10px_30px_-12px_rgb(139_92_246/0.8)]",
  secondary: "glass text-fg hover:bg-surface-2 hover:border-line-strong",
  ghost: "text-muted hover:text-fg hover:bg-surface-2",
  danger: "bg-bad/10 text-bad border border-bad/30 hover:bg-bad/20",
};
const btnSize = { sm: "h-8 px-3.5 text-[13px]", md: "h-10 px-5 text-sm", lg: "h-12 px-7 text-[15px]" };

export function Button({ variant = "primary", size = "md", loading, href, className, children, disabled, ...rest }: BtnProps) {
  const cls = clsx(btnBase, btnVariant[variant], btnSize[size], className);
  if (href) {
    // API files (downloads, media) and external links must be real navigations, not client routing
    if (/^(\/api\/|https?:|mailto:)/.test(href))
      return (
        <a href={href} className={cls} {...(href.includes("download=true") ? { download: "" } : {})}>
          {children}
        </a>
      );
    return (
      <Link href={href} className={cls}>
        {children}
      </Link>
    );
  }
  return (
    <button className={cls} disabled={disabled || loading} {...rest}>
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  );
}

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...rest },
  ref,
) {
  return (
    <input
      ref={ref}
      className={clsx(
        "h-10 w-full rounded-xl border border-line bg-inset px-3.5 text-sm text-fg placeholder:text-faint outline-none transition-colors focus:border-accent/70 focus:bg-inset disabled:opacity-60",
        className,
      )}
      {...rest}
    />
  );
});

export function Textarea({ className, ...rest }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={clsx(
        "w-full rounded-xl border border-line bg-inset px-3.5 py-2.5 text-sm text-fg placeholder:text-faint outline-none transition-colors focus:border-accent/70 focus:bg-inset",
        className,
      )}
      {...rest}
    />
  );
}

export function Select({ className, children, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={clsx(
        "h-10 w-full rounded-xl border border-line bg-inset px-3 text-sm text-fg outline-none focus:border-accent/70 [&>option]:bg-panel",
        className,
      )}
      {...rest}
    >
      {children}
    </select>
  );
}

export function Label({ children, hint, htmlFor }: { children: React.ReactNode; hint?: React.ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 flex items-baseline justify-between gap-2 text-[13px] font-medium text-fg/90">
      <span>{children}</span>
      {hint && <span className="text-xs font-normal text-faint">{hint}</span>}
    </label>
  );
}

export function Card({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={clsx("glass spotlight rounded-[var(--radius-card)]", className)} {...rest}>
      {children}
    </div>
  );
}

export function Badge({ tone = "neutral", children, className }: { tone?: "neutral" | "accent" | "ok" | "warn" | "bad"; children: React.ReactNode; className?: string }) {
  const tones = {
    neutral: "bg-surface-3 text-muted border-line",
    accent: "bg-accent-soft text-accent-2 border-accent/25",
    ok: "bg-ok/10 text-ok border-ok/25",
    warn: "bg-warn/10 text-warn border-warn/25",
    bad: "bg-bad/10 text-bad border-bad/25",
  };
  return (
    <span className={clsx("inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium leading-none", tones[tone], className)}>
      {children}
    </span>
  );
}

export function Alert({ tone = "info", children, onClose, className }: { tone?: "info" | "warn" | "bad" | "ok"; children: React.ReactNode; onClose?: () => void; className?: string }) {
  const map = {
    info: ["border-accent/25 bg-accent-soft text-fg/90", Info, "text-accent-2"],
    warn: ["border-warn/25 bg-warn/[.07] text-fg/90", AlertTriangle, "text-warn"],
    bad: ["border-bad/25 bg-bad/[.07] text-fg/90", AlertTriangle, "text-bad"],
    ok: ["border-ok/25 bg-ok/[.07] text-fg/90", CheckCircle2, "text-ok"],
  } as const;
  const [cls, Icon, ic] = map[tone];
  return (
    <div role={tone === "bad" ? "alert" : "status"} className={clsx("flex gap-2.5 rounded-xl border px-3.5 py-3 text-[13px] leading-relaxed backdrop-blur", cls, className)}>
      <Icon className={clsx("mt-0.5 size-4 shrink-0", ic)} />
      <div className="min-w-0 flex-1">{children}</div>
      {onClose && (
        <button onClick={onClose} className="text-faint hover:text-fg" aria-label="Dismiss">
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}

export function Progress({ value, className }: { value: number; className?: string }) {
  return (
    <div className={clsx("h-1.5 w-full overflow-hidden rounded-full bg-active", className)}>
      <div className="grad-bar h-full rounded-full transition-[width] duration-500 ease-out" style={{ width: `${Math.max(2, Math.min(100, value))}%` }} />
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={clsx("size-5 animate-spin text-muted", className)} />;
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={clsx(
        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors disabled:opacity-50",
        checked ? "border-accent bg-accent" : "border-line-strong bg-surface-3",
      )}
    >
      <span className={clsx("inline-block size-3.5 rounded-full bg-white transition-transform", checked ? "translate-x-[18px]" : "translate-x-[2px]")} />
    </button>
  );
}

export function Segmented<T extends string>({ value, onChange, options, className }: { value: T; onChange: (v: T) => void; options: { value: T; label: React.ReactNode }[]; className?: string }) {
  return (
    <div className={clsx("inline-flex rounded-full border border-line bg-inset p-1", className)} role="radiogroup">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={clsx(
            "flex-1 whitespace-nowrap rounded-full px-3 py-1.5 text-[13px] font-medium transition-colors",
            value === o.value ? "bg-active text-fg shadow-sm" : "text-muted hover:text-fg",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, children, action }: { icon: React.ElementType; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="mb-4 grid size-14 place-items-center rounded-2xl border border-line-strong bg-accent-soft shadow-[0_0_40px_-10px_rgb(139_92_246/0.8)]">
        <Icon className="size-6 text-accent-2" />
      </div>
      <h3 className="text-[15px] font-semibold">{title}</h3>
      {children && <p className="mt-1 max-w-sm text-sm text-muted">{children}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ScorePill({ score }: { score: number }) {
  const tone = score >= 75 ? "text-emerald-300" : score >= 55 ? "text-violet-300" : "text-white/70";
  return (
    <span className={clsx("tabular inline-flex items-center gap-1 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] font-semibold backdrop-blur", tone)} title="Editorial score: how well this moment fits short-form, not a view prediction">
      {score}
      <span className="font-normal text-white/50">/100</span>
    </span>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={clsx("inline-flex items-center gap-2.5 font-semibold tracking-tight", className)}>
      <span className="grid size-8 place-items-center rounded-[10px] bg-gradient-to-br from-[#a78bfa] to-[#6d28d9] shadow-[0_8px_24px_-8px_rgb(139_92_246/0.9)]">
        <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
          <path d="M8 6.5v11l9-5.5z" fill="white" />
        </svg>
      </span>
      <span className="text-[17px]">Clip Farm</span>
    </span>
  );
}

/** −/+ number stepper: unambiguous for small counts (replaces fiddly range sliders). */
export function Stepper({ value, onChange, min = 1, max = 12, label, className }: { value: number; onChange: (v: number) => void; min?: number; max?: number; label?: string; className?: string }) {
  const set = (v: number) => onChange(Math.max(min, Math.min(max, v)));
  return (
    <div className={clsx("inline-flex h-10 items-center rounded-full border border-line bg-inset", className)} role="group" aria-label={label}>
      <button type="button" onClick={() => set(value - 1)} disabled={value <= min} className="grid h-full w-10 place-items-center rounded-l-full text-lg text-muted transition-colors hover:bg-hover hover:text-fg disabled:opacity-30" aria-label="Fewer">−</button>
      <input
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(e) => e.target.value !== "" && set(parseInt(e.target.value, 10) || min)}
        onBlur={(e) => set(parseInt(e.target.value, 10) || min)}
        className="tabular h-full w-12 bg-transparent text-center text-[15px] font-semibold outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        aria-label={label}
      />
      <button type="button" onClick={() => set(value + 1)} disabled={value >= max} className="grid h-full w-10 place-items-center rounded-r-full text-lg text-muted transition-colors hover:bg-hover hover:text-fg disabled:opacity-30" aria-label="More">+</button>
    </div>
  );
}
