"use client";

import { useQueueStore, type QueueJob } from "@/lib/queue-store";
import { getHistoryAudioUrl } from "@/lib/idb";
import { AudioPlayer } from "./audio-player";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Loader2,
  X,
  Ban,
  Trash2,
  RefreshCw,
  Clock,
  CheckCircle2,
  AlertCircle,
  ListOrdered,
  Download,
  Copy,
  Layers,
  ChevronRight,
  ChevronDown,
  Play,
  Pause,
} from "lucide-react";
import { toast } from "sonner";
import { useMemo, useState, useEffect } from "react";
import { getVoiceDisplayInfo } from "@/lib/voice-names";
import { makeDownloadName } from "@/lib/download-name";
import { SaveToServerButton } from "@/components/save-to-server-button";

function formatClock(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

/**
 * Format an ISO timestamp as a short, readable local date-time
 * (e.g. "May 29, 2:34 PM"). "" for missing/invalid values.
 */
function formatCreatedAt(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function estimatedDurationSeconds(text: string): number {
  const raw = text.length * 0.4 + 5;
  return Math.max(10, Math.min(120, raw));
}

/** Thin progress indicator for a job/batch that's actively generating. */
function ProcessingProgress({
  startedAt,
  text,
}: {
  startedAt: string | null;
  text: string;
}) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!startedAt) return;
    const start = new Date(startedAt).getTime();
    const update = () => setElapsed((Date.now() - start) / 1000);
    update();
    const timer = setInterval(update, 250);
    return () => clearInterval(timer);
  }, [startedAt]);

  if (!startedAt) return null;

  const estimated = estimatedDurationSeconds(text);
  const progress = Math.min(0.95, elapsed / estimated);
  const percent = Math.floor(progress * 100);
  const remaining = Math.max(0, estimated - elapsed);

  return (
    <div className="mt-2 space-y-1">
      <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
        <div
          className="h-full bg-blue-400 transition-[width] duration-200 ease-linear"
          style={{ width: `${percent}%` }}
        />
      </div>
      <div className="flex items-center justify-between text-[10px] text-muted-foreground tabular-nums">
        <span>{formatClock(elapsed)} elapsed</span>
        <span>{percent}%</span>
        <span>~{formatClock(remaining)} left</span>
      </div>
    </div>
  );
}

/**
 * Resolve a history item's audio blob from IndexedDB into an object URL,
 * revoked on unmount.
 */
function useAudioObjectUrl(historyId: string | null) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!historyId) {
      setUrl(null);
      return;
    }
    let cancelled = false;
    let createdUrl: string | null = null;
    getHistoryAudioUrl(historyId).then((u) => {
      if (cancelled) {
        if (u) URL.revokeObjectURL(u);
        return;
      }
      createdUrl = u;
      setUrl(u);
    });
    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [historyId]);

  return url;
}

/** Player + download for a finished audio (single job or merged batch). */
function FinalAudio({
  historyId,
  downloadName,
}: {
  historyId: string | null;
  downloadName: string;
}) {
  const url = useAudioObjectUrl(historyId);
  if (!url) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <div className="min-w-[180px] flex-1">
        <AudioPlayer src={url} compact />
      </div>
      <Button
        variant="outline"
        size="sm"
        className="h-8 gap-1.5 shrink-0"
        onClick={() => {
          const a = document.createElement("a");
          a.href = url;
          a.download = downloadName;
          a.click();
        }}
      >
        <Download className="h-3.5 w-3.5" />
        Download
      </Button>
      <SaveToServerButton historyId={historyId} />
    </div>
  );
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("Text copied to clipboard");
  } catch {
    toast.error("Couldn't copy — browser blocked clipboard access");
  }
}

// ---------------------------------------------------------------------------
// Entry model — one row per *generation*, not per segment.
//   - "single": a one-shot TTS (short text, no batch).
//   - "batch":  a multi-voice script OR a long text split into chunks; all of
//               its segments collapse into ONE row whose audio is the final
//               merged file. Individual segments are never shown here.
// ---------------------------------------------------------------------------
type EntryStatus = "processing" | "pending" | "completed" | "failed";

