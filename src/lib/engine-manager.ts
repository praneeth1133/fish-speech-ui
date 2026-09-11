// (server-only in practice — uses node:child_process; imported by nodejs routes)
import { spawn } from "node:child_process";

/**
 * GPU-exclusive engine switching.
 *
 * Fish (4B, ~15GB) and Audio8 (~0.6GB) can't coexist on a 16GB GPU, so we run
 * ONE at a time. Before generating, a route calls ensureEngine(target): if the
 * target is already up we return instantly; otherwise we stop the other engine
 * (frees its VRAM), start the target, and wait for it to be healthy. Switches
 * are serialized by a single in-flight promise so concurrent requests don't
 * thrash.
 *
 * Only works where this server shares the machine with the engines (local /
 * Wi-Fi / Tailscale). On Vercel it's a no-op (can't manage remote processes);
 * the route then just proxies to whichever engine happens to be loaded.
 */

type Engine = "fish" | "audio8";

const HEALTH: Record<Engine, string> = {
  fish: "http://127.0.0.1:8080/v1/health",
  audio8: "http://127.0.0.1:8083/health",
};
const LOAD_TIMEOUT_MS: Record<Engine, number> = { fish: 120_000, audio8: 90_000 };
const VRAM_RELEASE_MS = 10_000; // wait for the stopped engine's VRAM to free

const FISH_VBS =
  "C:\\Users\\prane\\Documents\\claude\\AudioGen\\BEST_AUDIO\\start-backend-silent.vbs";
const AUDIO8_BAT =
  "C:\\Users\\prane\\Documents\\claude\\AudioGen\\BEST_AUDIO\\audio8\\run-audio8.bat";

let switching: { target: Engine; promise: Promise<void> } | null = null;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function isUp(engine: Engine): Promise<boolean> {
  try {
    const r = await fetch(HEALTH[engine], { cache: "no-store", signal: AbortSignal.timeout(3000) });
    if (!r.ok) return false;
    const d = (await r.json().catch(() => null)) as { status?: string } | null;
    return d?.status === "ok";
  } catch {
    return false;
  }
}

/** Kill an engine's process group so it releases its VRAM. */
function stopEngine(engine: Engine): void {
  const match = engine === "fish" ? "api_server" : "uvicorn|server:app|audio8";
  spawn(
    "powershell",
    [
      "-NoProfile", "-Command",
      `Get-CimInstance Win32_Process -Filter "Name='python.exe'" | ` +
        `Where-Object { $_.CommandLine -match '${match}' } | ` +
        `ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
    ],
    { windowsHide: true, stdio: "ignore" },
  );
}

function startEngine(engine: Engine): void {
  if (engine === "fish") {
    spawn("wscript.exe", [FISH_VBS], { windowsHide: true, stdio: "ignore", detached: true }).unref();
  } else {
    spawn("cmd.exe", ["/c", AUDIO8_BAT], { windowsHide: true, stdio: "ignore", detached: true }).unref();
  }
}

async function waitUp(engine: Engine, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(3000);
    if (await isUp(engine)) return true;
  }
  return false;
}

async function performSwitch(target: Engine): Promise<void> {
  const other: Engine = target === "fish" ? "audio8" : "fish";
  stopEngine(other);
  await sleep(VRAM_RELEASE_MS); // give the ~15GB (Fish) time to actually free
  startEngine(target);
  if (await waitUp(target, LOAD_TIMEOUT_MS[target])) return;

  // Target failed to come up — DON'T leave the GPU with nothing running.
  // Roll back to the original engine so the app keeps working.
  stopEngine(target);
  await sleep(VRAM_RELEASE_MS);
  startEngine(other);
  await waitUp(other, LOAD_TIMEOUT_MS[other]); // best-effort restore
  throw new Error(
    `${target} didn't start in time — restored ${other}. The GPU may be too busy; try again in a moment.`,
  );
}

export interface EnsureResult {
  ok: boolean;
  switched: boolean;
  error?: string;
}

/** Ensure `target` is the loaded engine, switching if needed. */
export async function ensureEngine(target: Engine): Promise<EnsureResult> {
  if (process.env.VERCEL) return { ok: true, switched: false }; // remote — can't manage

  if (await isUp(target)) return { ok: true, switched: false };

  // Confirm it's really down before doing anything disruptive. A single missed
  // health poll (e.g. the engine momentarily busy) must NOT trigger a switch —
  // that could needlessly stop Fish. Re-check once after a short beat.
  await sleep(1500);
  if (await isUp(target)) return { ok: true, switched: false };

  // A switch is (or needs to be) in flight. Coalesce onto the current one if it
  // targets the same engine; otherwise wait for it, then start ours.
  while (switching) {
    const inflight = switching;
    try {
      await inflight.promise;
    } catch {
      /* the in-flight switch failed; we'll try our own below */
    }
    if (switching === inflight) switching = null; // clear if still ours to clear
    if (await isUp(target)) return { ok: true, switched: true };
    if (inflight.target === target) break; // it aimed at us but we're still down — fall through to retry
  }

  const promise = performSwitch(target);
  switching = { target, promise };
  try {
    await promise;
    return { ok: true, switched: true };
  } catch (e) {
    return { ok: false, switched: true, error: e instanceof Error ? e.message : "switch failed" };
  } finally {
    if (switching?.promise === promise) switching = null;
  }
}

/** Which engine is currently loaded (for status UIs). */
export async function currentEngine(): Promise<Engine | null> {
  if (await isUp("fish")) return "fish";
  if (await isUp("audio8")) return "audio8";
  return null;
}

/** Live status for the pre-warm UI: which engines are up + whether a switch is
 *  in flight and toward what. Fast (two parallel health probes). */
export async function engineStatus(): Promise<{
  fishUp: boolean;
  audio8Up: boolean;
  switching: Engine | null;
  onVercel: boolean;
}> {
  const onVercel = !!process.env.VERCEL;
  const [fishUp, audio8Up] = await Promise.all([isUp("fish"), isUp("audio8")]);
  return { fishUp, audio8Up, switching: switching?.target ?? null, onVercel };
}

/** Kick off a switch to `target` WITHOUT blocking the caller. Returns right away;
 *  the switch runs in the background (serialized by the same in-flight lock as
 *  ensureEngine). The caller polls engineStatus() to watch it complete. No-op on
 *  Vercel (can't manage remote processes). */
export function beginSwitch(target: Engine): { started: boolean; onVercel: boolean } {
  if (process.env.VERCEL) return { started: false, onVercel: true };
  // fire-and-forget; errors are surfaced via engineStatus (target stays down)
  void ensureEngine(target).catch(() => {});
  return { started: true, onVercel: false };
}
