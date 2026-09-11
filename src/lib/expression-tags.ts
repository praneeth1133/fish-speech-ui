/**
 * Expression tags for Fish Speech S2 Pro.
 *
 * Fish S2 Pro supports sub-word-level prosody/emotion control via inline
 * `[tag]` syntax. Two kinds of tags exist:
 *
 *  1. CANONICAL MARKERS — the ~34 markers explicitly trained and listed in the
 *     Fish Speech README (whisper, laughing, sigh, emphasis, …). These are the
 *     most reliable; spelled exactly as the model expects. Marked `official`.
 *  2. FREE-FORM DESCRIPTIONS — the model also understands 15,000+ free-form
 *     descriptions ("professional broadcast tone", "pirate voice"). These are
 *     great for character/accent/nuance but are less deterministic than the
 *     canonical set.
 *
 * NOTE on pauses: `[short pause]` / `[medium pause]` / `[long pause]` are handled
 * specially by OUR backend (real silence is injected — tools/server/views.py
 * _generate_with_pauses), so those exact strings must stay.
 */

export interface ExpressionTag {
  /** The tag string to insert (without surrounding brackets added by UI) */
  tag: string;
  /** Short display label shown in the chip */
  label: string;
  /** Emoji or single-word hint for the category column */
  icon: string;
  /** True for the canonical markers explicitly documented by Fish Speech. */
  official?: boolean;
}

export interface ExpressionCategory {
  id: string;
  label: string;
  icon: string;
  tags: ExpressionTag[];
}

