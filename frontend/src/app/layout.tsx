import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import type { Metadata, Viewport } from "next";
import { MotionRoot } from "@/components/motion";
import { ToastProvider } from "@/components/toast";
import { AuthProvider } from "@/lib/auth";
import { THEME_BOOT_SCRIPT, ThemeProvider } from "@/lib/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Clip Farm: turn long videos into Shorts", template: "%s · Clip Farm" },
  description:
    "Upload a long video you own. Clip Farm transcribes it, finds self-contained moments, reframes them to 9:16 and adds animated captions.",
  icons: { icon: "/favicon.svg" },
};

export const viewport: Viewport = { themeColor: "#08070d" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`} data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="min-h-dvh">
        <div className="ambient" aria-hidden>
          <span className="orb orb-a" />
          <span className="orb orb-b" />
          <span className="orb orb-c" />
        </div>
        <AuthProvider>
          <ThemeProvider>
            <MotionRoot>
              <ToastProvider>{children}</ToastProvider>
            </MotionRoot>
          </ThemeProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