interface SingleEntry {
  kind: "single";
  key: string;
  createdAtMs: number;
  job: QueueJob;
}
interface BatchEntry {
  kind: "batch";
  key: string; // batch_id
  createdAtMs: number;
  title: string;
  size: number;
  completedCount: number;
  failedCount: number;
  processingCount: number;
  pendingCount: number;
  mergedHistoryId: string | null;
  status: EntryStatus;
  startedAt: string | null;
  previewText: string;
  /** Child segment jobs, ordered — shown nested when the row is expanded. */
  segments: QueueJob[];
}
type Entry = SingleEntry | BatchEntry;

function buildEntries(
  jobs: QueueJob[],
  batchResults: Record<string, { mergedHistoryId: string; completedAt: string; segmentCount: number }>,
): Entry[] {
  const entries: Entry[] = [];

  // Singles (no batch_id) — each is its own final audio.
  for (const j of jobs) {
    if (j.batch_id) continue;
    entries.push({
      kind: "single",
      key: j.id,
      createdAtMs: Date.parse(j.created_at) || 0,
      job: j,
    });
  }

  // Batches — collapse every segment into a single row.
  const grouped = new Map<string, QueueJob[]>();
  for (const j of jobs) {
    if (!j.batch_id) continue;
    const arr = grouped.get(j.batch_id) || [];
    arr.push(j);
    grouped.set(j.batch_id, arr);
  }
  for (const [batchId, segs] of grouped) {
    const size = segs[0]?.batch_size || segs.length;
    const completedCount = segs.filter((s) => s.status === "completed").length;
    const failedCount = segs.filter((s) => s.status === "failed").length;
    const processingCount = segs.filter((s) => s.status === "processing").length;
    const pendingCount = segs.filter((s) => s.status === "pending").length;
    const merged = batchResults[batchId]?.mergedHistoryId ?? null;
    // Batch created time = when it was queued = earliest segment created_at.
    const createdAtMs = Math.min(
      ...segs.map((s) => Date.parse(s.created_at) || Number.POSITIVE_INFINITY),
    );
    const startedAt =
      segs.find((s) => s.status === "processing")?.started_at ?? null;

    let status: EntryStatus;
    if (merged) status = "completed";
    else if (processingCount > 0 || pendingCount > 0) status = "processing";
    else if (failedCount > 0) status = "failed";
    else status = "processing"; // all done, merging in progress

    const ordered = segs
      .slice()
      .sort((a, b) => (a.batch_order ?? 0) - (b.batch_order ?? 0));

    entries.push({
      kind: "batch",
      key: batchId,
      createdAtMs: isFinite(createdAtMs) ? createdAtMs : 0,
      title: segs[0]?.batch_title?.trim() || "Multi-voice audio",
      size,
      completedCount,
      failedCount,
      processingCount,
      pendingCount,
      mergedHistoryId: merged,
      status,
      startedAt,
      previewText: ordered
        .map((s) => `${s.character ? s.character + ": " : ""}${s.text}`)
        .join("  "),
      segments: ordered,
    });
  }

  // Newest first.
  entries.sort((a, b) => b.createdAtMs - a.createdAtMs);
  return entries;
}

function StatusIcon({ status }: { status: EntryStatus }) {
  if (status === "pending") return <Clock className="h-4 w-4 text-muted-foreground" />;
  if (status === "processing") return <Loader2 className="h-4 w-4 text-blue-400 animate-spin" />;
  if (status === "completed") return <CheckCircle2 className="h-4 w-4 text-green-400" />;
  return <AlertCircle className="h-4 w-4 text-destructive" />;
}

/** Full, wrapped, scrollable, copyable error — no truncation. */
function ErrorBlock({ message }: { message: string }) {
  return (
    <div className="mt-1.5 rounded-md border border-destructive/30 bg-destructive/5 p-2">
      <div className="flex items-start gap-1.5">
        <p className="flex-1 max-h-32 overflow-y-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-snug text-destructive/90">
          {message}
        </p>
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6 shrink-0 text-destructive/70 hover:text-destructive"
          onClick={() => copyText(message)}
          title="Copy error"
        >
          <Copy className="h-3 w-3" />
        </Button>
      </div>
    </div>
  );
}

/** A single batch segment, rendered nested under its parent (tree view). Has
 * play (no download — the merged file is the only download) + full error. */
