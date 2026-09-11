import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import crypto from "node:crypto";
import { verifySession, SESSION_COOKIE } from "@/lib/session";
import { getByRawKey, recordUsage, featureForPath } from "@/lib/api-key-store";

/**
 * Auth gate (Next 16 Proxy, Node runtime).
 *
 * Two ways in:
 *   1. Browser session — a valid signed `fs_session` cookie. Unauthenticated
 *      page requests redirect to /login; unauthenticated API requests get 401.
 *   2. Machine-to-machine API key — `x-api-key: <key>` or
 *      `Authorization: Bearer <key>` matching FISH_API_KEY. A valid key on an
 *      /api/ route skips the login redirect entirely and lets the route return
 *      JSON/audio directly (no session cookie needed). An invalid key returns
 *      401 JSON (never an HTML login page), so failures are readable in logs.
 *
 * Requests with NO key keep the exact browser behaviour below, unchanged.
 */

const API_KEY = process.env.FISH_API_KEY || "";

function extractApiKey(req: NextRequest): string | null {
  const direct = req.headers.get("x-api-key");
  if (direct) return direct.trim();
  const auth = req.headers.get("authorization");
  if (auth && /^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, "").trim();
  return null;
}

function apiKeyValid(provided: string): boolean {
  if (!API_KEY || !provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(API_KEY);
  // timingSafeEqual requires equal-length buffers — length-check first.
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // ── Machine-to-machine: a key presented on an /api/ route (other than the
  //    open /api/auth/* endpoints) is authoritative on its own. ──
  if (pathname.startsWith("/api/") && !pathname.startsWith("/api/auth/")) {
    const provided = extractApiKey(req);
    if (provided !== null) {
      // 1. Master key (env FISH_API_KEY) — full access, no scoping.
      if (apiKeyValid(provided)) return NextResponse.next();

      // 2. A per-application key from the store — scoped + usage-tracked.
      const feature = featureForPath(pathname);
      if (feature === null) {
        // Management route (library/api-key/backend/…): not reachable by key.
        return NextResponse.json({ error: "Invalid API key" }, { status: 401 });
      }
      const key = getByRawKey(provided);
      if (!key || !key.active) {
        return NextResponse.json({ error: "Invalid or revoked API key" }, { status: 401 });
      }
      if (feature !== "health" && !key.scopes.includes(feature)) {
        return NextResponse.json(
          {
            error: `This key is not scoped for "${feature}". Allowed: ${
              key.scopes.join(", ") || "(none)"
            }.`,
          },
          { status: 403 },
        );
      }
      // Track usage (never blocks), then allow.
      if (feature !== "health") recordUsage(key.id, feature);
      return NextResponse.next();
    }
    // No key header → fall through to the browser-session logic below.
  }

  const authed = verifySession(req.cookies.get(SESSION_COOKIE)?.value);

  if (pathname === "/login") {
    return authed
      ? NextResponse.redirect(new URL("/", req.url))
      : NextResponse.next();
  }

  // Auth endpoints must stay open so you can actually sign in / out.
  if (pathname.startsWith("/api/auth/")) return NextResponse.next();

  if (authed) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const url = new URL("/login", req.url);
  return NextResponse.redirect(url);
}

export const config = {
  // Run on everything except Next internals and static asset files.
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|.*\\.(?:png|jpg|jpeg|gif|svg|ico|webp|woff2?)$).*)",
  ],
};
