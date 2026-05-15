"use client";

/**
 * /agent — Voice Agent page.
 *
 * Flow when the user opens this page:
 *   1. GET /api/agent/status → see current state of Fish Speech + agent + GPU
 *   2. User clicks "Start Voice Session" → POST /api/agent/start, which on
 *      the local machine kills Fish Speech + Ollama, waits 2 s for VRAM to
 *      free, then spawns the Pipecat agent.
 *   3. Once the controller reports agent_running=true, browser opens a
 *      WebSocket directly to the agent's /ws endpoint on the same ngrok
 *      static tunnel (via the /agent-ws/* path) — that path is for the
 *      Pipecat WebSocket transport, NOT for the controller.
 *   4. Microphone capture in an AudioWorklet, 16 kHz PCM-16 frames at 20 ms
 *      intervals → WebSocket → Pipecat does VAD/STT/Claude/Cartesia → audio
 *      frames back → Web Audio playback.
 *   5. User clicks "End Session" → POST /api/agent/stop, which kills the
 *      agent and brings Fish Speech back online.
 *
 * Latency budget (typical, warm GPU):
 *   VAD end-of-turn       ~100 ms
 *   faster-whisper small  ~150 ms
 *   Claude TTFT (cached)  ~400 ms
 *   Cartesia first audio  ~100 ms
 *   Network in/out         ~50 ms
 *   ────────────────────────────
 *   user-hears-reply       ~800 ms  ← sub-second target hit
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Mic,
  MicOff,
  Loader2,
  Power,
  AlertTriangle,
  Cpu,
  Gauge,
  CheckCircle2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";

interface ControllerStatus {
  fish_running: boolean | null;
  agent_running: boolean;
  gpu: { used_mb: number | null; total_mb: number | null; util_pct: number | null };
  error?: string;
}

type SessionState = "idle" | "starting" | "live" | "stopping" | "error";

export default function VoiceAgentPage() {
  const [status, setStatus] = useState<ControllerStatus | null>(null);
  const [sessionState, setSessionState] = useState<SessionState>("idle");
  const [transcript, setTranscript] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // WebRTC / WebSocket refs — kept outside React state to avoid re-renders
  // on every audio frame.
  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const workletRef = useRef<AudioWorkletNode | null>(null);
  const playbackTimeRef = useRef<number>(0);

  // ----------------------------------------------------------------------
  // Poll controller status while page is open
  // ----------------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    const pull = async () => {
      try {
        const res = await fetch("/api/agent/status", { cache: "no-store" });
        const data = (await res.json()) as ControllerStatus;
        if (!cancelled) setStatus(data);
      } catch {
        /* ignore — UI keeps the last good snapshot */
      }
    };
    pull();
    const interval = setInterval(pull, 3_000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  // ----------------------------------------------------------------------
  // Start / stop session via the controller
  // ----------------------------------------------------------------------
  const handleStart = useCallback(async () => {
    setSessionState("starting");
    setErrorMsg(null);
    setTranscript([]);
    try {
      const res = await fetch("/api/agent/start", { method: "POST" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || body.hint || `HTTP ${res.status}`);
      }
      // Give Pipecat ~3 s after the controller reports started before we
      // try the WebSocket — uvicorn boot + model warmup is slow.
      toast.info("Voice agent starting…", {
        description: "Pausing Fish Speech and loading Whisper.",
      });
      await new Promise((r) => setTimeout(r, 3_000));
      await openWebSocket();
      setSessionState("live");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      setSessionState("error");
      toast.error("Couldn't start voice agent", { description: msg });
    }
  }, []);

  const handleStop = useCallback(async () => {
    setSessionState("stopping");
    closeWebSocket();
    try {
      const res = await fetch("/api/agent/stop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ restart_fish: true }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      toast.success("Voice agent stopped", {
        description: "Fish Speech is coming back online.",
      });
      setSessionState("idle");
    } catch (err) {
      toast.error("Failed to stop cleanly", {
        description: err instanceof Error ? err.message : String(err),
      });
      setSessionState("error");
    }
  }, []);

  // ----------------------------------------------------------------------
  // WebSocket + AudioWorklet plumbing
  // ----------------------------------------------------------------------
  const openWebSocket = useCallback(async () => {
    // Talk directly to the local agent through the same ngrok tunnel
    // under the /agent-ws/ path. The user is expected to set the static
    // domain in the controller's reverse-proxy config (see README).
    const agentWsBase =
      process.env.NEXT_PUBLIC_AGENT_WS_URL ||
      // Best-effort default for the existing ngrok-tunneled setup:
      `wss://${typeof window !== "undefined" ? window.location.host : ""}/agent-ws`;

    const ws = new WebSocket(`${agentWsBase}/ws`);
    ws.binaryType = "arraybuffer";
    wsRef.current = ws;

    ws.onopen = () => {
      setTranscript((t) => [...t, "[connected — say something]"]);
    };
    ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        playPcm(ev.data);
      } else if (typeof ev.data === "string") {
        // Pipecat occasionally sends JSON status frames; show them as faint
        // log lines for now.
        setTranscript((t) => [...t, ev.data as string]);
      }
    };
    ws.onerror = () => {
      setErrorMsg("WebSocket error — see browser console");
    };
    ws.onclose = () => {
      setTranscript((t) => [...t, "[disconnected]"]);
      cleanupAudio();
    };

    await startMicCapture();
  }, []);

  const closeWebSocket = useCallback(() => {
    try { wsRef.current?.close(); } catch { /* ignore */ }
    wsRef.current = null;
    cleanupAudio();
  }, []);

  // Capture microphone, downsample to 16 kHz mono Int16, send 20 ms frames.
  async function startMicCapture() {
    micStreamRef.current = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        sampleRate: 16000,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    const audioCtx = new AudioContext({ sampleRate: 16000 });
    audioCtxRef.current = audioCtx;
    const source = audioCtx.createMediaStreamSource(micStreamRef.current);

    // Inline worklet — emits 16-bit PCM frames every 20 ms (320 samples)
    const workletCode = `
      class PCMWorklet extends AudioWorkletProcessor {
        constructor() { super(); this.buf = []; }
        process(inputs) {
          const ch = inputs[0][0];
          if (!ch) return true;
          for (let i = 0; i < ch.length; i++) this.buf.push(ch[i]);
          const target = 320;
          while (this.buf.length >= target) {
            const slice = this.buf.splice(0, target);
            const i16 = new Int16Array(target);
            for (let i = 0; i < target; i++) {
              const s = Math.max(-1, Math.min(1, slice[i]));
              i16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
            }
            this.port.postMessage(i16.buffer, [i16.buffer]);
          }
          return true;
        }
      }
      registerProcessor('pcm', PCMWorklet);
    `;
    const blob = new Blob([workletCode], { type: "application/javascript" });
    await audioCtx.audioWorklet.addModule(URL.createObjectURL(blob));
    const worklet = new AudioWorkletNode(audioCtx, "pcm");
    workletRef.current = worklet;
    source.connect(worklet);
    worklet.port.onmessage = (ev) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(ev.data);
    };
  }

  function playPcm(buf: ArrayBuffer) {
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    // Pipecat default is 16 kHz mono 16-bit PCM in/out — same as input.
    const i16 = new Int16Array(buf);
    const f32 = new Float32Array(i16.length);
    for (let i = 0; i < i16.length; i++) f32[i] = i16[i] / 0x8000;
    const audioBuf = ctx.createBuffer(1, f32.length, 16000);
    audioBuf.copyToChannel(f32, 0);
    const src = ctx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(ctx.destination);
    // Queue chunks back-to-back so playback stays gap-free.
    const startAt = Math.max(ctx.currentTime, playbackTimeRef.current);
    src.start(startAt);
    playbackTimeRef.current = startAt + audioBuf.duration;
  }

  function cleanupAudio() {
    try {
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
    } catch { /* ignore */ }
    try { workletRef.current?.disconnect(); } catch { /* ignore */ }
    try { audioCtxRef.current?.close(); } catch { /* ignore */ }
    micStreamRef.current = null;
    workletRef.current = null;
    audioCtxRef.current = null;
    playbackTimeRef.current = 0;
  }

  useEffect(() => () => { closeWebSocket(); }, [closeWebSocket]);

  // ----------------------------------------------------------------------
  // Render
  // ----------------------------------------------------------------------
  const gpuPct =
    status?.gpu.used_mb && status?.gpu.total_mb
      ? Math.round((status.gpu.used_mb / status.gpu.total_mb) * 100)
      : null;

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-4 sm:px-6 py-4 border-b border-border gap-2 flex-wrap">
        <div>
          <h2 className="text-lg font-semibold text-foreground flex items-center gap-2">
            <Mic className="h-4 w-4" />
            Voice Agent
          </h2>
          <p className="text-sm text-muted-foreground">
            Local Pipecat + Claude + Cartesia. Pauses Fish Speech automatically.
          </p>
        </div>
        <Badge variant="outline" className="text-[10px]">
          ~700-900 ms latency target
        </Badge>
      </div>

      {/* Status row */}
      <div className="px-4 sm:px-6 py-3 border-b border-border">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <StatusTile
            icon={<Cpu className="h-4 w-4" />}
            label="Fish Speech"
            value={
              status?.fish_running == null
                ? "—"
                : status.fish_running
                  ? "running"
                  : "paused"
            }
            tone={
              status?.fish_running == null
                ? "muted"
                : status.fish_running
                  ? "green"
                  : "amber"
            }
          />
          <StatusTile
            icon={<Mic className="h-4 w-4" />}
            label="Voice Agent"
            value={status?.agent_running ? "online" : "offline"}
            tone={status?.agent_running ? "green" : "muted"}
          />
          <StatusTile
            icon={<Gauge className="h-4 w-4" />}
            label="GPU"
            value={
              gpuPct != null
                ? `${gpuPct}% (${(status!.gpu.used_mb! / 1024).toFixed(1)}/${(status!.gpu.total_mb! / 1024).toFixed(1)} GB)`
                : "unknown"
            }
            tone={gpuPct != null && gpuPct > 90 ? "amber" : "muted"}
          />
        </div>
      </div>

      {/* Main controls */}
      <div className="flex-1 overflow-auto p-4 sm:p-6">
        <div className="max-w-2xl mx-auto space-y-5">
          <div className="rounded-xl border border-border bg-card/40 p-6 space-y-4">
            {sessionState === "idle" && (
              <>
                <p className="text-sm text-muted-foreground">
                  Starting will <strong>pause Fish Speech and Ollama</strong> to
                  free GPU memory for the voice agent (Whisper STT + Claude LLM
                  + Cartesia TTS). Fish Speech comes back automatically when you
                  end the session.
                </p>
                <Button size="lg" className="w-full gap-2" onClick={handleStart}>
                  <Power className="h-5 w-5" />
                  Start Voice Session
                </Button>
              </>
            )}

            {sessionState === "starting" && (
              <div className="flex items-center justify-center py-6 gap-3">
                <Loader2 className="h-5 w-5 animate-spin text-primary" />
                <span className="text-sm">Pausing Fish Speech + loading models…</span>
              </div>
            )}

            {sessionState === "live" && (
              <>
                <div className="flex items-center gap-2">
                  <span className="relative flex h-3 w-3">
                    <span className="animate-ping absolute inline-flex h-3 w-3 rounded-full bg-green-400 opacity-75" />
                    <span className="relative inline-flex h-3 w-3 rounded-full bg-green-500" />
                  </span>
                  <span className="text-sm font-medium">Live — speak naturally</span>
                </div>
                <Button
                  size="lg"
                  className="w-full gap-2"
                  variant="destructive"
                  onClick={handleStop}
                >
                  <MicOff className="h-5 w-5" />
                  End Session
                </Button>
              </>
            )}

            {sessionState === "stopping" && (
              <div className="flex items-center justify-center py-6 gap-3">
                <Loader2 className="h-5 w-5 animate-spin text-primary" />
                <span className="text-sm">Stopping + restoring Fish Speech…</span>
              </div>
            )}

            {sessionState === "error" && (
              <>
                <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
                  <AlertTriangle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
                  <div className="text-sm">
                    <p className="font-medium text-destructive">Couldn&apos;t start</p>
                    <p className="text-muted-foreground text-[12px] mt-0.5">{errorMsg}</p>
                  </div>
                </div>
                <Button onClick={handleStart} variant="outline" className="w-full">
                  Try again
                </Button>
              </>
            )}
          </div>

          {/* Transcript / log */}
          <div className="rounded-xl border border-border bg-card/40 p-4">
            <div className="flex items-center gap-2 mb-2">
              <CheckCircle2 className="h-4 w-4 text-primary" />
              <span className="text-sm font-medium">Session log</span>
            </div>
            <div className="font-mono text-xs text-muted-foreground whitespace-pre-wrap min-h-[120px]">
              {transcript.length === 0
                ? "No session activity yet. Start a session to see live status."
                : transcript.join("\n")}
            </div>
          </div>

          <p className="text-[11px] text-muted-foreground">
            Need a different voice? Set <code>CARTESIA_VOICE_ID</code> in
            <code className="mx-1">CallMaker/controller/.env</code> and pick from
            <a
              className="underline ml-1"
              href="https://docs.cartesia.ai/getting-started/available-models"
              target="_blank"
              rel="noreferrer"
            >
              Cartesia&apos;s voice library
            </a>.
          </p>
        </div>
      </div>
    </div>
  );
}

function StatusTile({
  icon,
  label,
  value,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  tone: "green" | "amber" | "muted";
}) {
  const toneCls =
    tone === "green"
      ? "text-emerald-600 dark:text-emerald-400"
      : tone === "amber"
        ? "text-amber-600 dark:text-amber-400"
        : "text-muted-foreground";
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border bg-card/60 px-3 py-2.5">
      <span className={toneCls}>{icon}</span>
      <div className="min-w-0">
        <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
          {label}
        </p>
        <p className={`text-sm font-medium truncate ${toneCls}`}>{value}</p>
      </div>
    </div>
  );
}
