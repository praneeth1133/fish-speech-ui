import { NextRequest, NextResponse } from "next/server";
import { verifySession, SESSION_COOKIE } from "@/lib/session";
import { setActive, updateScopes, deleteKey, ALL_SCOPES, type Scope } from "@/lib/api-key-store";

export const runtime = "nodejs";

function guard(req: NextRequest): NextResponse | null {
  if (!verifySession(req.cookies.get(SESSION_COOKIE)?.value)) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }
  if (process.env.VERCEL) {
    return NextResponse.json(
      { error: "Manage keys from the local / Wi-Fi / Tailscale portal." },
      { status: 400 },
    );
  }
  return null;
}

/** PATCH /api/keys/[id] — { active?: boolean, scopes?: string[] }. */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const blocked = guard(req);
  if (blocked) return blocked;
  const { id } = await params;

  let body: { active?: unknown; scopes?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  let updated = null;
  if (typeof body.active === "boolean") updated = setActive(id, body.active);
  if (Array.isArray(body.scopes)) {
    const scopes = body.scopes
      .map(String)
      .filter((s): s is Scope => (ALL_SCOPES as readonly string[]).includes(s));
    updated = updateScopes(id, scopes);
  }
  if (!updated) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return NextResponse.json({ key: updated });
}

/** DELETE /api/keys/[id]. */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const blocked = guard(req);
  if (blocked) return blocked;
  const { id } = await params;
  return deleteKey(id)
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: "Not found." }, { status: 404 });
}