export const EXPRESSION_CATEGORIES: ExpressionCategory[] = [
  // ─── Emotion (canonical markers lead, free-form nuance follows) ───
  {
    id: "emotion",
    label: "Emotion",
    icon: "😊",
    tags: [
      { tag: "excited", label: "Excited", icon: "🤩", official: true },
      { tag: "delight", label: "Delight", icon: "😄", official: true },
      { tag: "surprised", label: "Surprised", icon: "😲", official: true },
      { tag: "shocked", label: "Shocked", icon: "😳", official: true },
      { tag: "angry", label: "Angry", icon: "😠", official: true },
      { tag: "sad", label: "Sad", icon: "😢", official: true },
      // Free-form nuance (supported, less deterministic)
      { tag: "happy", label: "Happy", icon: "😊" },
      { tag: "cheerful", label: "Cheerful", icon: "😁" },
      { tag: "confident", label: "Confident", icon: "💪" },
      { tag: "nervous", label: "Nervous", icon: "😬" },
      { tag: "romantic", label: "Romantic", icon: "💕" },
      { tag: "sarcastic", label: "Sarcastic", icon: "😏" },
    ],
  },
  // ─── Reactions / paralinguistics (all canonical) ───
  {
    id: "reactions",
    label: "Reactions",
    icon: "✨",
    tags: [
      { tag: "laughing", label: "Laughing", icon: "😂", official: true },
      { tag: "laughing tone", label: "Laughing tone", icon: "🙂", official: true },
      { tag: "chuckle", label: "Chuckle", icon: "😅", official: true },
      { tag: "chuckling", label: "Chuckling", icon: "😄", official: true },
      { tag: "sigh", label: "Sigh", icon: "😮‍💨", official: true },
      { tag: "inhale", label: "Inhale", icon: "🫁", official: true },
      { tag: "exhale", label: "Exhale", icon: "💨", official: true },
      { tag: "panting", label: "Panting", icon: "😮‍💨", official: true },
      { tag: "clearing throat", label: "Clear throat", icon: "🫡", official: true },
      { tag: "tsk", label: "Tsk", icon: "😒", official: true },
      { tag: "singing", label: "Singing", icon: "🎶", official: true },
      { tag: "moaning", label: "Moaning", icon: "😩", official: true },
      { tag: "audience laughter", label: "Audience laughs", icon: "👏", official: true },
      { tag: "interrupting", label: "Interrupting", icon: "✋", official: true },
    ],
  },
  // ─── Volume & energy (all canonical) ───
  {
    id: "volume",
    label: "Volume",
    icon: "🔊",
    tags: [
      { tag: "whisper", label: "Whisper", icon: "🤫", official: true },
      { tag: "low voice", label: "Low voice", icon: "🔉", official: true },
      { tag: "low volume", label: "Low volume", icon: "🔈", official: true },
      { tag: "emphasis", label: "Emphasis", icon: "❗", official: true },
      { tag: "loud", label: "Loud", icon: "🔊", official: true },
      { tag: "volume up", label: "Volume up", icon: "📢", official: true },
      { tag: "volume down", label: "Volume down", icon: "🔽", official: true },
      { tag: "shouting", label: "Shouting", icon: "🗣️", official: true },
      { tag: "screaming", label: "Screaming", icon: "😱", official: true },
      { tag: "echo", label: "Echo", icon: "🌀", official: true },
    ],
  },
  // ─── Pacing & pauses (short/medium/long pause = real backend silence) ───
  {
    id: "pace",
    label: "Pace",
    icon: "⏱️",
    tags: [
      { tag: "short pause", label: "Short pause", icon: "⏸️" },
      { tag: "medium pause", label: "Medium pause", icon: "⏯️" },
      { tag: "long pause", label: "Long pause", icon: "⏹️" },
      { tag: "pause", label: "Pause", icon: "⏲️", official: true },
      { tag: "breath", label: "Breath", icon: "🌬️" },
      { tag: "slowly", label: "Slowly", icon: "🐢" },
      { tag: "quickly", label: "Quickly", icon: "⚡" },
    ],
  },
  // ─── Tone / mood (free-form descriptions) ───
  {
    id: "tone",
    label: "Tone",
    icon: "🎭",
    tags: [
      { tag: "calm", label: "Calm", icon: "😌" },
      { tag: "gentle", label: "Gentle", icon: "🌸" },
      { tag: "serious", label: "Serious", icon: "🧑‍⚖️" },
      { tag: "curious", label: "Curious", icon: "🧐" },
      { tag: "skeptical", label: "Skeptical", icon: "🤨" },
      { tag: "deadpan", label: "Deadpan", icon: "😐" },
      { tag: "professional broadcast tone", label: "Broadcast", icon: "📻" },
      { tag: "conversational tone", label: "Conversational", icon: "💬" },
      { tag: "dramatic", label: "Dramatic", icon: "🎬" },
    ],
  },
  // ─── Accents (free-form; "with strong accent" is canonical) ───
  {
    id: "accent",
    label: "Accents",
    icon: "🌍",
    tags: [
      { tag: "with strong accent", label: "Strong accent", icon: "🗺️", official: true },
      { tag: "American accent", label: "American", icon: "🇺🇸" },
      { tag: "British accent", label: "British", icon: "🇬🇧" },
      { tag: "Australian accent", label: "Australian", icon: "🇦🇺" },
      { tag: "Indian English", label: "Indian", icon: "🇮🇳" },
      { tag: "French accent", label: "French", icon: "🇫🇷" },
      { tag: "German accent", label: "German", icon: "🇩🇪" },
    ],
  },
  // ─── Character & style (free-form) ───
  {
    id: "character",
    label: "Character",
    icon: "🎭",
    tags: [
      { tag: "narrator", label: "Narrator", icon: "📖" },
      { tag: "news reporter", label: "News reporter", icon: "📺" },
      { tag: "pirate voice", label: "Pirate", icon: "🏴‍☠️" },
      { tag: "knight voice", label: "Knight", icon: "⚔️" },
      { tag: "robotic tone", label: "Robotic", icon: "🤖" },
      { tag: "sci-fi AI voice", label: "Sci-Fi AI", icon: "🛸" },
      { tag: "childlike tone", label: "Childlike", icon: "👶" },
    ],
  },
];

/**
 * Flat list of all tag strings, used by the AI expression generator prompt
 * to constrain Claude to only these tags.
 */
export const ALL_TAG_STRINGS: string[] = EXPRESSION_CATEGORIES.flatMap((c) =>
  c.tags.map((t) => t.tag)
);

/**
 * Just the canonical markers documented by Fish Speech — the reliable set.
 */
export const OFFICIAL_TAG_STRINGS: string[] = EXPRESSION_CATEGORIES.flatMap((c) =>
  c.tags.filter((t) => t.official).map((t) => t.tag)
);

/**
 * Insert a tag at the current cursor position of a textarea. The tag is
 * wrapped in brackets and followed by a space so text flows naturally.
 * Returns the new full value and the new cursor position.
 */
export function insertTagAtCursor(
  current: string,
  selectionStart: number,
  selectionEnd: number,
  tag: string
): { value: string; cursor: number } {
  const token = `[${tag}] `;
  const before = current.slice(0, selectionStart);
  const after = current.slice(selectionEnd);
  return {
    value: before + token + after,
    cursor: selectionStart + token.length,
  };
}
