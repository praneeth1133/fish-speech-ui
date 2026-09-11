import "server-only";

/**
 * The persistent attempt/lock + password-hash store lives on the local Fish
 * backend (POST /auth/gate, protected by AUTH_GATE_SECRET). This centralizes
 * every call to it.
 */

export interface GateState {
  attempts: number;
  locked: boolean;
  remaining: number;
  max: number;
  hash: string;
}

export async function gate(
  action: "state" | "fail" | "reset" | "set_password",
  hash?: string,
): Promise<GateState> {
  const base = (process.env.FISH_SPEECH_API_URL || "").replace(/\/$/, "");
  const res = await fetch(`${base}/auth/gate`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Auth-Gate-Secret": process.env.AUTH_GATE_SECRET || "",
      "ngrok-skip-browser-warning": "true",
    },
    body: JSON.stringify(hash ? { action, hash } : { action }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`gate ${action} failed: ${res.status}`);
  return (await res.json()) as GateState;
}

/** Effective password hash: the backend store wins; the env var is the bootstrap. */
export function effectiveHash(state: GateState): string {
  return state.hash || process.env.AUTH_PASSWORD_HASH || "";
}
