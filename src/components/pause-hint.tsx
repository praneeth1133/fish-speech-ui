"use client";

import { Clock } from "lucide-react";

/**
 * Compact, always-visible hint shown beside a TTS text box explaining how to
 * make THAT engine pause — each engine accepts a different pause syntax:
 *
 *  - fish:      native bracket tags ([long pause], [breath], …) — Fish Speech
 *               S2 Pro reads these directly.
 *  - omnivoice: punctuation only. OmniVoice has no tag vocabulary, so pauses
 *               come from commas / periods / ellipsis. The app also converts
 *               [short|medium|long pause] tags into that punctuation.
 *  - dramabox:  punctuation/ellipsis in the text, plus (in Drama mode) written
 *               stage directions like "a long pause" outside the quotes.
 */
type PauseSystem = "fish" | "omnivoice" | "dramabox";

interface PauseSpec {
  label: string;
  items: { code: string; desc: string }[];
}

const SPECS: Record<PauseSystem, PauseSpec> = {
  fish: {
    label: "Pauses — type these tags (or tap Pace below):",
    items: [
      { code: "[short pause]", desc: "brief" },
      { code: "[medium pause]", desc: "beat" },
      { code: "[long pause]", desc: "long" },
      { code: "[breath]", desc: "breath" },
    ],
  },
  omnivoice: {
    label: "Pauses — OmniVoice uses punctuation (no tags):",
    items: [
      { code: ",", desc: "short" },
      { code: ".", desc: "medium" },
      { code: "…", desc: "long" },
      { code: "[long pause]", desc: "auto-converted to …" },
    ],
  },
  dramabox: {
    label: "Pauses — use punctuation in the text:",
    items: [
      { code: ",", desc: "short" },
      { code: "…", desc: "long" },
      { code: "a long pause", desc: "Drama mode: write outside the quotes" },
    ],
  },
};

export function PauseHint({
  system,
  className = "",
}: {
  system: PauseSystem;
  className?: string;
}) {
  const spec = SPECS[system];
  return (
    <div
      className={`flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted-foreground ${className}`}
    >
      <span className="inline-flex items-center gap-1 font-medium text-muted-foreground/90">
        <Clock className="h-3 w-3" />
        {spec.label}
      </span>
      {spec.items.map((it) => (
        <span key={it.code} className="inline-flex items-center gap-1">
          <code className="rounded bg-muted px-1 py-0.5 text-[10px] font-medium text-foreground">
            {it.code}
          </code>
          <span className="text-muted-foreground/70">{it.desc}</span>
        </span>
      ))}
    </div>
  );
}
