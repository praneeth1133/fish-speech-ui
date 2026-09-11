import { OMNIVOICE_PRESETS } from "@/lib/omnivoice-presets";

/**
 * GET /api/omnivoice/voices — enumerate OmniVoice's built-in voice presets.
 *
 * OmniVoice has no reference-audio library like Fish; a "voice" is either a
 * cloned reference clip or a design built from attribute dropdowns
 * (gender / age / pitch / style / accent / dialect). These presets are curated
 * attribute combos. Pass a preset `id` back as `voiceId` on POST
 * /api/omnivoice/tts, OR copy its `design` object into the request directly.
 */
function normalizeGender(g?: string): string {
  if (!g) return "neutral";
  if (g.startsWith("Male")) return "male";
  if (g.startsWith("Female")) return "female";
  return "neutral";
}

function originOf(req: Request): string {
  const h = req.headers;
  const proto = (h.get("x-forwarded-proto") || "").split(",")[0].trim() || "http";
  const host = h.get("x-forwarded-host") || h.get("host") || "";
  return host ? `${proto}://${host}` : "";
}

export async function GET(request: Request) {
  const origin = originOf(request);

  const voices = OMNIVOICE_PRESETS.map((p) => ({
    id: p.id,
    voiceId: p.id, // pass this back as `voiceId` on /api/omnivoice/tts
    displayName: p.name,
    description: p.tagline || "",
    gender: normalizeGender(p.gender),
    language: p.language || "multilingual",
    // The raw attribute combo — usable directly in a `mode: "design"` request.
    design: {
      gender: p.gender || "Auto",
      age: p.age || "Auto",
      pitch: p.pitch || "Auto",
      style: p.style || "Auto",
      accent: p.accent || "Auto",
      dialect: p.dialect || "Auto",
    },
    // When set, this preset is a Fish voice bridged in — it clones that
    // reference instead of using design attributes.
    bridgedFromFish: p.fishSpeechVoiceId || null,
    previewUrl:
      p.previewUrl && origin && p.previewUrl.startsWith("/")
        ? `${origin}${p.previewUrl}`
        : p.previewUrl || null,
  }));

  return Response.json(
    { voices, count: voices.length },
    { headers: { "Cache-Control": "no-store" } },
  );
}
