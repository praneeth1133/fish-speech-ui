/**
 * Client helper for talking to the gated Pipecat agent.
 *
 * The agent now requires a short-lived token on /api/offer AND /api/knowledge.
 * This mints one (via the session/agent-scoped-key-gated /api/agent/token
 * route), caches it until just before it expires, and appends it as `?t=` to
 * agent URLs.
 */

let cached: { token: string; expMs: number } | null = null;

export async function agentToken(): Promise<string | null> {
  // Reuse until 30s before expiry.
  if (cached && cached.expMs - 30_000 > Date.now()) return cached.token;
  try {
    const r = await fetch("/api/agent/token", { cache: "no-store" });
    const d = await r.json().catch(() => ({}));
    if (r.ok && d.token) {
      cached = { token: d.token, expMs: Date.now() + (d.ttl || 300) * 1000 };
      return d.token;
    }
  } catch {
    /* fall through */
  }
  cached = null;
  return null;
}

/** `${base}${path}` with `?t=<token>` appended when a token is available. */
export async function agentUrl(base: string, path: string): Promise<string> {
  const t = await agentToken();
  if (!t) return `${base}${path}`;
  const sep = path.includes("?") ? "&" : "?";
  return `${base}${path}${sep}t=${encodeURIComponent(t)}`;
}
