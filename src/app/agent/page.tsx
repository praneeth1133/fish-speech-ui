"use client";

/**
 * /agent — Voice Agent page.
 *
 * Connects the browser to the local Pipecat voice agent over WebRTC,
 * audio only. Flow when the user clicks "Start Voice Session":
 *
 *   1. POST /api/agent/start — best-effort. Asks the CallMaker controller to
 *      pause Fish Speech + Ollama and spawn the Pipecat agent. If the
 *      controller is unreachable we still try to connect, in case the agent
 *      is already running.
 *   2. A SmallWebRTCTransport (Pipecat client-js) negotiates a WebRTC peer
 *      connection with the agent's /api/offer endpoint. Microphone audio
 *      streams up; the agent's TTS audio streams back and plays through a
 *      hidden <audio> element.
 *   3. "End Session" tears down the peer connection and POSTs /api/agent/stop
 *      so Fish Speech comes back online.
 *
 * The agent pipeline is VAD → faster-whisper STT → Claude → Cartesia TTS.
 * This page is audio-only: enableCam is false, so no camera is opened and no
 * video track is ever negotiated.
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
  Volume2,
  Copy,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { PipecatClient } from "@pipecat-ai/client-js";
import { SmallWebRTCTransport } from "@pipecat-ai/small-webrtc-transport";
import { AgentKnowledge } from "@/components/agent-knowledge";

interface ControllerStatus {
  fish_running: boolean | null;
  agent_running: boolean;
  gpu: { used_mb: number | null; total_mb: number | null; util_pct: number | null };
  error?: string;
}

type SessionState = "idle" | "starting" | "live" | "stopping" | "error";

// Base URL of the local Pipecat agent (the SmallWebRTC server on port 8081).
// In production this is the ngrok tunnel that points at the agent; for local
// development it defaults to localhost.
const AGENT_BASE = (
  process.env.NEXT_PUBLIC_AGENT_URL || "http://localhost:8081"
).replace(/\/$/, "");

// Abort the WebRTC handshake if it can't establish in this long, so a failed
// ICE negotiation surfaces an error instead of an endless spinner.
const CONNECT_TIMEOUT_MS = 25_000;

// --------------------------------------------------------------------------
// WebRTC diagnostics
//
// We can't open dev tools on the user's phone, so we wrap RTCPeerConnection
// and funnel every ICE candidate, candidate error and state change into the
// on-screen Session log. The patch is installed once and survives reconnects;
// counters are reset per attempt. `rtcDiagSummary()` gives a one-line verdict.
// --------------------------------------------------------------------------
const rtcDiag = { host: 0, srflx: 0, prflx: 0, relay: 0, candErrors: 0, turnErrors: 0 };
let rtcDiagLog: (line: string) => void = () => {};

function rtcDiagSummary(): string {
  return (
    `candidates host=${rtcDiag.host} srflx=${rtcDiag.srflx} relay=${rtcDiag.relay}` +
    ` — candidate errors=${rtcDiag.candErrors} (turn=${rtcDiag.turnErrors})`
  );
}

function installRtcDiagnostics(log: (line: string) => void): void {
  rtcDiagLog = log;
  rtcDiag.host = rtcDiag.srflx = rtcDiag.prflx = rtcDiag.relay = 0;
  rtcDiag.candErrors = rtcDiag.turnErrors = 0;

  const flag = window as Window & { __rtcDiagInstalled?: boolean };
  if (flag.__rtcDiagInstalled) return;
  flag.__rtcDiagInstalled = true;

  const Native = window.RTCPeerConnection;
  function Patched(this: unknown, config?: RTCConfiguration): RTCPeerConnection {
    const pc = new Native(config);
    rtcDiagLog(
      `[pc] created — ${config?.iceServers?.length ?? 0} ICE server group(s) configured`,
    );
    pc.addEventListener("icegatheringstatechange", () =>
      rtcDiagLog(`[ice] gathering: ${pc.iceGatheringState}`),
    );
    pc.addEventListener("iceconnectionstatechange", () =>
      rtcDiagLog(`[ice] state: ${pc.iceConnectionState}`),
    );
    pc.addEventListener("connectionstatechange", () =>
      rtcDiagLog(`[ice] connection: ${pc.connectionState}`),
    );
    pc.addEventListener("icecandidate", (e) => {
      const c = e.candidate;
      if (!c) {
        rtcDiagLog("[ice] candidate gathering complete");
        return;
      }
      const t = c.type ?? "?";
      if (t === "host") rtcDiag.host++;
      else if (t === "srflx") rtcDiag.srflx++;
      else if (t === "prflx") rtcDiag.prflx++;
      else if (t === "relay") rtcDiag.relay++;
      rtcDiagLog(`[cand] ${t} ${c.protocol ?? ""} ${c.address ?? "?"}:${c.port ?? "?"}`);
    });
    pc.addEventListener("icecandidateerror", (e) => {
      rtcDiag.candErrors++;
      const url = e.url ?? "";
      if (url.startsWith("turn")) rtcDiag.turnErrors++;
      rtcDiagLog(`[cand-ERROR] ${url} code=${e.errorCode} ${e.errorText ?? ""}`);
    });
    return pc;
  }
  Patched.prototype = Native.prototype;
  window.RTCPeerConnection = Patched as unknown as typeof RTCPeerConnection;
  rtcDiagLog("[diag] WebRTC logging installed");
}

export default function VoiceAgentPage() {
  const [status, setStatus] = useState<ControllerStatus | null>(null);
  const [sessionState, setSessionState] = useState<SessionState>("idle");
  const [transcript, setTranscript] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [audioBlocked, setAudioBlocked] = useState(false);

  // Pipecat client + the <audio> element that plays the agent's voice. Kept
  // in refs so audio frames never trigger React re-renders.
  const clientRef = useRef<PipecatClient | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const log = useCallback((line: string) => {
    const stamp = new Date().toLocaleTimeString();
    setTranscript((t) => [...t, `${stamp}  ${line}`]);
  }, []);

  const copyLog = useCallback(() => {
    if (!navigator.clipboard) {
      toast.error("Couldn't copy — select the log text manually");
      return;
    }
    navigator.clipboard.writeText(transcript.join("\n")).then(
      () => toast.success("Log copied — paste it here to share"),
      () => toast.error("Couldn't copy — select the log text manually"),
    );
  }, [transcript]);

  // ----------------------------------------------------------------------
  // Poll controller status while the page is open
  // ----------------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    const pull = async () => {
      // The CallMaker controller is OPTIONAL — it only exists to pause Fish and
      // spawn the agent. The agent itself is the source of truth for whether
      // voice is available, so ping it directly rather than trusting (or
      // waiting on) a controller that may not be running at all.
      const [ctrl, agentAlive] = await Promise.all([
        fetch("/api/agent/status", { cache: "no-store" })
          .then((r) => (r.ok ? (r.json() as Promise<ControllerStatus>) : null))
          .catch(() => null),
        // Aliveness ping: any HTTP response (incl. the gate's 403) means the
        // agent is up; only a network error means it's down.
        fetch(`${AGENT_BASE}/api/knowledge`, { cache: "no-store" })
          .then(() => true)
          .catch(() => false),
      ]);
      if (cancelled) return;
      setStatus({
        fish_running: ctrl?.fish_running ?? null,
        gpu: ctrl?.gpu ?? { used_mb: null, total_mb: null, util_pct: null },
        agent_running: agentAlive,
      });
    };
    pull();
    const interval = setInterval(pull, 4_000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  // ----------------------------------------------------------------------
  // WebRTC connection to the agent
  // ----------------------------------------------------------------------
  const disconnectAgent = useCallback(async () => {
    const client = clientRef.current;
    clientRef.current = null;
    if (client) {
      try {
        await client.disconnect();
      } catch {
        /* ignore — already gone */
      }
    }
    if (audioRef.current) audioRef.current.srcObject = null;
  }, []);

  // Retry audio playback from a user gesture — for mobile autoplay blocking.
  const enableAudio = useCallback(() => {
    audioRef.current?.play().then(
      () => setAudioBlocked(false),
      () => {
        /* still blocked — leave the button up */
      },
    );
  }, []);

  const connectAgent = useCallback(async () => {
    await disconnectAgent();

    installRtcDiagnostics(log);
    log(`[start] connecting to ${AGENT_BASE}`);

    // STUN covers the usual NAT cases. A TURN relay (set the NEXT_PUBLIC_TURN_*
    // env vars) is needed when the phone and PC can't reach each other
    // directly — e.g. WiFi "client isolation" on the same network.
    const iceServers: RTCIceServer[] = [
      { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
    ];
    const turnUrl = process.env.NEXT_PUBLIC_TURN_URL;
    if (turnUrl) {
      iceServers.push({
        urls: turnUrl
          .split(",")
          .map((u) => u.trim())
          .filter(Boolean),
        username: process.env.NEXT_PUBLIC_TURN_USERNAME,
        credential: process.env.NEXT_PUBLIC_TURN_CREDENTIAL,
      });
    }
    log(`[config] ${iceServers.length} ICE group(s) — TURN ${turnUrl ? "ON" : "OFF"}`);

    const client = new PipecatClient({
      transport: new SmallWebRTCTransport({ iceServers }),
      enableMic: true,
      enableCam: false,
      callbacks: {
        onBotReady: () => log("[agent] ready — say something"),
        onUserTranscript: (data) => {
          if (data.final && data.text.trim()) log(`you: ${data.text.trim()}`);
        },
        onBotOutput: (data) => {
          if (data.text.trim()) log(`agent: ${data.text.trim()}`);
        },
        onTrackStarted: (track, participant) => {
          if (!participant?.local) log(`[track] received ${track.kind} from agent`);
          // Play the agent's voice. Ignore our own outgoing mic track.
          if (track.kind !== "audio" || participant?.local) return;
          const el = audioRef.current;
          if (!el) return;
          el.srcObject = new MediaStream([track]);
          // Mobile browsers may block autoplay; if play() is rejected we
          // surface a "tap to hear the agent" button — a tap is a gesture.
          el.play().then(
            () => setAudioBlocked(false),
            () => setAudioBlocked(true),
          );
        },
        onDisconnected: () => {
          log("[disconnected]");
          // Only downgrade a live session; leave starting/error states alone.
          setSessionState((s) => (s === "live" ? "idle" : s));
        },
        onError: (msg) => {
          const detail = (msg as unknown as { data?: { message?: string } })?.data
            ?.message;
          log(`[error] ${detail ?? "agent error"}`);
        },
        onDeviceError: () => {
          log("[mic-ERROR] couldn't access the microphone — check browser permissions");
        },
      },
    });
    clientRef.current = client;

    try {
      // Mint a short-lived token so the agent accepts this connection. The
      // /api/agent/token route is gated (browser session or an agent-scoped API
      // key); the agent verifies the token before answering the SDP offer, so
      // the agent tunnel can't be used anonymously.
      let offerUrl = `${AGENT_BASE}/api/offer`;
      try {
        const tokRes = await fetch("/api/agent/token", { cache: "no-store" });
        const tok = await tokRes.json().catch(() => ({}));
        if (tokRes.ok && tok.token) {
          offerUrl += `?t=${encodeURIComponent(tok.token)}`;
          log("[auth] agent token acquired");
        } else {
          log(`[auth] token unavailable (${tok.error || tokRes.status})`);
        }
      } catch {
        log("[auth] couldn't reach the token endpoint");
      }

      await Promise.race([
        client.connect({ webrtcUrl: offerUrl }),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error("Connection timed out — the agent never answered.")),
            CONNECT_TIMEOUT_MS,
          ),
        ),
      ]);
      log("[connected] WebRTC link established");
    } catch (err) {
      log(`[FAILED] ${err instanceof Error ? err.message : String(err)}`);
      log(`[summary] ${rtcDiagSummary()}`);
      throw err;
    }
  }, [disconnectAgent, log]);

  // ----------------------------------------------------------------------
  // Start / stop session
  // ----------------------------------------------------------------------
  const handleStart = useCallback(async () => {
    setSessionState("starting");
    setErrorMsg(null);
    setTranscript([]);
    setAudioBlocked(false);

    // Best-effort: ask the controller to free the GPU and spawn the agent.
    // If it's unreachable we still try to connect — the agent may already be
    // running independently of the controller.
    let controllerStarted = false;
    try {
      const res = await fetch("/api/agent/start", { method: "POST" });
      if (res.ok) {
        controllerStarted = true;
        toast.info("Voice agent starting…", {
          description: "Pausing Fish Speech and loading Whisper.",
        });
      } else {
        // No CallMaker controller in this setup — talking straight to the
        // agent is the normal path, so don't alarm the user about it.
        log("[start] no controller — connecting directly to the agent");
      }
    } catch {
      log("[start] no controller — connecting directly to the agent");
    }

    try {
      // If the controller just spawned the agent, give it a moment to boot
      // uvicorn and load the Whisper model before the WebRTC handshake.
      if (controllerStarted) await new Promise((r) => setTimeout(r, 3_000));
      await connectAgent();
      setSessionState("live");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      setSessionState("error");
      await disconnectAgent();
      toast.error("Couldn't connect to the voice agent", { description: msg });
    }
  }, [connectAgent, disconnectAgent, log]);

  const handleStop = useCallback(async () => {
    setSessionState("stopping");
    await disconnectAgent();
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
    } catch (err) {
      toast.warning("Stopped, but couldn't reach the controller", {
        description: err instanceof Error ? err.message : String(err),
      });
    }
    setSessionState("idle");
  }, [disconnectAgent]);

  // Tear the session down if the user navigates away mid-call.
  useEffect(() => {
    return () => {
      void disconnectAgent();
    };
  }, [disconnectAgent]);

  // ----------------------------------------------------------------------
  // Render
  // ----------------------------------------------------------------------
  const gpuPct =
    status?.gpu.used_mb && status?.gpu.total_mb
      ? Math.round((status.gpu.used_mb / status.gpu.total_mb) * 100)
      : null;

  return (
    <div className="flex flex-col h-full">
      {/* Hidden element that plays the agent's voice back to the user. */}
      <audio ref={audioRef} autoPlay playsInline className="hidden" />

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
                <span className="text-sm">Pausing Fish Speech + connecting…</span>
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
                {audioBlocked && (
                  <Button
                    size="lg"
                    variant="outline"
                    className="w-full gap-2"
                    onClick={enableAudio}
                  >
                    <Volume2 className="h-5 w-5" />
                    Tap to hear the agent
                  </Button>
                )}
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
                    <p className="font-medium text-destructive">Couldn&apos;t connect</p>
                    <p className="text-muted-foreground text-[12px] mt-0.5">{errorMsg}</p>
                  </div>
                </div>
                <Button onClick={handleStart} variant="outline" className="w-full">
                  Try again
                </Button>
              </>
            )}
          </div>

          {/* Knowledge — teach the agent live from docs or typed notes */}
          <AgentKnowledge agentBase={AGENT_BASE} />

          {/* Transcript / diagnostics log */}
          <div className="rounded-xl border border-border bg-card/40 p-4">
            <div className="flex items-center gap-2 mb-2">
              <CheckCircle2 className="h-4 w-4 text-primary" />
              <span className="text-sm font-medium">Session log</span>
              {transcript.length > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  className="ml-auto h-7 gap-1.5 text-xs"
                  onClick={copyLog}
                >
                  <Copy className="h-3 w-3" />
                  Copy log
                </Button>
              )}
            </div>
            <div className="font-mono text-xs text-muted-foreground whitespace-pre-wrap break-all min-h-[120px]">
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
