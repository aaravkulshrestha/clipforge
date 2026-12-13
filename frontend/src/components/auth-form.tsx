"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { Capabilities } from "@/lib/types";
import { Alert, Button, Card, Input, Label, Logo } from "./ui";

const OAUTH_ERR: Record<string, string> = {
  oauth_state: "Google sign-in expired. Please try again.",
  oauth_token: "Google didn't accept the sign-in. Please try again.",
  oauth_email: "Your Google account needs a verified email address.",
};

function safeNext(n: string | null) {
  return n && n.startsWith("/") && !n.startsWith("//") ? n : "/dashboard";
}

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const { login, register, user, loading } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(OAUTH_ERR[params.get("error") ?? ""] ?? "");
  const [caps, setCaps] = useState<Capabilities | null>(null);

  useEffect(() => {
    api<Capabilities>("/capabilities").then(setCaps).catch(() => {});
  }, []);
  useEffect(() => {
    if (!loading && user) router.replace(next);
  }, [user, loading, next, router]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    if (mode === "register" && password.length < 8) return setErr("Use at least 8 characters for your password.");
    setBusy(true);
    try {
      if (mode === "login") await login(email, password);
      else await register(email, password, name);
      router.replace(next);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const isLogin = mode === "login";
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center px-5 py-10">
      <Link href="/" className="mb-8">
        <Logo className="text-lg" />
      </Link>
      <Card className="glass-strong w-full max-w-sm p-7">
        <h1 className="display text-[28px]">{isLogin ? "Welcome back" : "Create your account"}</h1>
        <p className="mt-1 text-sm text-muted">
          {isLogin ? "Log in to your projects." : "30 free processing minutes every month."}
        </p>

        {caps?.google_auth && (
          <>
            <a
              href="/api/auth/google/login"
              className="glass mt-6 flex h-11 w-full items-center justify-center gap-2 rounded-full text-sm font-medium transition-colors hover:bg-surface-2"
            >
              <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
                <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.2 1.3-1.6 3.9-5.5 3.9-3.3 0-6-2.7-6-6.1s2.7-6.1 6-6.1c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.3 14.6 2.3 12 2.3 6.7 2.3 2.4 6.6 2.4 12s4.3 9.7 9.6 9.7c5.5 0 9.2-3.9 9.2-9.4 0-.6-.1-1.1-.2-1.6H12z" />
              </svg>
              Continue with Google
            </a>
            <div className="my-5 flex items-center gap-3 text-xs text-faint">
              <span className="h-px flex-1 bg-line" /> or <span className="h-px flex-1 bg-line" />
            </div>
          </>
        )}

        <form onSubmit={submit} className={caps?.google_auth ? "space-y-4" : "mt-6 space-y-4"}>
          {!isLogin && (
            <div>
              <Label htmlFor="name">Name</Label>
              <Input id="name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" placeholder="Your name" />
            </div>
          )}
          <div>
            <Label htmlFor="email">Email</Label>
            <Input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="you@example.com" />
          </div>
          <div>
            <Label htmlFor="password" hint={!isLogin ? "8+ characters" : undefined}>Password</Label>
            <Input id="password" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={isLogin ? "current-password" : "new-password"} />
          </div>
          {err && <Alert tone="bad">{err}</Alert>}
          <Button type="submit" className="w-full" loading={busy}>
            {isLogin ? "Log in" : "Create account"}
          </Button>
          {!isLogin && (
            <p className="text-xs leading-relaxed text-faint">
              By creating an account you agree to the <Link href="/legal/terms" className="underline">Terms</Link> and{" "}
              <Link href="/legal/privacy" className="underline">Privacy Policy</Link>.
            </p>
          )}
        </form>
      </Card>
      <p className="mt-6 text-sm text-muted">
        {isLogin ? "New to Clip Farm? " : "Already have an account? "}
        <Link href={`${isLogin ? "/register" : "/login"}${params.get("next") ? `?next=${encodeURIComponent(next)}` : ""}`} className="font-medium text-fg hover:text-accent">
          {isLogin ? "Create an account" : "Log in"}
        </Link>
      </p>
    </div>
  );
}
