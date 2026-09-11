import { NextRequest, NextResponse } from "next/server";
import { verifySession, SESSION_COOKIE } from "@/lib/session";
import { listKeys, createKey, ALL_SCOPES, type Scope } from "@/lib/api-key-store";

export const runtime = "nodejs";

function authed(req: NextRequest): boolean {
  return verifySession(req.cookies.get(SESSION_COOKIE)?.value);
}

/** GET /api/keys — list all application keys (with usage). Session only. */
export async function GET(req: NextRequest) {
  if (!authed(req)) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }
  if (process.env.VERCEL) {
    // Keys live on the PC's disk; manage them from the local/Tailscale portal.
    return NextResponse.json({ keys: [], remote: true, scopes: ALL_SCOPES });
  }
  return NextResponse.json({ keys: listKeys(), scopes: ALL_SCOPES });
}

/** POST /api/keys — create a key. Body: { name, scopes: string[] }. */
export async function POST(req: NextRequest) {
  if (!authed(req)) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }
  if (process.env.VERCEL) {
    return NextResponse.json(
      { error: "Create keys from the local / Wi-Fi / Tailscale portal (they live on your PC)." },
      { status: 400 },
    );
  }
  let body: { name?: unknown; scopes?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const name = String(body.name || "").trim();
  if (!name) return NextResponse.json({ error: "Name is required." }, { status: 400 });

  const scopes = (Array.isArray(body.scopes) ? body.scopes : [])
    .map(String)
    .filter((s): s is Scope => (ALL_SCOPES as readonly string[]).includes(s));
  if (scopes.length === 0) {
    return NextResponse.json({ error: "Pick at least one scope." }, { status: 400 });
  }

  const record = createKey(name, scopes);
  return NextResponse.json({ key: record });
}
