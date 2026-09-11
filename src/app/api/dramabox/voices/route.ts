/**
 * GET /api/dramabox/voices — voice model for DramaBox.
 *
 * DramaBox has NO preset voice library. Its voice comes from an optional
 * reference clip (`ref_audio_b64` on POST /api/dramabox/tts) that it clones; with
 * no reference it uses the model's default expressive voice. Performance is
 * driven by the `prompt` itself (direction outside quotes, dialogue inside
 * "double quotes"). This endpoint documents that so the API is self-describing.
 */
export async function GET() {
  return Response.json(
    {
      voices: [],
      voice_model: "reference-clone",
      note:
        'DramaBox has no named voices. Supply a voice via `ref_audio_b64` (base64 WAV) on POST /api/dramabox/tts to clone a timbre, or omit it for the default voice. Direction lives OUTSIDE quotes and spoken lines INSIDE "double quotes" in the `prompt`.',
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
