import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * GET /api/discovery — machine-readable catalog of the public API.
 *
 * Self-service docs for integrators: every callable endpoint, its method,
 * required scope, and key request fields. Reachable with a valid API key (any
 * scope) OR a browser session — the proxy gates it like any /api route, but it
 * intentionally leaks no secrets, just the shape of the API.
 */
export async function GET(req: NextRequest) {
  const proto = (req.headers.get("x-forwarded-proto") || "").split(",")[0].trim() || "http";
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "";
  const baseUrl = host ? `${proto}://${host}` : "";

  const spec = {
    name: "Fish Speech Studio API",
    version: "1.0",
    baseUrl,
    auth: {
      scheme: "api-key",
      headers: ["x-api-key: <key>", "Authorization: Bearer <key>"],
      note:
        "Every /api route (except /api/auth/*) needs a key or a browser session. Per-app keys are scoped; the master key (FISH_API_KEY) has every scope. Errors are JSON: 401 unauthenticated, 403 out-of-scope, 429 busy.",
      scopes: ["tts", "omnivoice", "dramabox", "audio8", "voices", "agent", "ask"],
    },
    concurrency: {
      note: "Generation is serialized on one GPU/CPU. /api/tts caps in-flight at 2 (3rd → 429). Recommend 1 concurrent request per engine.",
    },
    engines: [
      {
        id: "fish-speech",
        label: "Fish Speech S2 Pro",
        voices: { method: "GET", path: "/api/voices", scope: "voices" },
        tts: {
          method: "POST",
          path: "/api/tts",
          scope: "tts",
          returns: "audio/wav (or mp3/opus/pcm)",
          fields: {
            text: "string (expression tags kept verbatim)",
            voiceId: "string — from /api/voices reference_id (or id); 'ref:' stripped",
            format: "wav | mp3 | opus | pcm",
            temperature: "0.1–1.0 (def 0.8)",
            top_p: "0.1–1.0 (def 0.8)",
            repetition_penalty: "0.9–2.0 (def 1.1)",
            max_new_tokens: "int (def 1024)",
            chunk_length: "100–1000 (def 200)",
          },
          ignored: ["speed", "normalize (no-op in this build)"],
        },
        references: {
          note:
            "Register/remove reference voices (voice cloning). Ids that start with 'family-' are PRIVATE: hidden from GET /api/voices and /api/voice-preview (404), but usable in /api/tts. Registered voices persist on disk and survive restarts.",
          add: {
            method: "POST",
            path: "/api/voices/add",
            scope: "voices",
            body: "multipart/form-data",
            fields: {
              id: "string [A-Za-z0-9_-] — the reference id (e.g. 'family-alice-01')",
              audio: "file — mp3/wav/flac/ogg/m4a/wma/aac/aiff (≤32MB direct URL; ~4.5MB via Vercel)",
              text: "string — REQUIRED transcript of what was recorded (improves cloning quality)",
            },
            returns: '{ "id": "<id>" }',
            note: "Usable immediately as reference_id/voiceId in /api/tts. Idempotent — re-adding the same id replaces it.",
          },
          delete: {
            method: "DELETE",
            path: "/api/voices/{id}",
            scope: "voices",
            returns: '{ "id": "<id>", "deleted": true }',
            note: "Removes the audio + transcript + cached embedding. Afterwards /api/tts with a family id returns 404.",
          },
        },
      },
      {
        id: "omnivoice",
        label: "OmniVoice",
        voices: { method: "GET", path: "/api/omnivoice/voices", scope: "omnivoice" },
        tts: {
          method: "POST",
          path: "/api/omnivoice/tts",
          scope: "omnivoice",
          returns: "audio/wav",
          fields: {
            text: "string",
            voiceId: "preset id from /api/omnivoice/voices (expands to design attrs)",
            mode: "design | clone",
            "design attrs": "gender, age, pitch, style, accent, dialect",
            ref_audio_b64: "base64 wav (clone mode)",
            ref_text: "string (clone mode)",
          },
          note: "Runs on a public HF Space — slower / best-effort.",
        },
      },
      {
        id: "dramabox",
        label: "DramaBox",
        voices: { method: "GET", path: "/api/dramabox/voices", scope: "dramabox" },
        tts: {
          method: "POST",
          path: "/api/dramabox/tts",
          scope: "dramabox",
          returns: "audio/wav",
          fields: {
            prompt: 'string — direction OUTSIDE quotes, dialogue INSIDE "quotes"',
            cfg: "1–10 (def 2.5)",
            stg: "0–5 (def 1.5)",
            breathing: "0.8–2.0 (def 1.1)",
            seed: "int",
            ref_audio_b64: "base64 wav (optional clone)",
          },
        },
      },
      {
        id: "audio8",
        label: "Audio8 TTS (Preview)",
        voices: { method: "GET", path: "/api/audio8/voices", scope: "audio8" },
        tts: {
          method: "POST",
          path: "/api/audio8/tts",
          scope: "audio8",
          returns: "audio/wav",
          fields: {
            text: "string (English / Chinese)",
            ref_audio_b64: "base64 wav (optional zero-shot clone)",
            ref_text: "string (transcript of the reference)",
            temperature: "def 0.7",
            top_p: "def 0.9",
            top_k: "def 50",
            max_new_tokens: "int (def 1024)",
          },
          note: "On-device (local/Wi-Fi/Tailscale). CC BY-NC 4.0 — non-commercial.",
        },
      },
    ],
    utility: [
      { method: "GET", path: "/api/health", scope: "(open)", returns: '{"status":"connected"}' },
      { method: "GET", path: "/api/voice-preview/{refId}", scope: "voices", returns: "audio/wav sample" },
      { method: "GET", path: "/api/agent/token", scope: "agent", returns: "short-lived token for the voice agent /api/offer" },
      { method: "GET", path: "/api/discovery", scope: "(any)", returns: "this document" },
    ],
    examples: {
      curl: `curl -X POST ${baseUrl || "https://<host>"}/api/tts -H "x-api-key: <key>" -H "Content-Type: application/json" -d '{"text":"[whisper] hello","voiceId":"antonia","format":"wav"}' --output out.wav`,
    },
  };

  return NextResponse.json(spec, { headers: { "Cache-Control": "no-store" } });
}
