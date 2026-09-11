import { NextRequest, NextResponse } from "next/server";
import { verifySession, SESSION_COOKIE } from "@/lib/session";
import { spawn } from "node:child_process";
import path from "node:path";
import fs from "node:fs";

export const runtime = "nodejs";

/**
 * Start the local Fish Speech backend.
 *
 * This only makes sense when the Next.js server is running on the SAME PC as
 * the backend — i.e. the local / Wi-Fi portal (http://localhost:3000 or
 * http://<lan-ip>:3000). It launches `start-backend-detached.ps1`, which sets
 * AUTH_GATE_SECRET + the HF offline flags and starts python detached so it
 * survives this request.
 *
 * On Vercel (or any non-Windows host) there is no local backend to start, so
 * we refuse with a clear message instead of pretending.
 */
export async function POST(req: NextRequest) {
  if (!verifySession(req.cookies.get(SESSION_COOKIE)?.value)) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }

  // Hosted (Vercel) can't reach the user's machine.
  if (process.env.VERCEL) {
    return NextResponse.json(
      {
        error:
          "Open the app on the PC running Fish Speech (localhost or your Wi-Fi IP) to start the backend from here.",
        remote: true,
      },
      { status: 400 },
    );
  }

  if (process.platform !== "win32") {
    return NextResponse.json(
      { error: "Automatic start is only wired up for the Windows host." },
      { status: 400 },
    );
  }

  // Already up? Don't launch a second python that just fails to bind :8080.
  try {
    const r = await fetch("http://127.0.0.1:8080/v1/health", {
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    if (r.ok) {
      return NextResponse.json({ ok: true, alreadyRunning: true });
    }
  } catch {
    /* not reachable — proceed to start */
  }

  // The launcher lives one level up from the Next app (…/BEST_AUDIO/).
  const script = path.resolve(process.cwd(), "..", "start-backend-detached.ps1");
  if (!fs.existsSync(script)) {
    return NextResponse.json(
      { error: `Launcher not found at ${script}` },
      { status: 500 },
    );
  }

  try {
    const child = spawn(
      "powershell.exe",
      ["-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", script],
      { detached: true, stdio: "ignore", windowsHide: true },
    );
    child.unref();
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to launch backend." },
      { status: 500 },
    );
  }

  // The model takes ~20-40s to load into VRAM; the client polls /api/health.
  return NextResponse.json({ ok: true, starting: true });
}
