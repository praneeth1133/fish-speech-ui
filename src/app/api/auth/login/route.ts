import { NextRequest, NextResponse } from "next/server";
import { verifyPasswordHash } from "@/lib/password";
import { createSession, isHttpsRequest, SESSION_COOKIE, SESSION_TTL_SECONDS } from "@/lib/session";
import { gate, effectiveHash, type GateState } from "@/lib/auth-gate";

export const runtime = "nodejs";

const USERNAME = process.env.AUTH_USERNAME || "praneetharnepalli";

export async function POST(req: NextRequest) {
  let username = "";
  let password = "";
  try {
    const body = await req.json();
    username = String(body.username || "");
    password = String(body.password || "");
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  let state: GateState;
  try {
    state = await gate("state");
  } catch {
    return NextResponse.json(
      {
        error:
          "Can't reach the sign-in service. Make sure your PC and the Fish Speech backend are running, then try again.",
      },
      { status: 503 },
    );
  }

  if (state.locked) {
    return NextResponse.json(
      { error: "This account is locked after too many failed attempts.", locked: true },
      { status: 423 },
    );
  }

  const ok = username.trim() === USERNAME && verifyPasswordHash(password, effectiveHash(state));

  if (ok) {
    try {
      await gate("reset");
    } catch {
      /* non-fatal: the login still succeeds */
    }
    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, createSession(USERNAME), {
      httpOnly: true,
      // Only mark Secure on real HTTPS. Browsers keep Secure cookies on
      // `localhost` even over http, but DROP them on a bare LAN IP
      // (http://192.168.x.x) — which made login silently loop when opened
      // from a phone on the same Wi-Fi. Vercel sets x-forwarded-proto=https,
      // so production stays Secure.
      secure: isHttpsRequest(req),
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_TTL_SECONDS,
    });
    return res;
  }

  let after: GateState;
  try {
    after = await gate("fail");
  } catch {
    return NextResponse.json({ error: "Incorrect username or password." }, { status: 401 });
  }
  if (after.locked) {
    return NextResponse.json(
      { error: "Account locked after 10 failed attempts.", locked: true },
      { status: 423 },
    );
  }
  return NextResponse.json(
    {
      error: `Incorrect username or password. ${after.remaining} attempt${
        after.remaining === 1 ? "" : "s"
      } left before lockout.`,
      remaining: after.remaining,
    },
    { status: 401 },
  );
}
