import crypto from "node:crypto";

/**
 * Stateless session token: `payload.signature`, HMAC-SHA256 signed with
 * AUTH_SESSION_SECRET. Small enough for a cookie, verifiable in the Proxy
 * (Next 16 Proxy runs on the Node.js runtime) without any datastore.
 */

const SECRET = process.env.AUTH_SESSION_SECRET || "";
export const SESSION_COOKIE = "fs_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

/**
 * Whether to set the `Secure` flag on the session cookie for THIS request.
 *
 * A Secure cookie is only stored by the browser over HTTPS — with one
 * exception: `localhost` is treated as a secure context even on http. A bare
 * LAN IP (e.g. http://192.168.1.173:3000, used to reach the app from a phone
 * on the same Wi-Fi) is NOT exempt, so a hard-coded `secure: true` made login
 * appear to succeed (200) while the cookie was silently discarded, bouncing
 * the user back to /login.
 *
 * Vercel terminates TLS and forwards `x-forwarded-proto: https`, so production
 * stays Secure; plain-http LAN access does not.
 */
export function isHttpsRequest(req: {
  headers: { get(name: string): string | null };
  nextUrl?: { protocol: string };
  url?: string;
}): boolean {
  const proto = req.headers.get("x-forwarded-proto");
  if (proto) return proto.split(",")[0].trim() === "https";
  const urlProto = req.nextUrl?.protocol ?? (req.url ? new URL(req.url).protocol : "");
  return urlProto === "https:";
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", SECRET).update(payload).digest("base64url");
}

export function createSession(sub: string): string {
  const payload = Buffer.from(
    JSON.stringify({ sub, exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS }),
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function verifySession(token: string | undefined | null): boolean {
  if (!token || !SECRET) return false;
  const dot = token.indexOf(".");
  if (dot < 1) return false;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = sign(payload);
  // Constant-time compare (equal-length buffers required).
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const { exp } = JSON.parse(Buffer.from(payload, "base64url").toString());
    return typeof exp === "number" && exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}
