import { NextRequest } from "next/server";

export const maxDuration = 300;

/**
 * POST /api/dramabox/tts
 *
 * Proxies to the ResembleAI/Dramabox HuggingFace Space (expressive,
 * screenplay-style TTS) using Gradio's queue API.
 *
 * DramaBox is prompt-driven: text OUTSIDE quotes is performance direction
 * (tone, pacing, breaths) and text INSIDE "double quotes" is the spoken
 * dialogue. An optional reference clip clones the target timbre.
 *
 * Request body (JSON):
 * {
 *   "prompt": "A weary detective mutters, \"It was always you.\"",
 *   "cfg"?: 2.5,            // guidance scale            (1.0 – 10.0)
 *   "stg"?: 1.5,            // STG scale                 (0.0 – 5.0)
 *   "breathing"?: 1.1,      // breathing / duration mult (0.8 – 2.0)
 *   "gen_dur"?: 0,          // fixed duration s, 0=auto  (0 – 60)
 *   "ref_dur"?: 10,         // reference window seconds  (3 – 30)
 *   "seed"?: 42,            // generation seed
 *   "denoise_ref"?: true,   // denoise the reference clip
 *   "ref_audio_b64"?: "data:audio/wav;base64,..."  // optional voice reference
 * }
 *
 * Env:
 *   DRAMABOX_SPACE_URL  Comma-separated list of Space base URLs to try in
 *                       order. Defaults to a set of public mirrors. The
 *                       original ResembleAI Space runs on free ZeroGPU and is
 *                       frequently PAUSED, so we fall back across mirrors that
 *                       expose the same generate_audio API.
 *   HF_TOKEN            required only if a Space is private.
 *
 * Response: audio/wav stream.
 */

// Public mirrors of the DramaBox Space, all exposing generate_audio at
// fn_index 0. Tried in order; the first that returns audio wins. ZeroGPU
// Spaces get paused unpredictably, so a single URL is not reliable — hence
// the fallback chain. Override/extend via DRAMABOX_SPACE_URL (comma-sep).
//
// IMPORTANT: the ORIGINAL ResembleAI Space is first — it has the canonical
// 12-argument generate_audio signature this route builds. Mirrors can differ
// (e.g. akhaliq's takes only 8 args), which silently misaligns the call and
// produces audio that doesn't match the prompt. We additionally adapt the
// argument count per-Space (see fetchInputCount) so a mirror still works as a
// fallback, but preferring the original avoids the mismatch entirely.
const DEFAULT_SPACE_URLS = [
  "https://resembleai-dramabox.hf.space",
  "https://akhaliq-dramabox.hf.space",
];

function getSpaceUrls(): string[] {
  const env = (process.env.DRAMABOX_SPACE_URL || "").trim();
  const list = env
    ? env.split(",").map((s) => s.trim()).filter(Boolean)
    : DEFAULT_SPACE_URLS;
  return list.map((u) => u.replace(/\/$/, ""));
}

export async function GET() {
  const urls = getSpaceUrls();
  const usingDefaults = !(process.env.DRAMABOX_SPACE_URL || "").trim();
  return Response.json({
    ok: true,
    space_urls: urls,
    has_token: !!process.env.HF_TOKEN,
    using_default_mirrors: usingDefaults,
    notice: usingDefaults
      ? "Trying public Dramabox mirrors in order (ZeroGPU — any one can be paused). " +
        "For guaranteed uptime, duplicate the Space to paid hardware and set DRAMABOX_SPACE_URL + HF_TOKEN."
      : "Custom Dramabox Space URL(s) configured.",
  });
}

