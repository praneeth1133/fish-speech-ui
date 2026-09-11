import { NextRequest, NextResponse } from "next/server";
import { verifySession, SESSION_COOKIE } from "@/lib/session";

export const runtime = "nodejs";

/**
 * GET /api/api-key — reveal the configured machine-to-machine key (FISH_API_KEY)
 * to the signed-in dashboard user, so the API Keys page can show it and build
 * copy-paste examples that actually authenticate.
 *
 * SESSION-ONLY on purpose: a request authenticated *with the API key* must NOT
 * be able to read the key back (that would let a leaked key enumerate itself).
 * verifySession checks the browser cookie; an x-api-key/Bearer request has no
 * cookie, so it gets 401 here even though the proxy let it reach the route.
 */
export async function GET(req: NextRequest) {
  if (!verifySession(req.cookies.get(SESSION_COOKIE)?.value)) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }
  const key = process.env.FISH_API_KEY || "";
  return NextResponse.json({ configured: Boolean(key), key: key || null });
}
