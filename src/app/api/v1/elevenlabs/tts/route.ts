import { getElevenLabsVoiceId } from "@/lib/elevenlabs-voices";

// ElevenLabs streams fast; 60s is ample. No GPU/backend involved.
export const maxDuration = 60;

/**
 * POST /api/v1/elevenlabs/tts
 *
 * Generates speech with the REAL ElevenLabs voice (cloud), as opposed to the
 * local Fish Speech clone. Used by the "ElevenLabs (cloud)" engine.
 *
 * Body: { text, voice, format? }
 *   - voice: an el-* reference id (e.g. "el-cherry-twinkle") or "ref:el-..."
 *
 * Returns audio/mpeg (MP3) on success.
 *
 * NOTE: ElevenLabs requires a PAID plan to synthesize library voices via the
 * API. On a free key this returns 402 with a clear, user-facing message that
 * the queue surfaces verbatim.
 */

const EL_API = "https://api.elevenlabs.io/v1/text-to-speech";
const MODEL_ID = "eleven_multilingual_v2";
const OUTPUT_FORMAT = "mp3_44100_128";
const MAX_CHARS = 5000;

export async function POST(request: Request) {
  let body: { text?: unknown; voice?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) return Response.json({ error: "'text' is required" }, { status: 400 });
  if (text.length > MAX_CHARS) {
    return Response.json(
      { error: `'text' too long (max ${MAX_CHARS} chars)` },
      { status: 400 },
    );
  }

  const voiceRef = typeof body.voice === "string" ? body.voice : "";
  const voiceId = getElevenLabsVoiceId(voiceRef);
  if (!voiceId) {
    return Response.json(
      {
        error:
          "This voice has no ElevenLabs mapping. The ElevenLabs engine only works with the ElevenLabs (el-*) library voices.",
      },
      { status: 400 },
    );
  }

  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) {
    return Response.json(
      {
        error:
          "ElevenLabs is not configured. Add ELEVENLABS_API_KEY to enable the ElevenLabs engine.",
      },
      { status: 500 },
    );
  }

  let upstream: Response;
  try {
    upstream = await fetch(
      `${EL_API}/${voiceId}?output_format=${OUTPUT_FORMAT}`,
      {
        method: "POST",
        headers: {
          "xi-api-key": apiKey,
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
        },
        body: JSON.stringify({
          text,
          model_id: MODEL_ID,
          voice_settings: { stability: 0.5, similarity_boost: 0.75 },
        }),
      },
    );
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Failed to reach ElevenLabs" },
      { status: 502 },
    );
  }

  if (!upstream.ok || !upstream.body) {
    // Surface ElevenLabs' own message. The most common one on this project is
    // the free-tier block — translate it into a clear, actionable string.
    let detail = "";
    try {
      const j = (await upstream.json()) as {
        detail?: { message?: string; status?: string } | string;
      };
      detail =
        typeof j.detail === "string" ? j.detail : j.detail?.message || "";
    } catch {
      detail = await upstream.text().catch(() => "");
    }

    if (upstream.status === 402 || /paid|upgrade|subscription/i.test(detail)) {
      return Response.json(
        {
          error:
            "ElevenLabs needs a paid plan to generate this voice via the API (free keys are blocked). Upgrade your ElevenLabs subscription, or switch the engine to Fish Speech to use the free local clone.",
        },
        { status: 402 },
      );
    }
    if (upstream.status === 401) {
      return Response.json(
        { error: "ElevenLabs rejected the API key (401). Check ELEVENLABS_API_KEY." },
        { status: 401 },
      );
    }
    return Response.json(
      { error: detail || `ElevenLabs returned ${upstream.status}` },
      { status: upstream.status >= 500 ? 502 : upstream.status },
    );
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": "audio/mpeg",
      "X-Engine": "elevenlabs",
      "X-Voice": voiceRef,
      "Cache-Control": "no-store",
    },
  });
}