function SegmentChild({
  job,
  index,
  onRetry,
}: {
  job: QueueJob;
  index: number;
  onRetry: () => void;
}) {
  const url = useAudioObjectUrl(
    job.status === "completed" ? job.history_id : null,
  );
  const [playing, setPlaying] = useState(false);
  const audioId = `seg-audio-${job.id}`;
  const voiceName =
    getVoiceDisplayInfo(job.voice_name)?.displayName || job.voice_name;

  const togglePlay = () => {
    const el = document.getElementById(audioId) as HTMLAudioElement | null;
    if (!el) return;
    if (playing) el.pause();
    else {
      document
        .querySelectorAll<HTMLAudioElement>("audio[data-queue-seg]")
        .forEach((a) => a !== el && a.pause());
      el.play().catch(() => {});
    }
  };

  return (
    <div className="flex items-start gap-2 py-1.5 pl-2">
      <span className="mt-0.5">
        <StatusIcon status={job.status} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[11px] font-medium text-foreground/80">
            {job.character || `Segment ${index + 1}`}
          </span>
          <Badge variant="outline" className="text-[9px] px-1 py-0 leading-normal">
            {voiceName}
          </Badge>
          {job.status === "completed" && url && (
            <button
              type="button"
              onClick={togglePlay}
              className="flex h-5 w-5 items-center justify-center rounded-full bg-green-500/20 text-green-400 hover:bg-green-500/30"
              aria-label={playing ? "Pause" : "Play"}
            >
              {playing ? (
                <Pause className="h-2.5 w-2.5" fill="currentColor" />
              ) : (
                <Play className="h-2.5 w-2.5 ml-0.5" fill="currentColor" />
              )}
              <audio
                id={audioId}
                data-queue-seg=""
                src={url}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={() => setPlaying(false)}
                className="hidden"
              />
            </button>
          )}
        </div>
        <p className="mt-0.5 text-[11px] text-muted-foreground line-clamp-2 leading-snug">
          {job.text}
        </p>
        {job.status === "failed" && job.error && (
          <div className="flex items-start gap-1.5">
            <div className="flex-1">
              <ErrorBlock message={job.error} />
            </div>
          </div>
        )}
      </div>
      {job.status === "failed" && (
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6 shrink-0"
          onClick={onRetry}
          title="Retry this segment"
        >
          <RefreshCw className="h-3 w-3" />
        </Button>
      )}
    </div>
  );
}

