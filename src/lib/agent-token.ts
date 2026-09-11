import crypto from "node:crypto";

/**
 * Short-lived signed token that authorizes ONE connection to the voice agent's
 * WebRTC signaling (/api/offer on the Pipecat service). Minted only for
 * authenticated Studio users (session) or agent-scoped API keys — the token
 * route sits behind the proxy's "agent" scope. The agent verifies it with the
 * shared AGENT_TOKEN_SECRET before accepting the SDP offer, so nobody can open
 * an agent session by hitting the agent tunnel directly.
 *
 * Same HMAC-SHA256 base64url scheme as the session cookie, so the Python agent
 * can verify it with a few stdlib lines.
 */

const SECRET = process.env.AGENT_TOKEN_SECRET || "";
export const AGENT_TOKEN_TTL_SECONDS = 300; // 5 min — enough to establish the call

function sign(payload: string): string {
  return crypto.createHmac("sha256", SECRET).update(payload).digest("base64url");
}

/** Returns a signed token, or null if AGENT_TOKEN_SECRET isn't configured. */
export function createAgentToken(): string | null {
  if (!SECRET) return null;
  const payload = Buffer.from(
    JSON.stringify({ exp: Math.floor(Date.now() / 1000) + AGENT_TOKEN_TTL_SECONDS }),
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}
