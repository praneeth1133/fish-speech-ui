// Cartesia REST text-to-speech. It returns the whole WAV in one shot and is
// fast, but give it room in case an answer runs long.
export const maxDuration = 60;

/**
 * POST /api/ask/speak
 *
 * Body: { text: string }
 * Returns audio/wav bytes — the spoken version of `text`, via Cartesia.
 */

const CARTESIA_URL = "https://api.cartesia.ai/tts/bytes";
const CARTESIA_VERSION = "2026-03-01";
// Cartesia "British Lady" (Sonic) — the CallMaker voice agent's default voice.
const DEFAULT_VOICE_ID = "db6b0ed5-d5d3-463d-ae85-518a07d3c2b4";
const MAX_TTS_CHARS = 5_000;

export async function POST(request: Request) {
  let body: { text?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  let text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) {
    return Response.json({ error: "Text is required" }, { status: 400 });
  }
  if (text.length > MAX_TTS_CHARS) text = text.slice(0, MAX_TTS_CHARS);

  const apiKey = process.env.CARTESIA_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: "CARTESIA_API_KEY is not configured" },
      { status: 500 },
    );
  }
  const voiceId = process.env.CARTESIA_VOICE_ID || DEFAULT_VOICE_ID;
  const model = process.env.CARTESIA_MODEL || "sonic-2";

  let upstream: Response;
  try {
    upstream = await fetch(CARTESIA_URL, {
      method: "POST",
      headers: {
        "Cartesia-Version": CARTESIA_VERSION,
        "X-API-Key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model_id: model,
        transcript: text,
        voice: { mode: "id", id: voiceId },
        output_format: {
          container: "wav",
          encoding: "pcm_s16le",
          sample_rate: 44100,
        },
        language: "en",
      }),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to reach Cartesia";
    return Response.json({ error: msg }, { status: 502 });
  }

  if (!upstream.ok || !upstream.body) {
    const detail = await upstream.text().catch(() => "");
    return Response.json(
      { error: detail || `Cartesia returned ${upstream.status}` },
      { status: upstream.status === 401 ? 401 : 502 },
    );
  }

  return new Response(upstream.body, {
    status: 200,
    headers: { "Content-Type": "audio/wav", "Cache-Control": "no-store" },
  });
}
