import { NextResponse } from "next/server";
import { beginSwitch } from "@/lib/engine-manager";

export const runtime = "nodejs";

/**
 * POST /api/audio8/warmup — kick off the Fish→Audio8 GPU switch WITHOUT blocking.
 * Returns immediately; the switch runs in the background on the local Node server
 * (serialized by the engine-manager lock). The caller then polls /api/audio8/status
 * until `audio8Up` before generating. No-op on Vercel (can't manage the remote GPU
 * there — `onVercel` tells the client to use the local/Wi-Fi/Tailscale app).
 */
export async function POST() {
  const r = beginSwitch("audio8");
  return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
}