export async function POST(request: NextRequest) {
  const spaceUrls = getSpaceUrls();
  const HF_TOKEN = process.env.HF_TOKEN || "";

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Invalid JSON body");
  }

  // Normalize smart quotes (“ ” → ") so the model recognises spoken dialogue.
  let prompt = ((body.prompt as string) || "")
    .trim()
    .replace(/[“”]/g, '"');
  if (!prompt) return jsonError(400, "'prompt' is required");
  if (prompt.length > 5000) return jsonError(400, "prompt too long (max 5000 chars)");

  // DramaBox only SPEAKS text inside double quotes — anything outside is
  // treated as performance direction and NOT read aloud. Two modes:
  //  - word-for-word (default, verbatim !== false): wrap the WHOLE script as a
  //    single spoken line so it's read back exactly (inner quotes downgraded to
  //    single quotes so the wrapper holds).
  //  - performance (verbatim === false): pass the screenplay through untouched
  //    so DramaBox interprets direction outside the quotes and acts it out.
  const verbatim = body.verbatim !== false;
  if (verbatim) {
    prompt = `"${prompt.replace(/"/g, "'")}"`;
  }

  // Decode the optional reference clip once. It is uploaded per-Space inside
  // the fallback loop below, since each Gradio Space needs its own staged file.
  let refBytes: Uint8Array | null = null;
  let refCtype = "audio/wav";
  const refAudioB64 = body.ref_audio_b64 as string | undefined;
  if (refAudioB64) {
    const match = refAudioB64.match(/^data:([^;]+);base64,(.*)$/);
    const dataPart = match ? match[2] : refAudioB64;
    refCtype = match?.[1] || "audio/wav";
    const buf = Buffer.from(dataPart, "base64");
    if (buf.length > 0) refBytes = new Uint8Array(buf);
  }

  // Higher CFG = sticks more closely to the script (less free improvisation).
  const cfg = clampFloat(body.cfg, 1.0, 10.0, 3.5);
  const stg = clampFloat(body.stg, 0.0, 5.0, 1.5);
  const breathing = clampFloat(body.breathing, 0.8, 2.0, 1.1);
  const genDur = clampFloat(body.gen_dur, 0, 60, 0);
  const refDur = clampFloat(body.ref_dur, 3, 30, 10);
  const seed = clampInt(body.seed, 0, 2_147_483_647, 42);
  const denoiseRef = body.denoise_ref !== false;

  // Try each mirror in order; first one to return audio wins. ZeroGPU Spaces
  // get PAUSED unpredictably, so we fall through to the next on any failure.
  let lastError = "";
  for (let i = 0; i < spaceUrls.length; i++) {
    const spaceUrl = spaceUrls[i];

    // Discover this Space's generate_audio endpoint (fn_index + input count).
    // SKIP Spaces that don't expose it — calling fn_index 0 blindly on a Space
    // without generate_audio can hit an unrelated component (e.g. a language
    // dropdown), which rejects the prompt and produces a confusing error.
    const api = await fetchSpaceApi(spaceUrl, HF_TOKEN);
    if (!api) {
      lastError = `${spaceUrl} has no generate_audio endpoint`;
      continue;
    }

    // Stage the optional reference clip on THIS Space (Gradio 5 rejects inline
    // data URLs, so it must be a real server-side path on the Space we call).
    let refAudioArg: GradioFileData | null = null;
    if (refBytes) {
      try {
        const path = await uploadToGradio(spaceUrl, HF_TOKEN, refBytes, "reference.wav", refCtype);
        refAudioArg = {
          path,
          orig_name: path.split("/").pop() || "reference.wav",
          mime_type: refCtype,
          size: null,
          url: null,
          is_stream: false,
          meta: { _type: "gradio.FileData" },
        };
      } catch (err) {
        lastError = `Couldn't stage reference audio: ${String(err)}`;
        continue; // try the next mirror
      }
    }

    // generate_audio(prompt, audio_ref, cfg, stg, dur_mult, gen_dur, ref_dur,
    //   seed, denoise_ref, max_chunk_duration, target_chunk_duration, crossfade_ms)
    const fullData: unknown[] = [
      prompt, refAudioArg, cfg, stg, breathing, genDur, refDur, seed,
      denoiseRef, 45.0, 37.0, 50.0,
    ];

    // Adapt to THIS Space's actual signature. Mirrors can expose fewer args
    // (akhaliq's generate_audio takes only 8); our argument order is a prefix
    // of the canonical 12, so truncating to the Space's real input count keeps
    // every argument in its correct slot — otherwise the prompt/params land in
    // the wrong place and the audio doesn't match the text.
    const data =
      api.inputCount > 0 && api.inputCount < fullData.length
        ? fullData.slice(0, api.inputCount)
        : fullData;

    const result = await callSpaceOnce({
      spaceUrl,
      token: HF_TOKEN,
      fnIndex: api.fnIndex,
      data,
    });
    if (result.audio) {
      return new Response(result.audio, {
        headers: {
          "Content-Type": result.contentType || "audio/wav",
          "Content-Length": String(result.audio.byteLength),
          "Content-Disposition": `inline; filename="dramabox-${Date.now()}.wav"`,
          "X-Generator": "dramabox",
          "X-Space": spaceUrl,
          "Cache-Control": "no-store",
        },
      });
    }
    lastError = result.error || "unknown error";
  }

  return jsonError(
    502,
    lastError +
      " — All Dramabox mirrors are currently unavailable (ZeroGPU Spaces get paused). " +
      "Try again shortly, or duplicate the Space to paid hardware and set DRAMABOX_SPACE_URL + HF_TOKEN.",
  );
}

