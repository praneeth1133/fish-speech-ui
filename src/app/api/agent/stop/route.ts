import { controllerFetch } from "../_lib/controller";

export const maxDuration = 60;

/**
 * POST /api/agent/stop
 *
 * Kills the voice agent and (by default) relaunches Fish Speech so the
 * main TTS app is back online when the user navigates away.
 *
 * Body (optional): { restart_fish: boolean }
 */
export async function POST(request: Request) {
  let restartFish = true;
  try {
    const body = await request.json();
    if (typeof body.restart_fish === "boolean") restartFish = body.restart_fish;
  } catch {
    /* no body — that's fine */
  }

  try {
    const resp = await controllerFetch(
      `/agent/stop?restart_fish=${restartFish ? "true" : "false"}`,
      { method: "POST" }
    );
    const body = await resp.text();
    return new Response(body, {
      status: resp.status,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    return Response.json(
      {
        error: err instanceof Error ? err.message : "Could not reach controller",
      },
      { status: 502 }
    );
  }
}
