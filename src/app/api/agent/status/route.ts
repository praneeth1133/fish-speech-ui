import { controllerFetch } from "../_lib/controller";

export const maxDuration = 15;

/**
 * GET /api/agent/status
 *
 * Returns the controller's service snapshot:
 *   { fish_running: bool, agent_running: bool, gpu: {...} }
 *
 * The /agent page polls this every couple of seconds so the user can see
 * VRAM usage drop when Fish Speech is paused and rise again when the
 * voice agent claims the GPU.
 */
export async function GET() {
  try {
    const resp = await controllerFetch("/services", {
      method: "GET",
      timeoutMs: 5_000,
    });
    const body = await resp.text();
    return new Response(body, {
      status: resp.status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return Response.json(
      {
        error: err instanceof Error ? err.message : "Controller unreachable",
        agent_running: false,
        fish_running: null,
      },
      { status: 502 }
    );
  }
}