// ---------------------------------------------------------------------------
// Gradio queue call (join → SSE data stream → fetch audio). Mirrors the
// approach proven against the OmniVoice Space.
// ---------------------------------------------------------------------------
async function callSpaceOnce(args: {
  spaceUrl: string;
  token: string;
  fnIndex: number;
  data: unknown[];
}): Promise<
  | { audio: ArrayBuffer; contentType: string; status: 200; error?: never }
  | { audio: null; contentType?: never; status: number; error: string }
> {
  const { spaceUrl, token, fnIndex, data } = args;
  const sessionHash = randomHash();
  const headers: Record<string, string> = { "Content-Type": "application/json; charset=utf-8" };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  let eventId: string;
  try {
    const joinResp = await fetch(`${spaceUrl}/gradio_api/queue/join`, {
      method: "POST",
      headers,
      body: JSON.stringify({ data, fn_index: fnIndex, session_hash: sessionHash, trigger_id: 0 }),
    });
    if (!joinResp.ok) {
      const t = await joinResp.text().catch(() => "");
      return { audio: null, status: joinResp.status, error: `Queue join failed (${joinResp.status}): ${t || joinResp.statusText}` };
    }
    const joined = (await joinResp.json()) as { event_id?: string };
    if (!joined.event_id) return { audio: null, status: 502, error: "Dramabox did not return an event_id" };
    eventId = joined.event_id;
  } catch (err) {
    return { audio: null, status: 502, error: `Dramabox unreachable: ${String(err)}` };
  }

  const streamUrl = `${spaceUrl}/gradio_api/queue/data?session_hash=${encodeURIComponent(sessionHash)}`;
  let audioUrl: string | null = null;
  let info = "";
  try {
    const streamResp = await fetch(streamUrl, {
      method: "GET",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!streamResp.ok || !streamResp.body) {
      return { audio: null, status: streamResp.status, error: `Queue stream failed: ${streamResp.status}` };
    }
    const reader = streamResp.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    outer: while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const jsonStr = line.slice(5).trim();
        if (!jsonStr) continue;
        let msg: QueueMessage;
        try { msg = JSON.parse(jsonStr) as QueueMessage; } catch { continue; }
        if (msg.event_id && msg.event_id !== eventId) continue;
        if (msg.msg === "process_completed") {
          if (msg.success && msg.output && Array.isArray(msg.output.data)) {
            const first = msg.output.data[0] as { url?: string; path?: string } | null;
            if (first && typeof first === "object") {
              if (first.url) audioUrl = first.url;
              else if (first.path) audioUrl = `${spaceUrl}/gradio_api/file=${first.path}`;
            }
          } else if (msg.output && typeof msg.output === "object" && "error" in msg.output) {
            info = String((msg.output as { error?: unknown }).error);
          }
          break outer;
        }
        if (msg.msg === "close_stream") break outer;
      }
    }
  } catch (err) {
    return { audio: null, status: 504, error: `Dramabox poll error: ${String(err)}` };
  }

  if (!audioUrl) return { audio: null, status: 502, error: `Dramabox: ${info || "empty result"}` };

  try {
    const audioResp = await fetch(audioUrl, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!audioResp.ok) return { audio: null, status: audioResp.status, error: `Failed to fetch audio: ${audioResp.status}` };
    const audio = await audioResp.arrayBuffer();
    return { audio, contentType: audioResp.headers.get("Content-Type") || "audio/wav", status: 200 };
  } catch (err) {
    return { audio: null, status: 502, error: `Audio fetch failed: ${String(err)}` };
  }
}

