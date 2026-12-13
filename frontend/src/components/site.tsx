"use client";

import Link from "next/link";
import { FloatingNav } from "./nav";
import { Logo } from "./ui";

export const CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL || "support@clipforge.local";

export function SiteHeader() {
  return <FloatingNav mode="site" />;
}

export function SiteFooter() {
  return (
    <footer className="border-t border-line/70">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-12 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div>
          <Logo />
          <p className="mt-3 max-w-xs text-sm text-muted">
            Repurpose long videos you own into vertical Shorts, Reels and TikToks.
          </p>
        </div>
        <FooterCol title="Product" links={[["How it works", "/#how"], ["Pricing", "/#pricing"], ["FAQ", "/#faq"], ["Dashboard", "/dashboard"]]} />
        <FooterCol title="Legal" links={[["Terms of service", "/legal/terms"], ["Privacy policy", "/legal/privacy"], ["Copyright policy", "/legal/copyright"]]} />
        <FooterCol title="Contact" links={[["Contact us", "/contact"], ["Report infringement", "/legal/copyright#report"], [CONTACT_EMAIL, `mailto:${CONTACT_EMAIL}`]]} />
      </div>
      <div className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-5 py-5 text-xs text-faint sm:flex-row sm:justify-between">
          <span>© {new Date().getFullYear()} Clip Farm. Your videos stay yours.</span>
          <span>Not affiliated with YouTube, Instagram or TikTok.</span>
        </div>
      </div>
    </footer>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div>
      <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-faint">{title}</h4>
      <ul className="space-y-2">
        {links.map(([label, href]) => (
          <li key={href}>
            <Link href={href} className="break-all text-sm text-muted transition-colors hover:text-fg">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function MarketingShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader />
      <main className="flex-1">{children}</main>
      <SiteFooter />
    </div>
  );
}
