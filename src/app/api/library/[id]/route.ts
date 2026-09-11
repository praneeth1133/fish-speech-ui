import { NextRequest, NextResponse } from "next/server";
import { promises as fs } from "node:fs";
import { verifySession, SESSION_COOKIE } from "@/lib/session";
import { findAudio, deleteAudio } from "@/lib/library-store";

export const runtime = "nodejs";

function contentType(format: string): string {
  switch ((format || "wav").toLowerCase()) {
    case "mp3":
      return "audio/mpeg";
    case "opus":
      return "audio/ogg";
    case "flac":
      return "audio/flac";
    case "pcm":
      return "audio/L16";
    default:
      return "audio/wav";
  }
}

function authed(req: NextRequest): boolean {
  return verifySession(req.cookies.get(SESSION_COOKIE)?.value);
}

/** GET /api/library/[id] — stream the saved audio for playback/download. */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!authed(req)) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }
  const { id } = await params;
  const found = await findAudio(id);
  if (!found) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  try {
    const buf = await fs.readFile(found.abs);
    // Copy into a fresh ArrayBuffer so the body is a clean BodyInit.
    const body = new Uint8Array(buf);
    return new NextResponse(body, {
      status: 200,
      headers: {
        "Content-Type": contentType(found.record.format),
        "Content-Length": String(buf.length),
        "Cache-Control": "no-store",
        "Content-Disposition": `inline; filename="${found.record.file.split("/").pop()}"`,
      },
    });
  } catch {
    return NextResponse.json({ error: "File missing on disk." }, { status: 404 });
  }
}

/** DELETE /api/library/[id] — permanently remove the audio + its metadata. */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!authed(req)) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }
  if (process.env.VERCEL) {
    return NextResponse.json(
      { error: "Manage saved files from the local / Wi-Fi / Tailscale link." },
      { status: 400 },
    );
  }
  const { id } = await params;
  const removed = await deleteAudio(id);
  if (!removed) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
