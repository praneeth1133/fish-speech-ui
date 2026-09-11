import { NextResponse } from "next/server";
import { createAgentToken, AGENT_TOKEN_TTL_SECONDS } from "@/lib/agent-token";

export const runtime = "nodejs";

/**
 * GET /api/agent/token — mint a short-lived token to open a voice-agent session.
 *
 * Auth is handled by the Proxy: this path is under /api/agent, so it needs a
 * browser session OR an API key scoped for "agent". The token is then presented
 * to the agent's /api/offer, which verifies it before accepting the WebRTC
 * connection.
 */
export async function GET() {
  const token = createAgentToken();
  if (!token) {
    return NextResponse.json(
      { error: "Agent auth is not configured (AGENT_TOKEN_SECRET missing)." },
      { status: 503 },
    );
  }
  return NextResponse.json({ token, ttl: AGENT_TOKEN_TTL_SECONDS });
}
