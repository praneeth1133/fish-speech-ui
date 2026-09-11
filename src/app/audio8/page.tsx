"use client";

import { useState } from "react";
import { AudioPlayer } from "@/components/audio-player";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Sparkles, Loader2, Download, Info } from "lucide-react";
import { toast } from "sonner";

const SAMPLES = [
  "Once upon a time, in a small village by the sea, there lived a curious little fox.",
  "Breaking news: scientists have discovered a new way to generate speech on your own machine.",
  "Hello! I'm Audio 8, a compact preview text to speech model running locally.",
];

export default function Audio8Page() {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [maxTokens, setMaxTokens] = useState(1024);
  const [phase, setPhase] = useState<string | null>(null);

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  // Fish and Audio8 can't share the GPU, so a fresh Audio8 request may need to
  // swap the GPU from Fish (~60s). We do that swap OUT OF BAND — kick it off,
  // poll status with visible progress — so the generation request itself is
  // always fast and never dies to a gateway/proxy timeout mid-switch.
  const ensureAudio8Ready = async (): Promise<boolean> => {
    const getStatus = async () => {
      try {
        return await (await fetch("/api/audio8/status")).json();
      } catch {
        return null;
      }
    };

    let s = await getStatus();
    if (s?.audio8Up) return true;

    setPhase("Starting Audio8 — freeing the GPU from Fish…");
    let warm: { onVercel?: boolean } = {};
    try {
      warm = await (await fetch("/api/audio8/warmup", { method: "POST" })).json();
    } catch {
      /* ignore — we'll poll status regardless */
    }
    if (warm?.onVercel) {
      toast.error("Audio8 needs the local app", {
        description:
          "The hosted site can't start the engine. Open the app on the PC running it (local / Wi-Fi / Tailscale), then try again.",
      });
      return false;
    }

    const deadline = Date.now() + 135000; // ~2¼ min: VRAM release + model load
    while (Date.now() < deadline) {
      await sleep(3000);
      s = await getStatus();
      if (s?.audio8Up) return true;
      if (s && !s.fishUp) setPhase("Starting Audio8 — loading the model…");
    }
    toast.error("Audio8 didn't start in time", {
      description:
        "The GPU may be busy. Try again shortly, or use the Server Control window to switch engines.",
    });
    return false;
  };

  const generate = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    setPhase(null);
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    setAudioUrl(null);
    try {
      // 1. Make sure Audio8 is the loaded engine (out-of-band, with progress).
      if (!(await ensureAudio8Ready())) return;

      // 2. Generate — Audio8 is up now, so this is fast (~3s).
      setPhase("Generating…");
      const res = await fetch("/api/audio8/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: t, max_new_tokens: maxTokens }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      setAudioUrl(URL.createObjectURL(blob));
      toast.success("Audio8 generated");
    } catch (e) {
      toast.error("Generation failed", {
        description: e instanceof Error ? e.message : "Unknown error",
      });
    } finally {
      setBusy(false);
      setPhase(null);
    }
  };

  return (
    <div className="flex flex-col h-full">
      <div className="border-b px-6 py-4">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Sparkles className="h-5 w-5" /> Audio8 TTS
          <Badge variant="secondary" className="text-[10px]">Preview · on-device</Badge>
        </h2>
        <p className="text-sm text-muted-foreground">
          Compact 0.3B model, runs locally on your GPU · English &amp; Chinese
        </p>
      </div>

      <div className="flex-1 overflow-auto p-6">
        <div className="mx-auto max-w-3xl space-y-4">
          <div className="flex flex-wrap gap-2">
            {SAMPLES.map((s, i) => (
              <button
                key={i}
                onClick={() => setText(s)}
                className="rounded-full border border-border bg-card/50 px-3 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                {s.slice(0, 42)}…
              </button>
            ))}
          </div>

          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Type something for Audio8 to speak…"
            className="h-44 w-full resize-none rounded-2xl border border-border bg-card/50 p-4 text-[15px] text-foreground placeholder:text-muted-foreground/60 focus:border-primary/50 focus:outline-none focus:ring-2 focus:ring-primary/20"
          />

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              Length cap
              <select
                value={maxTokens}
                onChange={(e) => setMaxTokens(Number(e.target.value))}
                className="rounded-md border border-border bg-card px-2 py-1 text-xs"
              >
                <option value={512}>Short (fast)</option>
                <option value={1024}>Normal</option>
                <option value={2048}>Long</option>
              </select>
            </label>
            <Button
              onClick={generate}
              disabled={busy || !text.trim()}
              className="ml-auto gap-2"
              style={{ backgroundImage: "var(--nm-grad)" }}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {busy ? (phase && !phase.startsWith("Generating") ? "Starting…" : "Generating…") : "Generate"}
            </Button>
          </div>

          {busy && (
            <p className="animate-pulse text-right text-xs text-muted-foreground">
              {phase || "Working…"}
            </p>
          )}

          {audioUrl && (
            <div className="flex items-center gap-2 rounded-2xl border border-border bg-card/60 p-3">
              <div className="min-w-[180px] flex-1">
                <AudioPlayer src={audioUrl} />
              </div>
              <a
                href={audioUrl}
                download="audio8.wav"
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium hover:bg-accent"
              >
                <Download className="h-4 w-4" /> Download
              </a>
            </div>
          )}

          <div className="flex items-start gap-2 rounded-xl border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Audio8 is an early preview (0.3B) under a non-commercial license. It shares this
              PC&apos;s GPU with Fish, so they run one at a time — your first Audio8 request swaps
              the GPU from Fish and can take ~60s. Works on the local, Wi-Fi, and Tailscale links.
              For production quality, use Fish Speech S2 Pro on the Text to Speech page.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
