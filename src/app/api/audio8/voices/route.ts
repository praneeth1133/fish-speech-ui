/**
 * GET /api/audio8/voices — voice model for Audio8.
 *
 * Audio8 has no named voice library. It uses its built-in default voice, or a
 * zero-shot clone from a reference clip (ref_audio_b64 + ref_text) on POST
 * /api/audio8/tts. English + Chinese (others experimental).
 */
export async function GET() {
  return Response.json(
    {
      voices: [
        { id: "default", displayName: "Audio8 Default", gender: "neutral", description: "Built-in preview voice" },
      ],
      voice_model: "default + zero-shot-clone",
      languages: ["English", "Chinese", "(others experimental)"],
      note: "Clone a timbre with ref_audio_b64 (base64 wav) + ref_text on POST /api/audio8/tts, or omit for the default voice.",
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
