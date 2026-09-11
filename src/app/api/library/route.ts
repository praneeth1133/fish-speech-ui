import { NextRequest, NextResponse } from "next/server";
import { verifySession, SESSION_COOKIE } from "@/lib/session";
import { listAudio } from "@/lib/library-store";

export const runtime = "nodejs";

/** GET /api/library — list every server-saved clip, newest first. */
export async function GET(req: NextRequest) {
  if (!verifySession(req.cookies.get(SESSION_COOKIE)?.value)) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }
  if (process.env.VERCEL) {
    // Hosted has no shared disk with the user's saves — report empty + a hint.
    return NextResponse.json({ items: [], remote: true });
  }
  try {
    const items = await listAudio();
    return NextResponse.json({ items });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to list library." },
      { status: 500 },
    );
  }
}