interface GradioFileData {
  path: string;
  orig_name: string;
  mime_type: string;
  size: number | null;
  url: string | null;
  is_stream: boolean;
  meta: { _type: "gradio.FileData" };
}

interface QueueMessage {
  msg: string;
  event_id?: string;
  success?: boolean;
  output?: { data?: unknown[]; error?: unknown };
}

async function uploadToGradio(
  spaceUrl: string,
  token: string,
  bytes: Uint8Array,
  filename: string,
  contentType: string,
): Promise<string> {
  const uploadId = randomHash();
  const ab = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(ab).set(bytes);
  const blob = new Blob([ab], { type: contentType });
  const form = new FormData();
  form.append("files", blob, filename);
  const headers: Record<string, string> = {};
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const resp = await fetch(`${spaceUrl}/gradio_api/upload?upload_id=${encodeURIComponent(uploadId)}`, {
    method: "POST",
    body: form,
    headers,
  });
  if (!resp.ok) {
    const txt = await resp.text().catch(() => "");
    throw new Error(`Gradio upload failed (${resp.status}): ${txt || resp.statusText}`);
  }
  const paths = (await resp.json()) as string[];
  if (!Array.isArray(paths) || typeof paths[0] !== "string") throw new Error("Gradio upload returned no path");
  return paths[0];
}

/**
 * Resolve a Space's generate_audio endpoint from its Gradio /config: the real
 * fn_index and how many inputs it expects. Returns null when the Space has no
 * generate_audio endpoint at all (so the caller SKIPS it rather than blindly
 * calling fn_index 0, which on such Spaces hits an unrelated component and
 * makes the prompt land in the wrong slot). Mirrors differ — original = 12
 * inputs, akhaliq = 8 — so the caller truncates its args to inputCount.
 */
async function fetchSpaceApi(
  spaceUrl: string,
  token: string,
): Promise<{ fnIndex: number; inputCount: number } | null> {
  try {
    const resp = await fetch(`${spaceUrl}/config`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!resp.ok) return null;
    const cfg = (await resp.json()) as {
      dependencies?: { api_name?: string; inputs?: unknown[] }[];
    };
    const deps = cfg.dependencies || [];
    const idx = deps.findIndex((d) => d.api_name === "generate_audio");
    if (idx < 0) return null; // no generate_audio — skip this Space
    const inputs = deps[idx]?.inputs;
    return {
      fnIndex: idx,
      inputCount: Array.isArray(inputs) ? inputs.length : 0,
    };
  } catch {
    return null;
  }
}

function randomHash(): string {
  return Array.from({ length: 12 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
}

function jsonError(status: number, error: string): Response {
  return Response.json({ error, generator: "dramabox" }, { status });
}

function clampInt(v: unknown, min: number, max: number, def: number): number {
  const n = typeof v === "number" ? Math.floor(v) : NaN;
  if (!isFinite(n)) return def;
  return Math.max(min, Math.min(max, n));
}
function clampFloat(v: unknown, min: number, max: number, def: number): number {
  const n = typeof v === "number" ? v : NaN;
  if (!isFinite(n)) return def;
  return Math.max(min, Math.min(max, n));
}
