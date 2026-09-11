import { NextRequest, NextResponse } from "next/server";
import { verifySession, SESSION_COOKIE } from "@/lib/session";
import { rotateKey } from "@/lib/api-key-store";

export const runtime = "nodejs";

/** POST /api/keys/[id]/rotate — issue a fresh key value (old one stops working). */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!verifySession(req.cookies.get(SESSION_COOKIE)?.value)) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }
  if (process.env.VERCEL) {
    return NextResponse.json(
      { error: "Rotate keys from the local / Wi-Fi / Tailscale portal." },
      { status: 400 },
    );
  }
  const { id } = await params;
  const updated = rotateKey(id);
  if (!updated) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return NextResponse.json({ key: updated });
}
