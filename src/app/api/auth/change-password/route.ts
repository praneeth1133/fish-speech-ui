import { NextRequest, NextResponse } from "next/server";
import { verifyPasswordHash, hashPassword } from "@/lib/password";
import { verifySession, SESSION_COOKIE } from "@/lib/session";
import { gate, effectiveHash } from "@/lib/auth-gate";

export const runtime = "nodejs";

const MIN_LEN = 8;

export async function POST(req: NextRequest) {
  // Must be signed in.
  if (!verifySession(req.cookies.get(SESSION_COOKIE)?.value)) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }

  let currentPassword = "";
  let newPassword = "";
  try {
    const b = await req.json();
    currentPassword = String(b.currentPassword || "");
    newPassword = String(b.newPassword || "");
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  if (newPassword.length < MIN_LEN) {
    return NextResponse.json(
      { error: `New password must be at least ${MIN_LEN} characters.` },
      { status: 400 },
    );
  }

  let state;
  try {
    state = await gate("state");
  } catch {
    return NextResponse.json(
      { error: "Can't reach the backend. Make sure it's running, then try again." },
      { status: 503 },
    );
  }

  // Re-verify the current password even though there's a valid session.
  if (!verifyPasswordHash(currentPassword, effectiveHash(state))) {
    return NextResponse.json({ error: "Your current password is incorrect." }, { status: 401 });
  }

  try {
    await gate("set_password", hashPassword(newPassword));
  } catch {
    return NextResponse.json(
      { error: "Couldn't save the new password. Try again." },
      { status: 503 },
    );
  }

  return NextResponse.json({ ok: true });
}
