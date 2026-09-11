"use client";

/**
 * /dramabox — ResembleAI DramaBox expressive TTS.
 *
 * DramaBox performs a screenplay: text OUTSIDE quotes is direction (tone,
 * pacing, breaths, laughs) and text INSIDE "double quotes" is spoken dialogue.
 * An optional reference clip clones the target timbre.
 *
 * Generation is proxied through /api/dramabox/tts to the HuggingFace Space.
 * The page is self-contained (no Fish Speech backend / queue dependency).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Clapperboard,
  Sparkles,
  Loader2,
  Upload,
  X,
  AlertTriangle,
  Wand2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Slider } from "@/components/ui/slider";
import { toast } from "sonner";
import { AudioPlayer } from "@/components/audio-player";
import { PauseHint } from "@/components/pause-hint";

const EXAMPLES: { title: string; text: string }[] = [
  {
    title: "Villain monologue",
    text: 'A shadowy villain speaks with cold menace, "You have entered my domain, mortal." He chuckles darkly, "Such arrogance will be your undoing." His voice rises with fury, "Kneel, or be destroyed where you stand!"',
  },
  {
    title: "Warm welcome",
    text: 'A cheerful tour guide announces brightly, "Welcome aboard, everyone!" She laughs warmly, "Today is going to be absolutely unforgettable." A short pause. "So grab a seat, and let\'s begin."',
  },
  {
    title: "Tense distress call",
    text: 'An exhausted astronaut whispers into the radio, "Houston... do you copy?" A long, heavy pause. His voice trembles, "I\'m not sure I\'m going to make it back."',
  },
];

interface Controls {
  cfg: number;
  stg: number;
  breathing: number;
  refDur: number;
  seed: number;
  genDur: number;
  denoiseRef: boolean;
}

const DEFAULTS: Controls = {
  cfg: 3.5,
  stg: 1.5,
  breathing: 1.1,
  refDur: 10,
  seed: 42,
  genDur: 0,
  denoiseRef: true,
};

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("Could not read the file"));
    r.readAsDataURL(file);
  });
}

export default function DramaBoxPage() {
  const [prompt, setPrompt] = useState(
    "Welcome to DramaBox. Type your script here and I'll read it back, word for word.",
  );
  const [refFile, setRefFile] = useState<File | null>(null);
  const [ctrl, setCtrl] = useState<Controls>(DEFAULTS);
  const [generating, setGenerating] = useState(false);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Drama mode OFF (default) = read the script back word-for-word. ON = let
  // DramaBox add the dramatic, expressive performance (screenplay format:
  // direction outside quotes is acted, not spoken). Route flag: verbatim =
  // !dramaMode.
  const [dramaMode, setDramaMode] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (lastUrlRef.current) URL.revokeObjectURL(lastUrlRef.current);
    };
  }, []);

  const set = useCallback(
    <K extends keyof Controls>(k: K, v: Controls[K]) =>
      setCtrl((c) => ({ ...c, [k]: v })),
    [],
  );

  const generate = useCallback(async () => {
    const text = prompt.trim();
    if (!text || generating) return;
    setGenerating(true);
    setError(null);

    try {
      let ref_audio_b64: string | undefined;
      if (refFile) {
        ref_audio_b64 = await fileToDataUrl(refFile);
      }
      const res = await fetch("/api/dramabox/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: text,
          verbatim: !dramaMode,
          cfg: ctrl.cfg,
          stg: ctrl.stg,
          breathing: ctrl.breathing,
          gen_dur: ctrl.genDur,
          ref_dur: ctrl.refDur,
          seed: ctrl.seed,
          denoise_ref: ctrl.denoiseRef,
          ref_audio_b64,
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || `Generation failed (${res.status})`);
      }
      const blob = await res.blob();
      if (blob.size === 0) throw new Error("Empty audio response");
      if (lastUrlRef.current) URL.revokeObjectURL(lastUrlRef.current);
      const url = URL.createObjectURL(blob);
      lastUrlRef.current = url;
      setAudioUrl(url);
      toast.success("DramaBox audio ready");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Generation failed";
      setError(msg);
      toast.error("Couldn't generate", { description: msg });
    } finally {
      setGenerating(false);
    }
  }, [prompt, refFile, ctrl, dramaMode, generating]);

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-4 sm:px-6 py-4 border-b border-border gap-2 flex-wrap">
        <div>
          <h2 className="text-lg font-semibold text-foreground flex items-center gap-2">
            <Clapperboard className="h-4 w-4" />
            DramaBox
          </h2>
          <p className="text-sm text-muted-foreground">
            Expressive screenplay-style TTS by Resemble AI — direction outside
            quotes, dialogue inside.
          </p>
        </div>
        <Badge variant="outline" className="text-[10px]">
          ResembleAI · ZeroGPU
        </Badge>
      </div>

      <div className="flex-1 overflow-auto p-4 sm:p-6">
        <div className="mx-auto max-w-3xl space-y-5">
          {/* Drama mode toggle + guidance */}
          <div className="rounded-xl border border-border bg-card/40 p-4 space-y-3">
            <div className="flex items-center gap-3">
              <Clapperboard className="h-4 w-4 text-primary shrink-0" />
              <div className="min-w-0">
                <span className="text-sm font-medium">Drama mode</span>
                <p className="text-[11px] text-muted-foreground">
                  {dramaMode
                    ? "On — DramaBox adds an expressive, dramatic performance."
                    : "Off — your script is read back word-for-word."}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={dramaMode}
                onClick={() => setDramaMode((v) => !v)}
                title={dramaMode ? "Turn off (word-for-word)" : "Turn on drama"}
                className={`ml-auto inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full px-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${
                  dramaMode ? "bg-primary" : "bg-gray-300 dark:bg-gray-600"
                }`}
              >
                <span
                  className={`pointer-events-none h-5 w-5 rounded-full bg-white shadow-md ring-1 ring-black/10 transition-transform duration-200 ${
                    dramaMode ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {dramaMode ? (
                <>
                  Write it like a screenplay. Put{" "}
                  <strong>spoken dialogue in &ldquo;double quotes&rdquo;</strong>{" "}
                  and <strong>performance direction outside</strong> (tone,
                  pacing, breaths, laughs). DramaBox speaks the quotes and acts
                  out the rest — it won&apos;t read the direction aloud. e.g.{" "}
                  <span className="text-foreground">
                    She whispers nervously, &ldquo;Is anyone there?&rdquo;
                  </span>
                </>
              ) : (
                <>
                  Your script is read back{" "}
                  <strong className="text-foreground">exactly as you type it</strong>{" "}
                  — no drama added. Flip <strong>Drama mode</strong> on for an
                  expressive, directed performance.
                </>
              )}
            </p>
          </div>

          {/* Examples */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] uppercase tracking-wide text-muted-foreground">
              Try:
            </span>
            {EXAMPLES.map((ex) => (
              <Button
                key={ex.title}
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => {
                  // Examples use the screenplay format — turn Drama mode on.
                  setPrompt(ex.text);
                  setDramaMode(true);
                }}
              >
                <Wand2 className="h-3 w-3" />
                {ex.title}
              </Button>
            ))}
          </div>

          {/* Prompt */}
          <div className="space-y-2">
            <Label className="text-xs uppercase tracking-wide text-muted-foreground">
              Script
            </Label>
            <Textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={'A weary detective mutters, "It was always you."'}
              className="min-h-[140px] text-sm leading-relaxed"
            />
            <p className="text-[11px] text-muted-foreground">
              {prompt.length} / 5000 characters
            </p>
            <PauseHint system="dramabox" />
          </div>

          {/* Reference audio (optional) */}
          <div className="space-y-2">
            <Label className="text-xs uppercase tracking-wide text-muted-foreground">
              Voice reference{" "}
              <span className="normal-case text-muted-foreground/70">
                — optional, ~10s clip to clone a timbre
              </span>
            </Label>
            {refFile ? (
              <div className="flex items-center gap-2 rounded-lg border border-border bg-card/60 px-3 py-2 text-sm">
                <span className="flex-1 truncate">{refFile.name}</span>
                <button
                  onClick={() => setRefFile(null)}
                  className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  title="Remove reference"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="h-3.5 w-3.5" />
                Upload reference audio
              </Button>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                setRefFile(e.target.files?.[0] || null);
                e.target.value = "";
              }}
            />
          </div>

          {/* Controls */}
          <div className="rounded-xl border border-border bg-card/40 p-4 space-y-4">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              <span className="text-sm font-medium">Performance controls</span>
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto h-7 text-xs"
                onClick={() => setCtrl(DEFAULTS)}
              >
                Reset
              </Button>
            </div>

            <CtrlSlider
              label="Guidance (CFG)"
              hint="How strictly it follows the script. Higher = more faithful, less natural."
              value={ctrl.cfg}
              min={1}
              max={10}
              step={0.5}
              onChange={(v) => set("cfg", v)}
            />
            <CtrlSlider
              label="Expressiveness (STG)"
              hint="Dramatic intensity of the delivery."
              value={ctrl.stg}
              min={0}
              max={5}
              step={0.5}
              onChange={(v) => set("stg", v)}
            />
            <CtrlSlider
              label="Breathing"
              hint="Pacing / breathiness multiplier."
              value={ctrl.breathing}
              min={0.8}
              max={2}
              step={0.05}
              onChange={(v) => set("breathing", v)}
            />
            <CtrlSlider
              label="Reference window (s)"
              hint="How many seconds of the reference clip to use for the timbre."
              value={ctrl.refDur}
              min={3}
              max={30}
              step={1}
              onChange={(v) => set("refDur", v)}
              disabled={!refFile}
            />
            <CtrlSlider
              label="Fixed duration (s)"
              hint="Force an output length. 0 = automatic."
              value={ctrl.genDur}
              min={0}
              max={60}
              step={1}
              onChange={(v) => set("genDur", v)}
            />

            <div className="flex items-center gap-3 flex-wrap pt-1">
              <div className="flex items-center gap-2">
                <Label className="text-xs text-muted-foreground">Seed</Label>
                <input
                  type="number"
                  value={ctrl.seed}
                  onChange={(e) =>
                    set("seed", Math.max(0, Math.floor(Number(e.target.value) || 0)))
                  }
                  className="h-8 w-24 rounded-md border border-border bg-background px-2 text-sm tabular-nums"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={ctrl.denoiseRef}
                  onChange={(e) => set("denoiseRef", e.target.checked)}
                  className="h-3.5 w-3.5 accent-primary"
                />
                Denoise reference clip
              </label>
            </div>
          </div>

          {/* Generate */}
          <Button
            size="lg"
            className="w-full gap-2"
            onClick={generate}
            disabled={!prompt.trim() || generating}
          >
            {generating ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                Performing… (ZeroGPU can take 20–60s)
              </>
            ) : (
              <>
                <Clapperboard className="h-5 w-5" />
                Generate
              </>
            )}
          </Button>

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
              <AlertTriangle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
              <p className="text-[12px] text-muted-foreground">{error}</p>
            </div>
          )}

          {audioUrl && (
            <div className="space-y-2">
              <Label className="text-xs uppercase tracking-wide text-muted-foreground">
                Result
              </Label>
              <AudioPlayer src={audioUrl} title={`dramabox-${Date.now()}.wav`} />
            </div>
          )}

          <p className="text-[11px] text-muted-foreground">
            Runs on Resemble AI&apos;s free ZeroGPU Space, which can be busy or
            asleep — if a generation fails, try again in a moment. For heavy use,
            duplicate the Space to paid hardware and set{" "}
            <code>DRAMABOX_SPACE_URL</code> + <code>HF_TOKEN</code>.
          </p>
        </div>
      </div>
    </div>
  );
}

function CtrlSlider({
  label,
  hint,
  value,
  min,
  max,
  step,
  onChange,
  disabled,
}: {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  disabled?: boolean;
}) {
  return (
    <div className={disabled ? "opacity-50" : ""}>
      <div className="flex items-center justify-between mb-1">
        <Label className="text-xs font-medium">{label}</Label>
        <span className="text-xs text-muted-foreground tabular-nums">{value}</span>
      </div>
      <Slider
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={(v) => onChange(Array.isArray(v) ? v[0] : v)}
        disabled={disabled}
      />
      <p className="text-[10px] text-muted-foreground/70 mt-1">{hint}</p>
    </div>
  );
}
