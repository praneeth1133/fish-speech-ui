import { NextRequest, NextResponse } from "next/server";
import { backendFetch } from "../../_lib/backend";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * POST /api/voices/add — register a reference voice (multipart/form-data).
 *
 * Fields:
 *   id    — reference id (letters, digits, - or _). "Family Voices" use ids that
 *           start with "family-", which are kept PRIVATE (hidden from
 *           GET /api/voices and /api/voice-preview; TTS with them still works).
 *   audio — the recording (mp3, wav, flac, ogg, m4a, …). Cleaned parent
 *           recordings are ~1-2MB; the Proxy body cap is raised to 32MB.
 *   text  — the transcript that was read (REQUIRED; the backend rejects empty).
 *           An accurate transcript improves cloning quality — it is paired with
 *           the audio for in-context voice cloning.
 *
 * Forwards to the Fish backend /v1/references/add, which writes
 * references/<id>/sample.wav + sample.lab to disk. That is PERSISTENT — it
 * survives a backend restart — and the id is usable immediately as
 * reference_id / voiceId in /api/tts. Returns { id }.
 *
 * Idempotent: if the id already exists (parent re-recorded), it is replaced.
 */
export async function POST(request: NextRequest) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid multipart form data" }, { status: 400 });
  }

  const id = (form.get("id") as string | null)?.trim() || "";
  const text = (form.get("text") as string | null)?.trim() || "";
  const audio = form.get("audio");

  if (!id) {
    return NextResponse.json({ error: "Field 'id' is required" }, { status: 400 });
  }
  if (!/^[a-zA-Z0-9\-_]+$/.test(id)) {
    return NextResponse.json(
      { error: "Field 'id' may contain only letters, digits, hyphen or underscore" },
      { status: 400 },
    );
  }
  if (!(audio instanceof File) || audio.size === 0) {
    return NextResponse.json({ error: "Field 'audio' (a file) is required" }, { status: 400 });
  }
  if (!text) {
    return NextResponse.json(
      { error: "Field 'text' (the transcript that was read) is required" },
      { status: 400 },
    );
  }

  // Materialize the upload into an in-memory Blob BEFORE forwarding. Re-sending
  // the File parsed straight from the request (its body already buffered by the
  // Proxy) fails to serialize on Vercel's serverless runtime → the upstream
  // fetch throws "couldn't reach". A fresh Blob from the bytes serializes
  // reliably on both the local Node server and Vercel. (Family recordings are
  // ~1-2MB, and the direct URL caps at 32MB, so buffering is fine.)
  const audioName = audio.name || "reference.wav";
  const audioType = audio.type || "audio/wav";
  const audioBlob = new Blob([await audio.arrayBuffer()], { type: audioType });
  const buildForm = () => {
    const f = new FormData();
    f.append("id", id);
    f.append("text", text);
    f.append("audio", audioBlob, audioName);
    return f;
  };

  let res: Response;
  try {
    res = await backendFetch("/v1/references/add", {
      method: "POST",
      body: buildForm(),
      skipJsonContentType: true, // let fetch set the multipart boundary
      timeoutMs: 60_000,
    });

    // 409 = id already exists. Replace it (parent re-recorded): delete + re-add.
    if (res.status === 409) {
      await backendFetch("/v1/references/delete", {
        method: "DELETE",
        body: JSON.stringify({ reference_id: id }),
        timeoutMs: 15_000,
      }).catch(() => {});
      res = await backendFetch("/v1/references/add", {
        method: "POST",
        body: buildForm(),
        skipJsonContentType: true,
        timeoutMs: 60_000,
      });
    }
  } catch (err) {
    console.error("[voices/add] upstream forward failed:", err);
    const msg =
      err instanceof Error && err.name === "AbortError"
        ? "Voice registration timed out"
        : "Couldn't reach the voice backend. Open the app on the PC running it (local / Wi-Fi / Tailscale).";
    return NextResponse.json({ error: msg }, { status: 504 });
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    return NextResponse.json(
      { error: errText || `Backend returned ${res.status}` },
      { status: res.status },
    );
  }

  return NextResponse.json({ id });
}
