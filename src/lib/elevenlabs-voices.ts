/**
 * Maps the app's ElevenLabs reference ids (`el-*`, the same ids registered as
 * Fish Speech clones) to the real ElevenLabs voice_id on ElevenLabs' platform.
 *
 * Used by the "ElevenLabs (cloud)" engine: when that engine is selected the
 * app routes generation to /api/v1/elevenlabs/tts, which looks the voice_id up
 * here and calls the ElevenLabs API for the original-quality voice instead of
 * the local Fish Speech clone.
 *
 * Voice ids were extracted from each voice's public preview URL
 * (storage.googleapis.com/eleven-public-prod/.../voices/<voice_id>/...).
 */
export const ELEVENLABS_VOICE_IDS: Record<string, string> = {
  "el-gigi": "n7Wi4g1bhpw4Bs8HK5ph",
  "el-bea": "0OteN0TNg6Kyaflk2DY8",
  "el-kiran-cute": "ss0PMu3rEfIwrYgOOl5S",
  "el-mimi": "Vnqlgu3fdiFwisAye1qH",
  "el-lilirose": "v1IIiVAN4yJaGycxWmjU",
  "el-candy": "Nggzl2QAXh3OijoXD116",
  "el-freddie-flip": "U0W3edavfdI8ibPeeteQ",
  "el-lulu-lolipop": "ocZQ262SsZb9RIxcQBOj",
  "el-mini": "hO2yZ8lxM3axUxL8OeKX",
  "el-hina": "lhTvHflPVOqgSWyuWQry",
  "el-claire": "B4wUDSZmHFnxqY60nxXm",
  "el-kermy": "fO96OTVqTn6bBvyybd7U",
  "el-kiran-story": "o80picuztV1xYiPeIrpa",
  "el-yumi": "MEJe6hPrI48Kt2lFuVe3",
  "el-pixie": "z12gfZvqqjJ9oHFbB5i6",
  "el-omar-j-story": "srEfhy4AF67Mw9SpTVFd",
  "el-riya": "4RloeZf2FRvGiu4uoKOf",
  "el-lily": "L1QogKoobNwLy4IaMsyA",
  "el-aurelia": "thfYL0Elyru2qqTtNQsE",
  "el-omar-j-animated": "l4Coq6695JDX9xtLqXDE",
  "el-the-pharaoh": "y2Y5MeVPm6ZQXK64WUui",
  "el-charles": "zNsotODqUhvbJ5wMG7Ei",
  "el-spuds-oxley": "NOpBlnGInO9m6vDvFkFC",
  "el-flint": "qAZH0aMXY8tw1QufPN0D",
  "el-victor": "cPoqAvGWCPfCfyPMwe4z",
  "el-maria-moody": "wGcFBfKz5yUQqhqr0mVy",
  "el-william": "fjnwTZkKtQOJaYzGLa6n",
  "el-jane": "xYWUvKNK6zWCgsdAK7Wi",
  "el-grandma-rachel": "0rEo3eAjssGDUCXHYENf",
  "el-richard": "MltcMkX8tlDeUdYq1uCd",
  "el-jessie": "KgUSWQPFmuiZ5ycRbnty",
  "el-jerry-b": "M4zkunnpRihDKTNF0D7f",
  "el-david-deep": "jvcMcno3QtjOzGtfpjoI",
  "el-dorothy": "vFLqXa8bgbofGarf6fZh",
  "el-oliver": "L1aJrPa7pLJEyYlh3Ilq",
  "el-grandma-muffin": "vFLqXa8bgbofGarf6fZh",
  "el-seer-morganna": "7NsaqHdLuKNFvEfjpUno",
  "el-david-raspy": "WdZjiN0nNcik2LBjOHiv",
  "el-darkness": "yhf80q1381zd2JJQ4tM7",
  "el-caleb": "7NsaqHdLuKNFvEfjpUno",
  "el-rusty-malone": "507tTFX0IPtqFzGd1CAL",
  "el-elderon": "NwyAvGnfbFoNNEi4UuTq",
  // The six character voices added on 2026-05-29
  "el-hopsi": "ygoBNrnmTEdu5NtDTmAY",
  "el-leo": "TLC61WvtioR7PrhxZ1RH",
  "el-aerisita": "vGQNBgLaiM3EdZtxIiuY",
  "el-andrea": "wVZ5qbJFYF3snuC65nb4",
  "el-sillyman-oxley": "kAXSxs17BYwCxcleeuLV",
  "el-cherry-twinkle": "XJ2fW4ybq7HouelYYGcL",
};

/**
 * A voice can run on the ElevenLabs cloud engine only if we have its
 * ElevenLabs voice_id. Accepts a raw ref id ("el-gigi") or the prefixed
 * picker id ("ref:el-gigi").
 */
export function getElevenLabsVoiceId(refId: string | null | undefined): string | null {
  if (!refId) return null;
  const id = refId.startsWith("ref:") ? refId.slice(4) : refId;
  return ELEVENLABS_VOICE_IDS[id] ?? null;
}

/** True if this voice can be generated via the ElevenLabs cloud engine. */
export function isElevenLabsVoice(refId: string | null | undefined): boolean {
  return getElevenLabsVoiceId(refId) !== null;
}
