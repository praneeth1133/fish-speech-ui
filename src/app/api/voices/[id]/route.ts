import { NextRequest, NextResponse } from "next/server";
import { backendFetch } from "../../_lib/backend";

export const runtime = "nodejs";

/**
 * DELETE /api/voices/<id> — remove a reference voice.
 *
 * Forwards to the Fish backend /v1/references/delete, which rmtree's
 * references/<id>/ (the audio + transcript — the entire persistent state) and
 * evicts the in-RAM voice embedding. There are no separate on-disk embeddings to
 * clear (none are ever written).
 *
 * After deletion, /api/tts with this id fails with 404 for "family-" ids (the
 * guard in /api/tts verifies the reference still exists — without it the backend
 * would recreate an empty folder and silently use the default voice).
 *
 * Returns { id, deleted: true }. 404 if the id doesn't exist.
 */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  if (!/^[a-zA-Z0-9\-_]+$/.test(id)) {
    return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  }

  let res: Response;
  try {
    res = await backendFetch("/v1/references/delete", {
      method: "DELETE",
      body: JSON.stringify({ reference_id: id }),
      timeoutMs: 15_000,
    });
  } catch (err) {
    console.error("[voices/delete] upstream failed:", err);
    return NextResponse.json(
      { error: "Couldn't reach the voice backend. Open the app on the PC running it (local / Wi-Fi / Tailscale)." },
      { status: 504 },
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    return NextResponse.json(
      { error: errText || `Backend returned ${res.status}` },
      { status: res.status },
    );
  }

  return NextResponse.json({ id, deleted: true });
}
