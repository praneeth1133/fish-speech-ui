import { NextRequest, NextResponse } from "next/server";
import { verifySession, SESSION_COOKIE } from "@/lib/session";
import { saveAudio } from "@/lib/library-store";

export const runtime = "nodejs";
// Saved audio can be a few MB — allow a generous body.
export const maxDuration = 60;

/**
 * POST /api/library/save — persist a generated clip to the server's disk.
 * Multipart form: `audio` (Blob), `text`, `voice`, `format`.
 */
export async function POST(req: NextRequest) {
  if (!verifySession(req.cookies.get(SESSION_COOKIE)?.value)) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }
  if (process.env.VERCEL) {
    return NextResponse.json(
      {
        error:
          "Saving to the server works from the local / Wi-Fi / Tailscale link (it writes to your PC). Open the app there to save.",
        remote: true,
      },
      { status: 400 },
    );
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Expected multipart form data." }, { status: 400 });
  }

  const audio = form.get("audio");
  if (!(audio instanceof Blob) || audio.size === 0) {
    return NextResponse.json({ error: "No audio provided." }, { status: 400 });
  }
  if (audio.size > 100 * 1024 * 1024) {
    return NextResponse.json({ error: "Audio too large (max 100 MB)." }, { status: 413 });
  }

  const text = String(form.get("text") || "");
  const voice = String(form.get("voice") || "Default");
  const format = String(form.get("format") || "wav");

  try {
    const buffer = Buffer.from(await audio.arrayBuffer());
    const record = await saveAudio({ buffer, text, voice, format });
    return NextResponse.json({ ok: true, item: record });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to save audio." },
      { status: 500 },
    );
  }
}
