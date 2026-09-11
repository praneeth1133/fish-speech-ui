import { NextRequest, NextResponse } from "next/server";
import { isHttpsRequest, SESSION_COOKIE } from "@/lib/session";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true,
    // Match the flag used when the cookie was set so the browser reliably
    // clears it over plain-http LAN access too (see isHttpsRequest).
    secure: isHttpsRequest(req),
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return res;
}
