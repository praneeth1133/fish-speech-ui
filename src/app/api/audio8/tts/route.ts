import { NextRequest, NextResponse } from "next/server";
import { ensureEngine } from "@/lib/engine-manager";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * POST /api/audio8/tts — proxy to the local Audio8 service (CPU/GPU, port 8083).
 *
 * Audio8 (Audio8-TTS-Preview-0.1b) runs in its own isolated Python service on
 * the same PC as the Studio, so this route only works where the Studio shares a
 * machine with it (local / Wi-Fi / Tailscale). Set AUDIO8_URL to a tunnel to
 * reach it from elsewhere.
 */
const AUDIO8_URL = (process.env.AUDIO8_URL || "http://localhost:8083").replace(/\/$/, "");

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const text = (body as { text?: unknown }).text;
  if (typeof text !== "string" || !text.trim()) {
    return NextResponse.json({ error: "Text is required" }, { status: 400 });
  }

  // Audio8 does NOT understand Fish-style expression/pause tags like
  // [whisper], [warm, gentle], [soft pause]. Unlike Fish (which interprets
  // them), Audio8 would read them ALOUD as words. Strip every [...] segment and
  // tidy the whitespace so the model only speaks the actual narration.
  const cleanText = text
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
  if (!cleanText) {
    return NextResponse.json(
      { error: "Nothing to speak — the text was only expression tags (Audio8 doesn't support tags)." },
      { status: 400 },
    );
  }
  const forwardBody = { ...(body as Record<string, unknown>), text: cleanText };

  // GPU-exclusive switching: make sure Audio8 is the loaded engine (stops Fish
  // if it's holding the GPU). No-op if Audio8 is already up or we're on Vercel.
  const eng = await ensureEngine("audio8");
  if (!eng.ok) {
    return NextResponse.json(
      { error: `Couldn't start Audio8: ${eng.error || "engine switch failed"}` },
      { status: 503 },
    );
  }

  let upstream: Response;
  try {
    upstream = await fetch(`${AUDIO8_URL}/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(forwardBody),
      signal: AbortSignal.timeout(290_000),
    });
  } catch (err) {
    const msg =
      err instanceof Error && err.name === "TimeoutError"
        ? "Audio8 generation timed out"
        : "Couldn't reach the Audio8 service. Open the app on the PC running it (local / Wi-Fi / Tailscale), or check the service is up.";
    return NextResponse.json({ error: msg }, { status: 504 });
  }

  if (!upstream.ok || !upstream.body) {
    const errText = await upstream.text().catch(() => "");
    return NextResponse.json(
      { error: errText || `Audio8 service returned ${upstream.status}` },
      { status: upstream.status || 502 },
    );
  }

  return new NextResponse(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": upstream.headers.get("Content-Type") || "audio/wav",
      "Cache-Control": "no-store",
    },
  });
}
