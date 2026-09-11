"use client";

import { useState } from "react";
import { Fish, Lock, User, Eye, EyeOff, Loader2, ShieldAlert, ArrowRight } from "lucide-react";

export default function LoginPage() {
  const [username, setUsername] = useState("praneetharnepalli");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || locked) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        // Full navigation so the Proxy re-evaluates and loads the app shell.
        window.location.href = "/";
        return;
      }
      if (data.locked) setLocked(true);
      setError(data.error || "Something went wrong. Please try again.");
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative flex min-h-screen w-full items-center justify-center overflow-hidden p-5">
      {/* The global <AmbientBackground /> supplies the drifting light + grain. */}
      <div className="relative w-full max-w-[400px]">
        {/* Brand */}
        <div className="mb-6 flex flex-col items-center text-center">
          <div
            className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl text-white shadow-xl"
            style={{ backgroundImage: "var(--nm-grad)", boxShadow: "var(--nm-glow)" }}
          >
            <Fish className="h-8 w-8" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Fish Speech Studio</h1>
          <p className="mt-1 text-sm text-muted-foreground">Sign in to your workspace</p>
        </div>

        {/* Glass card */}
        <div className="rounded-3xl border border-white/50 bg-white/40 p-7 shadow-2xl backdrop-blur-2xl dark:border-white/10 dark:bg-white/[0.06] sm:p-8">
          {locked ? (
            <div className="flex flex-col items-center gap-3 py-4 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-destructive/15 text-destructive">
                <ShieldAlert className="h-6 w-6" />
              </div>
              <h2 className="text-base font-semibold text-foreground">Account locked</h2>
              <p className="text-sm text-muted-foreground">
                Too many failed attempts. This account is locked for security. Reset it from the
                machine running the backend, then reload.
              </p>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <Field
                icon={<User className="h-4 w-4" />}
                type="text"
                placeholder="Username"
                autoComplete="username"
                value={username}
                onChange={setUsername}
              />
              <div className="relative">
                <Field
                  icon={<Lock className="h-4 w-4" />}
                  type={show ? "text" : "password"}
                  placeholder="Password"
                  autoComplete="current-password"
                  value={password}
                  onChange={setPassword}
                  rightPad
                />
                <button
                  type="button"
                  onClick={() => setShow((s) => !s)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground/70 transition-colors hover:text-foreground"
                  aria-label={show ? "Hide password" : "Show password"}
                  tabIndex={-1}
                >
                  {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>

              {error && (
                <p className="rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-[13px] leading-snug text-destructive">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={busy || !password}
                className="group/btn mt-1 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-white shadow-lg transition-all hover:brightness-105 active:scale-[0.99] disabled:opacity-60"
                style={{ backgroundImage: "var(--nm-grad)", boxShadow: "var(--nm-glow)" }}
              >
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <>
                    Sign in
                    <ArrowRight className="h-4 w-4 transition-transform group-hover/btn:translate-x-0.5" />
                  </>
                )}
              </button>
            </form>
          )}
        </div>

        <p className="mt-5 text-center text-xs text-muted-foreground/70">
          Protected workspace · locks after 10 failed attempts
        </p>
      </div>
    </div>
  );
}

function Field({
  icon,
  type,
  placeholder,
  value,
  onChange,
  autoComplete,
  rightPad,
}: {
  icon: React.ReactNode;
  type: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete?: string;
  rightPad?: boolean;
}) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground/70">
        {icon}
      </span>
      <input
        type={type}
        placeholder={placeholder}
        value={value}
        autoComplete={autoComplete}
        onChange={(e) => onChange(e.target.value)}
        className={`w-full rounded-xl border border-white/50 bg-white/50 py-3 pl-10 text-[15px] text-foreground shadow-inner backdrop-blur-md transition-all placeholder:text-muted-foreground/60 focus:border-primary/50 focus:bg-white/70 focus:outline-none focus:ring-2 focus:ring-primary/30 dark:border-white/10 dark:bg-white/[0.05] dark:focus:bg-white/[0.09] ${
          rightPad ? "pr-11" : "pr-4"
        }`}
      />
    </div>
  );
}
