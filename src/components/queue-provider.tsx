"use client";

import { useEffect, useRef } from "react";
import { useQueueStore, type QueueJob } from "@/lib/queue-store";
import {
  addHistoryItem,
  deleteHistoryItem,
  getHistoryAudioUrl,
  getHistoryItem,
} from "@/lib/idb";
import { concatAudioBlobs } from "@/lib/wav-concat";
import { makeDownloadName } from "@/lib/download-name";
import { uuid } from "@/lib/uuid";
import { toast } from "sonner";

/**
 * Drives the client-side queue:
 *   - resets stale "processing" jobs from a previous tab close on mount
 *   - kicks `processNext()` whenever the jobs list changes and there's a
 *     pending job with nothing in flight
 *   - fires Sonner toast + Browser Notification on completion / failure
 */
export function QueueProvider() {
  const jobs = useQueueStore((s) => s.jobs);
  const processing = useQueueStore((s) => s.processing);
  const processNext = useQueueStore((s) => s.processNext);
  const resetStaleProcessing = useQueueStore((s) => s.resetStaleProcessing);
  const prevJobsRef = useRef<QueueJob[]>([]);
  /** Track batch_ids that have already been concatenated to avoid re-doing work */
  const concatenatedBatchesRef = useRef<Set<string>>(new Set());
  /** Batches we've already warned about so the toast doesn't re-fire on every render */
  const warnedBatchesRef = useRef<Set<string>>(new Set());

  // Mount-only setup: reset stale + ask for notification permission
  useEffect(() => {
    resetStaleProcessing();
    if (
      typeof Notification !== "undefined" &&
      Notification.permission === "default"
    ) {
      Notification.requestPermission().catch(() => {});
    }
  }, [resetStaleProcessing]);

  // Whenever jobs change, try to start the next one (the store guards against double-start)
  useEffect(() => {
    if (processing) return;
    const pending = jobs.filter((j) => j.status === "pending");
    if (pending.length === 0) return;

    const now = Date.now();
    const anyDue = pending.some(
      (j) => !j.retry_at || Date.parse(j.retry_at) <= now
    );
    if (anyDue) {
      processNext();
      return;
    }

    // Everything pending is serving a retry backoff. Nothing will change the
    // jobs array while we wait, so schedule our own wake-up for the moment the
    // earliest one comes due — otherwise the queue would stall silently.
    const earliest = Math.min(
      ...pending.map((j) => Date.parse(j.retry_at as string))
    );
    if (!isFinite(earliest)) return;
    const timer = setTimeout(
      () => processNext(),
      Math.max(250, earliest - now + 50)
    );
    return () => clearTimeout(timer);
  }, [jobs, processing, processNext]);

  // Detect transitions and fire notifications
  useEffect(() => {
    const prev = prevJobsRef.current;

    for (const job of jobs) {
      const before = prev.find((j) => j.id === job.id);
      if (!before) continue;

      if (before.status !== "completed" && job.status === "completed") {
        // Toast with download action backed by IndexedDB blob
        toast.success("Audio ready", {
          description: `"${job.text.slice(0, 60)}${job.text.length > 60 ? "..." : ""}"`,
          duration: 10000,
          action: job.history_id
            ? {
                label: "Download",
                onClick: async () => {
                  const url = await getHistoryAudioUrl(job.history_id!);
                  if (!url) return;
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = makeDownloadName(job.text, job.format, job.completed_at || undefined);
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(url), 60_000);
                },
              }
            : undefined,
        });

        // Browser notification if tab is hidden
        if (
          typeof document !== "undefined" &&
          document.hidden &&
          typeof Notification !== "undefined" &&
          Notification.permission === "granted"
        ) {
          try {
            new Notification("Audio Ready!", {
              body: `"${job.text.slice(0, 80)}${job.text.length > 80 ? "..." : ""}" is ready to play`,
              icon: "/favicon.ico",
            });
          } catch {}
        }
      }

      if (before.status !== "failed" && job.status === "failed") {
        toast.error("Generation failed", {
          description: job.error || "Unknown error",
          duration: 8000,
        });
      }
    }

    prevJobsRef.current = jobs;
  }, [jobs]);

  // Watch for batches that have just finished (all jobs completed) and
  // concatenate their audio into a single history entry.
  useEffect(() => {
    // Group jobs by batch_id
    const batches = new Map<string, QueueJob[]>();
    for (const job of jobs) {
      if (!job.batch_id) continue;
      const list = batches.get(job.batch_id) || [];
      list.push(job);
      batches.set(job.batch_id, list);
    }

    // Grab the persisted results once — batches already concatenated in a
    // previous session should NOT re-fire the "Multi-voice audio ready" toast
    // on page refresh. This was the bug the user saw: every reload of
    // /omnivoice (or /) surfaced a stale notification they couldn't dismiss.
    const batchResults = useQueueStore.getState().batchResults;

    for (const [batchId, batchJobs] of batches) {
      if (concatenatedBatchesRef.current.has(batchId)) continue;

      // Previously-completed in another session — register it as seen so we
      // never fire the toast or try to re-concat, but don't do anything else.
      if (batchResults[batchId]) {
        concatenatedBatchesRef.current.add(batchId);
        continue;
      }

      const size = batchJobs[0]?.batch_size || batchJobs.length;
      const allDone =
        batchJobs.length === size &&
        batchJobs.every((j) => j.status === "completed" && j.history_id);

      if (!allDone) {
        // A batch that has stopped moving but never completed is the failure
        // the user actually feels: the combined file never appears, and the
        // only audio left behind is a handful of disconnected segments that
        // don't match the text they typed. Auto-retry has already been spent
        // by this point, so surface it loudly with a one-click recovery
        // instead of failing silently.
        const settled = batchJobs.every(
          (j) => j.status === "completed" || j.status === "failed"
        );
        const failed = batchJobs.filter((j) => j.status === "failed");
        const missing = size - batchJobs.length;
        if (settled && failed.length > 0 && !warnedBatchesRef.current.has(batchId)) {
          warnedBatchesRef.current.add(batchId);
          toast.error(
            `${failed.length} of ${size} segments failed — combined audio not created`,
            {
              description:
                "The finished segments alone won't match your full text. Retry the failed segments to complete the file.",
              duration: 30000,
              action: {
                label: "Retry failed",
                onClick: () => {
                  warnedBatchesRef.current.delete(batchId);
                  useQueueStore.getState().retryBatchFailures(batchId);
                },
              },
            }
          );
        } else if (settled && missing > 0 && !warnedBatchesRef.current.has(batchId)) {
          // Some segments were purged from the queue entirely (old builds
          // dropped them after 30 minutes) — the batch can never merge.
          warnedBatchesRef.current.add(batchId);
          toast.error(`Incomplete batch — ${missing} segment(s) are missing`, {
            description:
              "This batch can no longer be combined. Re-generate the text to get one complete audio file.",
            duration: 20000,
          });
        }
        continue;
      }

      // Mark as in-progress immediately so concurrent renders don't double-run
      concatenatedBatchesRef.current.add(batchId);

      // Sort by batch_order
      const ordered = [...batchJobs].sort(
        (a, b) => (a.batch_order ?? 0) - (b.batch_order ?? 0)
      );

      (async () => {
        try {
          // Load each segment's blob from IDB
          const blobs: Blob[] = [];
          for (const j of ordered) {
            if (!j.history_id) continue;
            const item = await getHistoryItem(j.history_id);
            if (item?.blob) blobs.push(item.blob);
          }
          if (blobs.length === 0) return;

          // Respect the per-batch normalize flag so users can opt out of
          // automatic level-matching if they want raw per-character audio.
          const normalize = ordered[0]?.batch_normalize ?? true;
          const combined = await concatAudioBlobs(blobs, {
            gapSeconds: 0.35,
            normalizeVolume: normalize,
          });

          // Build a human-readable preview text
          const combinedText = ordered
            .map((j) => `${j.character ? j.character + ": " : ""}${j.text}`)
            .join("\n");

          // Prefer the title baked in by generateMultiVoice; fall back to the
          // batch id if some old job is missing it.
          const storyTitle = ordered[0]?.batch_title?.trim()
            || `multi-voice-${batchId.slice(0, 8)}`;

          const newId = uuid();
          await addHistoryItem({
            id: newId,
            text: combinedText.slice(0, 500),
            voice_id: null,
            voice_name: storyTitle,
            format: "wav",
            settings: null,
            created_at: new Date().toISOString(),
            blob: combined,
          });

          // The per-segment entries have served their purpose (they were only
          // ever storage for the merge). Leaving them in History is actively
          // misleading: a long story shows up as N near-identical rows plus the
          // real combined file, and playing one of the fragments sounds like
          // the app generated something other than the text that was typed.
          // Now that the combined file is safely written, drop the pieces.
          await Promise.all(
            ordered
              .map((j) => j.history_id)
              .filter((id): id is string => Boolean(id))
              .map((id) => deleteHistoryItem(id).catch(() => {}))
          );

          // Record the merged history id so the pipeline view can offer download
          useQueueStore.getState().setBatchResult(batchId, {
            mergedHistoryId: newId,
            completedAt: new Date().toISOString(),
            segmentCount: ordered.length,
          });

          toast.success("Multi-voice audio ready", {
            description: `${ordered.length} segments combined into one file`,
            duration: 12000,
            action: {
              label: "Download",
              onClick: async () => {
                const url = await getHistoryAudioUrl(newId);
                if (!url) return;
                const a = document.createElement("a");
                a.href = url;
                a.download = `${storyTitle}.wav`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 60_000);
              },
            },
          });
        } catch (err) {
          console.error("Batch concat failed:", err);
          toast.error("Failed to combine multi-voice audio", {
            description:
              err instanceof Error ? err.message : "Unknown error",
          });
          // Allow a future retry by removing from the seen set
          concatenatedBatchesRef.current.delete(batchId);
        }
      })();
    }
  }, [jobs]);

  return null;
}
