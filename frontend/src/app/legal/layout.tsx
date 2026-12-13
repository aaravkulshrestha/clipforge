import { MarketingShell } from "@/components/site";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <MarketingShell>
      <div className="mx-auto max-w-3xl px-5 py-16">{children}</div>
    </MarketingShell>
  );
}
