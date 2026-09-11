"use client";

import { useState } from "react";
import { Play, Loader2, AlertCircle } from "lucide-react";

/**
 * "Start Backend" button shown in the sidebar when the Fish Speech backend is
 * offline. It hits the local-only /api/backend/start route (which launches the
 * detached PowerShell launcher on the host PC), then polls /api/health until
 * the model has loaded into VRAM (~20-40s), calling `onOnline` so the sidebar
 * flips to "Server Online" without a manual refresh.
 *
 * Only meaningful on the local / Wi-Fi portal — on the hosted Vercel site the
 * route returns a clear "open it on the PC" message, which we surface inline.
 */
export function StartBackendButton({ onOnline }: { onOnline: () => void }) {
  const [phase, setPhase] = useState<"idle" | "starting" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);

  const waitUntilOnline = async (deadlineMs: number) => {
    const end = Date.now() + deadlineMs;
    while (Date.now() < end) {
      await new Promise((r) => setTimeout(r, 2500));
      try {
        const res = await fetch("/api/health", {
          cache: "no-store",
          signal: AbortSignal.timeout(6000),
        });
        const data = (await res.json().catch(() => null)) as { status?: string } | null;
        if (data?.status === "connected") return true;
      } catch {
        /* keep polling */
      }
    }
    return false;
  };

  const start = async () => {
    setPhase("starting");
    setMessage(null);
    try {
      const res = await fetch("/api/backend/start", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPhase("error");
        setMessage(data.error || "Couldn't start the backend.");
        return;
      }
      if (data.alreadyRunning) {
        onOnline();
        setPhase("idle");
        return;
      }
      // Launched — wait for the model to finish loading.
      const ok = await waitUntilOnline(75_000);
      if (ok) {
        onOnline();
        setPhase("idle");
      } else {
        setPhase("error");
        setMessage("Backend is starting but isn't up yet — give it a moment, then re-check.");
      }
    } catch {
      setPhase("error");
      setMessage("Request failed. Is the app open on the PC running Fish Speech?");
    }
  };

  return (
    <div className="space-y-1.5">
      <button
        onClick={start}
        disabled={phase === "starting"}
        className="flex w-full items-center justify-center gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-[12px] font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-70"
      >
        {phase === "starting" ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Starting backend…
          </>
        ) : (
          <>
            <Play className="h-3.5 w-3.5" />
            Start Backend
          </>
        )}
      </button>
      {phase === "error" && message && (
        <p className="flex items-start gap-1.5 px-1 text-[11px] leading-snug text-amber-600 dark:text-amber-400">
          <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
          <span>{message}</span>
        </p>
      )}
    </div>
  );
}
