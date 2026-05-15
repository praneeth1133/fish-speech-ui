/**
 * Helper for talking to the local CallMaker controller (controller/server.py).
 *
 * The controller runs on the user's machine, exposes the agent + service
 * management endpoints, and is reachable through the same ngrok static
 * domain as Fish Speech under the /control/* path. The Next.js routes in
 * api/agent/* are thin proxies that add the ngrok-skip header + bearer auth.
 *
 * Env (set in Vercel for production, .env.local for dev):
 *   CALLMAKER_CONTROLLER_URL  e.g. https://phebe-salable-kasha.ngrok-free.dev/control
 *                             (path prefix where the user routes /control/* to localhost:8090)
 *   FISH_SPEECH_API_KEY       optional bearer — controller doesn't require it
 *                             by default but you'd add the same middleware
 *                             to controller/server.py if exposing publicly.
 */

const DEFAULT_URL =
  process.env.CALLMAKER_CONTROLLER_URL ||
  process.env.FISH_SPEECH_API_URL?.replace(/\/$/, "") + "/control";

export function controllerUrl(): string {
  if (!DEFAULT_URL) {
    throw new Error(
      "CALLMAKER_CONTROLLER_URL not configured (and FISH_SPEECH_API_URL not set either)."
    );
  }
  return DEFAULT_URL.replace(/\/$/, "");
}

export interface ControllerFetchInit extends RequestInit {
  timeoutMs?: number;
}

export async function controllerFetch(
  path: string,
  init: ControllerFetchInit = {}
): Promise<Response> {
  const { timeoutMs = 30_000, headers: customHeaders, ...rest } = init;
  const headers = new Headers(customHeaders);
  if (!headers.has("Content-Type") && rest.body) {
    headers.set("Content-Type", "application/json");
  }
  // ngrok free tier injects an interstitial unless this header is present.
  headers.set("ngrok-skip-browser-warning", "true");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(`${controllerUrl()}${path}`, {
      ...rest,
      headers,
      cache: "no-store",
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}
