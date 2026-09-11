import { backendFetch } from "../_lib/backend";
import { ensureEngine } from "@/lib/engine-manager";
import { NextResponse } from "next/server";

// TTS generation can take a while on consumer GPUs. On Vercel Hobby this is
// capped at 60s. On Pro you can bump it via vercel.json.
export const maxDuration = 300;

/**
 * Concurrency guard. The GPU serializes generations (one at a time behind the
 * backend's TTS lock), so more than a couple of in-flight requests just pile up
 * and risk the 290s window. We cap in-flight generations at 2 (1 generating +
 * 1 queued on the backend lock); a 3rd concurrent request gets a clean 429 so
 * the caller backs off instead of timing out. Module-level counter = shared
 * across requests in the single local Node server (the recommended path).
 */
const MAX_INFLIGHT_TTS = 2;
let inFlightTTS = 0;

/**
 * Thin proxy: forward the JSON body to {FISH_API_URL}/v1/tts and stream the
 * audio response straight back to the browser. No DB writes, no disk writes —
 * the browser stores the resulting blob in IndexedDB on the client side.
 */
export async function POST(request: Request) {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const body = { ...(raw as Record<string, unknown>) };

  const text = body.text;
  if (typeof text !== "string" || !text.trim()) {
    return Response.json({ error: "Text is required" }, { status: 400 });
  }
  // NB: `text` is forwarded to the model verbatim — expression tags like
  // [whisper], [laughing], [excited], [low voice] are NOT stripped. (Only
  // [short pause]/[medium pause]/[long pause] are handled specially by the
  // backend, which injects real silence instead of passing them to the model.)

  // Voice selection: callers may send `voiceId`, `voice_id`, or `reference_id`,
  // and the value may carry a "ref:" prefix (as returned in the voices list).
  // Normalise to the bare `reference_id` the model expects.
  const rawVoice =
    (body.reference_id as string | undefined) ??
    (body.voiceId as string | undefined) ??
    (body.voice_id as string | undefined);
  if (typeof rawVoice === "string" && rawVoice.trim()) {
    body.reference_id = rawVoice.trim().replace(/^ref:/i, "");
  }
  delete body.voiceId;
  delete body.voice_id;

  // Cache the reference-audio encoding across calls by default (huge for the
  // 60-100 sequential same-voice requests a story makes). Callers can override.
  if (body.reference_id && body.use_memory_cache === undefined) {
    body.use_memory_cache = "on";
  }

  // Private "Family Voices" (id "family-…") are deletable. The backend, on a
  // lookup of a missing reference, RECREATES an empty folder and silently falls
  // back to the default voice (returns audio, not an error) — so a deleted
  // family voice would keep "working" with the wrong voice. Guard against that:
  // verify the reference still exists and fail cleanly with 404 if not. Only
  // family ids pay this (catalog voices skip it); it reads status, not the audio.
  if (typeof body.reference_id === "string" && body.reference_id.startsWith("family-")) {
    try {
      const exists = await backendFetch(
        `/v1/references/${encodeURIComponent(body.reference_id)}/sample`,
        { method: "GET", timeoutMs: 10_000 },
      );
      exists.body?.cancel(); // we only needed the status, not the sample bytes
      if (!exists.ok) {
        return Response.json({ error: "Voice not found" }, { status: 404 });
      }
    } catch {
      return Response.json({ error: "Voice not found" }, { status: 404 });
    }
  }

  // GPU-exclusive switching: make sure Fish is the loaded engine (stops Audio8
  // if it's holding the GPU). No-op if Fish is already up or we're on Vercel.
  const eng = await ensureEngine("fish");
  if (!eng.ok) {
    return NextResponse.json(
      { error: `Couldn't start Fish Speech: ${eng.error || "engine switch failed"}` },
      { status: 503 },
    );
  }

  // Back-pressure: reject a 3rd concurrent generation with 429 + Retry-After
  // rather than letting it queue toward a timeout.
  if (inFlightTTS >= MAX_INFLIGHT_TTS) {
    return Response.json(
      {
        error:
          "Server busy — one generation at a time. Retry shortly (max 2 in-flight).",
      },
      { status: 429, headers: { "Retry-After": "5" } },
    );
  }

  inFlightTTS++;
  let upstream: Response;
  try {
    upstream = await backendFetch("/v1/tts", {
      method: "POST",
      body: JSON.stringify(body),
      timeoutMs: 290_000,
    });
  } catch (err) {
    inFlightTTS--;
    const message =
      err instanceof Error && err.name === "AbortError"
        ? "TTS generation timed out"
        : err instanceof Error
          ? err.message
          : "Failed to reach Fish Speech backend";
    return Response.json({ error: message }, { status: 504 });
  }
  // Generation is done once backendFetch resolves (the backend buffers the full
  // clip before responding); free the slot before the cheap byte-streaming.
  inFlightTTS--;

  if (!upstream.ok || !upstream.body) {
    const errorText = await upstream.text().catch(() => "");
    return Response.json(
      { error: errorText || `Backend returned ${upstream.status}` },
      { status: upstream.status || 502 }
    );
  }

  const contentType = upstream.headers.get("Content-Type") || "audio/wav";
  return new Response(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
    },
  });
}
