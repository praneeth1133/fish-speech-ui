import { controllerFetch } from "../_lib/controller";

export const maxDuration = 60;

/**
 * POST /api/agent/start
 *
 * Tells the local CallMaker controller to:
 *   1. Kill any Fish Speech / Ollama processes holding GPU memory
 *   2. Wait briefly for VRAM to clear
 *   3. Spawn the voice agent (Pipecat + Whisper + Claude + Cartesia)
 *
 * Returns the controller's snapshot so the UI can update its status badge.
 */
export async function POST() {
  try {
    const resp = await controllerFetch("/agent/start", { method: "POST" });
    const body = await resp.text();
    return new Response(body, {
      status: resp.status,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    return Response.json(
      {
        error: err instanceof Error ? err.message : "Could not reach controller",
        hint:
          "Make sure the CallMaker controller is running locally (python -m controller.server) " +
          "and that CALLMAKER_CONTROLLER_URL is set in your Vercel env.",
      },
      { status: 502 }
    );
  }
}
