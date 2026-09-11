import { NextResponse } from "next/server";
import { engineStatus } from "@/lib/engine-manager";

export const runtime = "nodejs";

/**
 * GET /api/audio8/status — fast snapshot of which GPU engine is loaded and
 * whether a switch is in flight. Used by the Audio8 page to pre-warm the engine
 * and show switch progress before generating (so the slow ~60s Fish→Audio8 swap
 * never happens inside a generation request, where it can hit gateway timeouts).
 */
export async function GET() {
  const status = await engineStatus();
  return NextResponse.json(status, { headers: { "Cache-Control": "no-store" } });
}