function SingleRow({
  entry,
  onRemove,
  onRetry,
  onCancel,
}: {
  entry: SingleEntry;
  onRemove: () => void;
  onRetry: () => void;
  onCancel: () => void;
}) {
  const job = entry.job;
  const voiceName =
    getVoiceDisplayInfo(job.voice_name)?.displayName ||
    getVoiceDisplayInfo(job.voice_id || "")?.displayName ||
    job.voice_name;

  return (
    <div className="flex items-start gap-3 p-3 rounded-lg border bg-card">
      <div className="mt-0.5">
        <StatusIcon status={job.status} />
      </div>
      <div className="flex-1 min-w-0 space-y-1.5">
        <p className="text-sm line-clamp-2">{job.text}</p>
        <div className="flex items-center gap-2 flex-wrap">
          <Badge variant="outline" className="text-[10px] px-1.5 py-0">
            {voiceName}
          </Badge>
          <Badge variant="outline" className="text-[10px] px-1.5 py-0 uppercase">
            {job.format}
          </Badge>
          {formatCreatedAt(job.created_at) && (
            <span
              className="inline-flex items-center gap-1 text-[10px] text-muted-foreground tabular-nums"
              title={`Created ${new Date(job.created_at).toLocaleString()}`}
            >
              <Clock className="h-2.5 w-2.5" />
              {formatCreatedAt(job.created_at)}
            </span>
          )}
        </div>

        {job.status === "processing" && (
          <ProcessingProgress startedAt={job.started_at} text={job.text} />
        )}

        {/* A pending job that has already burned an attempt is waiting out a
            backoff, not sitting idle. Say so, or it looks like a stall. */}
        {job.status === "pending" && (job.attempts ?? 0) > 0 && (
          <p className="text-[11px] text-amber-600 dark:text-amber-400">
            Attempt {job.attempts} didn&apos;t go through — retrying automatically…
          </p>
        )}

        {job.status === "failed" && job.error && (
          <ErrorBlock message={job.error} />
        )}

        {job.status === "completed" && (
          <FinalAudio
            historyId={job.history_id}
            downloadName={makeDownloadName(
              job.text,
              job.format,
              job.completed_at || undefined,
            )}
          />
        )}
      </div>

      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-muted-foreground hover:text-foreground"
          onClick={() => copyText(job.text)}
          title="Copy text"
        >
          <Copy className="h-3.5 w-3.5" />
        </Button>
        {job.status === "processing" && (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs text-destructive hover:text-destructive hover:bg-destructive/10"
            onClick={onCancel}
            title="Cancel this generation"
          >
            <Ban className="h-3.5 w-3.5" />
            Cancel
          </Button>
        )}
        {job.status === "failed" && (
          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={onRetry} title="Retry">
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        )}
        {(job.status === "pending" || job.status === "completed" || job.status === "failed") && (
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-muted-foreground hover:text-destructive"
            onClick={onRemove}
            title="Remove"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>
    </div>
  );
}

function BatchRow({
  entry,
  onRemove,
  onRetrySegment,
  onCancel,
}: {
  entry: BatchEntry;
  onRemove: () => void;
  onRetrySegment: (jobId: string) => void;
  onCancel: () => void;
}) {
  const isMerged = entry.status === "completed" && !!entry.mergedHistoryId;
  const done = entry.completedCount + entry.failedCount;
  // Auto-expand the tree while running or when something failed, so the user
  // immediately sees per-segment status / errors. Collapsed once merged.
  const [expanded, setExpanded] = useState(
    entry.status === "failed" || entry.status === "processing",
  );

  return (
    <div className="rounded-lg border bg-card">
      {/* Master (merged) generation header */}
      <div className="flex items-start gap-2 p-3">
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          className="mt-0.5 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          title={expanded ? "Collapse segments" : "Show segments"}
        >
          {expanded ? (
            <ChevronDown className="h-4 w-4" />
          ) : (
            <ChevronRight className="h-4 w-4" />
          )}
        </button>
        <span className="mt-0.5">
          <StatusIcon status={entry.status} />
        </span>
        <div className="flex-1 min-w-0 space-y-1.5">
          <div className="flex items-center gap-1.5">
            <Layers className="h-3.5 w-3.5 text-primary/70 shrink-0" />
            <p className="text-sm font-medium truncate">{entry.title}</p>
          </div>
          <p className="text-[11px] text-muted-foreground line-clamp-1">
            {entry.previewText}
          </p>
          <div className="flex items-center gap-2 flex-wrap">
            <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
              {entry.size} segments
            </Badge>
            {formatCreatedAt(new Date(entry.createdAtMs).toISOString()) && (
              <span
                className="inline-flex items-center gap-1 text-[10px] text-muted-foreground tabular-nums"
                title={`Created ${new Date(entry.createdAtMs).toLocaleString()}`}
              >
                <Clock className="h-2.5 w-2.5" />
                {formatCreatedAt(new Date(entry.createdAtMs).toISOString())}
              </span>
            )}
            {entry.status === "failed" && (
              <span className="text-[11px] text-destructive">
                {entry.failedCount} of {entry.size} failed — expand to retry
              </span>
            )}
          </div>

          {/* In-progress: combine progress, no download yet */}
          {entry.status === "processing" && !isMerged && (
            <div className="mt-2 space-y-1">
              <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-blue-400 transition-[width] duration-300"
                  style={{ width: `${Math.round((done / entry.size) * 100)}%` }}
                />
              </div>
              <p className="text-[10px] text-muted-foreground">
                {done >= entry.size
                  ? "Combining all segments into one file…"
                  : `Generating segment ${Math.min(done + 1, entry.size)} of ${entry.size}…`}
              </p>
            </div>
          )}

          {/* Final merged audio — the ONLY download for the whole batch */}
          {isMerged && (
            <FinalAudio
              historyId={entry.mergedHistoryId}
              downloadName={`${entry.title}.wav`}
            />
          )}
        </div>

        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            onClick={() => copyText(entry.previewText)}
            title="Copy script"
          >
            <Copy className="h-3.5 w-3.5" />
          </Button>
          {entry.status === "processing" && !isMerged && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-xs text-destructive hover:text-destructive hover:bg-destructive/10"
              onClick={onCancel}
              title="Cancel this generation"
            >
              <Ban className="h-3.5 w-3.5" />
              Cancel
            </Button>
          )}
          {(isMerged || entry.status === "failed") && (
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-destructive"
              onClick={onRemove}
              title="Remove"
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>

      {/* Nested segment tree */}
      {expanded && (
        <div className="ml-7 border-l border-border/60 pl-1 pr-2 pb-2">
          {entry.segments.map((seg, i) => (
            <SegmentChild
              key={seg.id}
              job={seg}
              index={i}
              onRetry={() => onRetrySegment(seg.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function QueuePanel() {
  const jobs = useQueueStore((s) => s.jobs);
  const batchResults = useQueueStore((s) => s.batchResults);
  const removeJob = useQueueStore((s) => s.removeJob);
  const clearCompleted = useQueueStore((s) => s.clearCompleted);
  const retryJob = useQueueStore((s) => s.retryJob);
  const clearBatch = useQueueStore((s) => s.clearBatch);
  const cancelJob = useQueueStore((s) => s.cancelJob);
  const cancelBatch = useQueueStore((s) => s.cancelBatch);
  const clearAll = useQueueStore((s) => s.clearAll);

  const entries = useMemo(
    () => buildEntries(jobs, batchResults),
    [jobs, batchResults],
  );

  const activeCount = jobs.filter(
    (j) => j.status === "pending" || j.status === "processing",
  ).length;

  const hasClearable = entries.some(
    (e) =>
      (e.kind === "single" &&
        (e.job.status === "completed" || e.job.status === "failed")) ||
      (e.kind === "batch" && (!!e.mergedHistoryId || e.status === "failed")),
  );

  if (jobs.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 px-4 text-center">
        <ListOrdered className="h-8 w-8 text-muted-foreground/30 mb-3" />
        <p className="text-sm text-muted-foreground">No generations yet</p>
        <p className="text-xs text-muted-foreground/50 mt-1">
          Create your first one from the editor
        </p>
      </div>
    );
  }

  const handleClear = () => {
    // Drop completed/failed singles and merged/failed batches.
    clearCompleted();
    for (const e of entries) {
      if (e.kind === "batch" && (e.mergedHistoryId || e.status === "failed")) {
        clearBatch(e.key);
      }
    }
    toast.success("Cleared finished audio");
  };

  const handleClearAll = () => {
    // Nuke everything, aborting anything still generating. Saved audio lives in
    // IndexedDB history, so this only clears the queue list, not your library.
    if (
      activeCount > 0 &&
      !window.confirm(
        "Stop and clear ALL generations, including any still in progress?",
      )
    ) {
      return;
    }
    clearAll();
    toast.success("Cleared all generations");
  };

  return (
    <div className="space-y-2 p-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ListOrdered className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm font-medium">Generations</span>
          {activeCount > 0 && (
            <Badge variant="secondary" className="text-xs px-1.5 py-0 gap-1">
              <Loader2 className="h-3 w-3 animate-spin" />
              {activeCount} generating
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-1">
          {hasClearable && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-xs text-muted-foreground"
              onClick={handleClear}
            >
              <Trash2 className="h-3 w-3 mr-1" />
              Clear finished
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs text-muted-foreground hover:text-destructive"
            onClick={handleClearAll}
            title="Stop and remove every generation"
          >
            <Trash2 className="h-3 w-3 mr-1" />
            Clear all
          </Button>
        </div>
      </div>

      {/* One row per generation — final audios only, newest first. */}
      {entries.map((entry) =>
        entry.kind === "single" ? (
          <SingleRow
            key={entry.key}
            entry={entry}
            onRemove={() => removeJob(entry.job.id)}
            onRetry={() => {
              retryJob(entry.job.id);
              toast.success("Re-queued for generation");
            }}
            onCancel={() => {
              cancelJob(entry.job.id);
              toast.success("Generation canceled");
            }}
          />
        ) : (
          <BatchRow
            key={entry.key}
            entry={entry}
            onRemove={() => clearBatch(entry.key)}
            onRetrySegment={(jobId) => {
              retryJob(jobId);
              toast.success("Re-queued segment for generation");
            }}
            onCancel={() => {
              cancelBatch(entry.key);
              toast.success("Generation canceled");
            }}
          />
        ),
      )}
    </div>
  );
}
