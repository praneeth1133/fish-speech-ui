/**
 * Browser-only TTS queue.
 *
 * The old version polled a SQLite-backed `/api/queue` endpoint every 3s. With
 * Vercel deployment we can't run a stateful queue server-side, so the queue
 * lives entirely in the browser:
 *   - state persisted to localStorage via Zustand `persist` middleware
 *   - audio blobs (large) live in IndexedDB via lib/idb.ts, NOT in localStorage
 *   - one job processed at a time via `processNext()`, kicked off by
 *     queue-provider.tsx whenever the store updates
 */
"use client";

import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { addHistoryItem } from "@/lib/idb";
import { uuid } from "@/lib/uuid";

/**
 * Which TTS engine to route this job through.
 * - "fish-speech": /api/tts (Fish Speech S2 Pro, multilingual)
 * - "indic-parler": /api/v1/telugu/tts (Indic Parler-TTS, Telugu-only)
 * - "elevenlabs": /api/v1/elevenlabs/tts (real ElevenLabs cloud voices, el-*)
 * Kept in sync with EngineId in tts-settings-store but declared here so the
 * queue has no dependency on the settings store.
 */
export type JobEngine = "fish-speech" | "indic-parler" | "elevenlabs";

export interface QueueJob {
  id: string;
  text: string;
  voice_id: string | null;
  voice_name: string;
  format: string;
  /** Engine the job runs on. Defaults to "fish-speech" for back-compat with
   * jobs persisted before this field existed. */
  engine: JobEngine;
  /** JSON-stringified params used to recreate the request on retry */
  settings: string | null;
  status: "pending" | "processing" | "completed" | "failed";
  error: string | null;
  /** id of the persisted history item once completed */
  history_id: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  /** Optional batch id for multi-voice scripts. All segments of the same script
   * share the same batch_id so the UI can group them and auto-concat when done. */
  batch_id: string | null;
  /** Position of this job within its batch (0-indexed). Null when not in a batch. */
  batch_order: number | null;
  /** Total number of jobs in the batch. Null when not in a batch. */
  batch_size: number | null;
  /** Character label for this segment (e.g., "Alice", "Narrator"). */
  character: string | null;
  /** Optional story title — derived from the first few words of the script.
   * Used as the default download filename for the merged audio. */
  batch_title: string | null;
  /** When true, merged audio applies RMS normalization across segments so
   * characters speak at comparable loudness. */
  batch_normalize: boolean;
  /** How many times this job has been attempted. Transient failures (tunnel
   * blip, GPU busy, gateway timeout) are retried automatically up to
   * MAX_ATTEMPTS before the job is finally marked "failed". */
  attempts: number;
  /** When set, this pending job is waiting out a retry backoff and must not be
   * picked up until the timestamp has passed. */
  retry_at: string | null;
}

/** Attempts per job before we give up and surface a hard failure. */
export const MAX_ATTEMPTS = 3;

/**
 * Is this error worth retrying?
 *
 * Timeouts, network drops and 5xx/gateway errors are transient — the GPU was
 * busy behind the server's TTS lock, or the tunnel hiccuped. A 4xx (bad text,
 * unknown reference) will fail identically forever, so we don't burn time on it.
 */
function isRetryable(message: string): boolean {
  const m = message.toLowerCase();
  if (m.includes("canceled by user")) return false;
  return (
    m.includes("timed out") ||
    m.includes("timeout") ||
    m.includes("could not reach") ||
    m.includes("failed to fetch") ||
    m.includes("network") ||
    m.includes("empty audio") ||
    m.includes("tunnel") ||
    m.includes("html error page") ||
    /\bhttp 5\d\d\b/.test(m) ||
    m.includes("502") ||
    m.includes("503") ||
    m.includes("504")
  );
}

export interface AddJobParams {
  text: string;
  voice_id?: string;
  voice_name?: string;
  format?: string;
  /** Engine to run this job on. Defaults to "fish-speech". */
  engine?: JobEngine;
  temperature?: number;
  top_p?: number;
  repetition_penalty?: number;
  max_new_tokens?: number;
  chunk_length?: number;
  seed?: number;
  normalize?: boolean;
  batch_id?: string;
  batch_order?: number;
  batch_size?: number;
  character?: string;
  batch_title?: string;
  batch_normalize?: boolean;
}

export interface BatchResult {
  /** IndexedDB history id of the merged WAV */
  mergedHistoryId: string;
  /** ISO timestamp when the merge completed */
  completedAt: string;
  /** Number of segments that were merged */
  segmentCount: number;
}

interface QueueState {
  jobs: QueueJob[];
  /** True while a fetch to /api/tts is in flight. Single-job-at-a-time. */
  processing: boolean;
  /** Bumped after each job change so consumers can react. */
  version: number;
  /** Merged-audio result per batch_id. Populated by queue-provider after concat. */
  batchResults: Record<string, BatchResult>;

  addJob: (params: AddJobParams) => QueueJob;
  removeJob: (id: string) => void;
  clearCompleted: () => void;
  retryJob: (id: string) => void;
  /** Re-queue every failed segment of a batch so the merge can complete. */
  retryBatchFailures: (batchId: string) => void;
  /** Process the next pending job, if nothing else is in flight. */
  processNext: () => Promise<void>;
  /** Reset any "processing" jobs left over from a previous tab close. */
  resetStaleProcessing: () => void;
  /** Record a batch's merged history id so the pipeline view can show Download */
  setBatchResult: (batchId: string, result: BatchResult) => void;
  /** Drop a batch and all of its jobs from the queue */
  clearBatch: (batchId: string) => void;
  /** Cancel a single job — aborts the in-flight request if it's live. */
  cancelJob: (id: string) => void;
  /** Cancel every still-running/queued segment of a batch. */
  cancelBatch: (batchId: string) => void;
  /** Abort anything in flight and empty the entire queue. */
  clearAll: () => void;
}

function genId(): string {
  return uuid();
}

function nowIso(): string {
  return new Date().toISOString();
}

// --- In-flight request tracking (single job at a time) ---------------------
// Lets cancelJob/cancelBatch abort the live fetch. Kept module-level (not in
// the persisted store) because AbortControllers aren't serializable.
let activeController: AbortController | null = null;
let activeJobId: string | null = null;
// Job ids the user explicitly canceled, so processNext's catch reports
// "Canceled by user" instead of the generic timeout/abort message.
const canceledJobIds = new Set<string>();

export const useQueueStore = create<QueueState>()(
  persist(
    (set, get) => ({
      jobs: [],
      processing: false,
      version: 0,
      batchResults: {},

      setBatchResult: (batchId, result) => {
        set((s) => ({
          batchResults: { ...s.batchResults, [batchId]: result },
          version: s.version + 1,
        }));
      },

      clearBatch: (batchId) => {
        set((s) => {
          const { [batchId]: _dropped, ...restResults } = s.batchResults;
          void _dropped;
          return {
            jobs: s.jobs.filter((j) => j.batch_id !== batchId),
            batchResults: restResults,
            version: s.version + 1,
          };
        });
      },

      cancelJob: (id) => {
        const job = get().jobs.find((j) => j.id === id);
        if (!job) return;
        // A batch segment → cancel the whole batch so siblings don't keep going.
        if (job.batch_id) {
          get().cancelBatch(job.batch_id);
          return;
        }
        if (job.status !== "pending" && job.status !== "processing") return;
        canceledJobIds.add(id);
        if (activeJobId === id && activeController) {
          try {
            activeController.abort();
          } catch {
            /* already settled */
          }
        }
        set((s) => ({
          jobs: s.jobs.map((j) =>
            j.id === id
              ? { ...j, status: "failed", error: "Canceled by user", completed_at: nowIso() }
              : j
          ),
          version: s.version + 1,
        }));
      },

      cancelBatch: (batchId) => {
        const targets = get().jobs.filter(
          (j) =>
            j.batch_id === batchId &&
            (j.status === "pending" || j.status === "processing"),
        );
        if (targets.length === 0) return;
        for (const t of targets) {
          canceledJobIds.add(t.id);
          if (activeJobId === t.id && activeController) {
            try {
              activeController.abort();
            } catch {
              /* already settled */
            }
          }
        }
        set((s) => ({
          jobs: s.jobs.map((j) =>
            j.batch_id === batchId &&
            (j.status === "pending" || j.status === "processing")
              ? { ...j, status: "failed", error: "Canceled by user", completed_at: nowIso() }
              : j
          ),
          version: s.version + 1,
        }));
      },

      clearAll: () => {
        if (activeController) {
          try {
            activeController.abort();
          } catch {
            /* already settled */
          }
        }
        activeController = null;
        activeJobId = null;
        canceledJobIds.clear();
        set((s) => ({
          jobs: [],
          batchResults: {},
          processing: false,
          version: s.version + 1,
        }));
      },

      addJob: (params) => {
        const settings = {
          temperature: params.temperature,
          top_p: params.top_p,
          repetition_penalty: params.repetition_penalty,
          max_new_tokens: params.max_new_tokens,
          chunk_length: params.chunk_length,
          seed: params.seed,
          normalize: params.normalize,
        };
        const job: QueueJob = {
          id: genId(),
          text: params.text,
          voice_id: params.voice_id || null,
          voice_name: params.voice_name || "Default",
          format: params.format || "wav",
          engine: params.engine || "fish-speech",
          settings: JSON.stringify(settings),
          status: "pending",
          error: null,
          history_id: null,
          created_at: nowIso(),
          started_at: null,
          completed_at: null,
          batch_id: params.batch_id || null,
          batch_order: params.batch_order ?? null,
          batch_size: params.batch_size ?? null,
          character: params.character || null,
          batch_title: params.batch_title || null,
          batch_normalize: params.batch_normalize ?? true,
          attempts: 0,
          retry_at: null,
        };
        set((s) => ({ jobs: [...s.jobs, job], version: s.version + 1 }));
        return job;
      },

      removeJob: (id) => {
        set((s) => ({
          jobs: s.jobs.filter((j) => j.id !== id),
          version: s.version + 1,
        }));
      },

      clearCompleted: () => {
        set((s) => ({
          jobs: s.jobs.filter((j) => j.status !== "completed" && j.status !== "failed"),
          version: s.version + 1,
        }));
      },

      retryJob: (id) => {
        set((s) => ({
          jobs: s.jobs.map((j) =>
            j.id === id
              ? {
                  ...j,
                  status: "pending",
                  error: null,
                  started_at: null,
                  completed_at: null,
                  history_id: null,
                  attempts: 0,
                  retry_at: null,
                }
              : j
          ),
          version: s.version + 1,
        }));
      },

      retryBatchFailures: (batchId) => {
        set((s) => ({
          jobs: s.jobs.map((j) =>
            j.batch_id === batchId && j.status === "failed"
              ? {
                  ...j,
                  status: "pending",
                  error: null,
                  started_at: null,
                  completed_at: null,
                  history_id: null,
                  attempts: 0,
                  retry_at: null,
                }
              : j
          ),
          version: s.version + 1,
        }));
      },

      resetStaleProcessing: () => {
        // On mount: reconcile the persisted queue state with reality.
        // - Jobs stuck in "processing" from a closed tab → reset to "pending"
        //   so they resume, IF they're still recent (< 30 min).
        // - Very old pending/processing jobs are PURGED from the queue
        //   entirely. They'd otherwise try to re-hit the backend with stale
        //   settings and produce a "fetch failed" toast the user can't stop.
        const STALE_MS = 30 * 60 * 1000; // 30 minutes for a standalone job
        // A long story is split into many segments that generate one-at-a-time
        // at roughly 4x realtime, so a legitimate batch can easily run past the
        // 30-minute solo window. Purging one member of a batch strands the rest
        // forever: the merge step requires every segment, so the user ends up
        // with fragments and no combined file. Give batches a much longer
        // window so they survive a tab reload mid-run.
        const BATCH_STALE_MS = 12 * 60 * 60 * 1000; // 12 hours
        const now = Date.now();
        set((s) => {
          let changed = false;
          const jobs: QueueJob[] = [];
          for (const j of s.jobs) {
            const createdMs = Date.parse(j.created_at);
            const limit = j.batch_id ? BATCH_STALE_MS : STALE_MS;
            const isOld = isFinite(createdMs) && now - createdMs > limit;
            if (isOld && (j.status === "pending" || j.status === "processing")) {
              // Drop stale in-flight jobs so they don't auto-resume
              changed = true;
              continue;
            }
            if (j.status === "processing") {
              changed = true;
              // Resume immediately — a backoff from the previous session is
              // meaningless now.
              jobs.push({ ...j, status: "pending", started_at: null, retry_at: null });
            } else if (j.status === "pending" && j.retry_at) {
              changed = true;
              jobs.push({ ...j, retry_at: null });
            } else {
              jobs.push(j);
            }
          }
          if (!changed) return s;
          return { ...s, jobs, version: s.version + 1 };
        });
      },

      processNext: async () => {
        if (get().processing) return;
        // Skip jobs still serving a retry backoff — queue-provider re-kicks us
        // when the earliest one comes due.
        const nowMs = Date.now();
        const next = get().jobs.find(
          (j) =>
            j.status === "pending" &&
            (!j.retry_at || Date.parse(j.retry_at) <= nowMs)
        );
        if (!next) return;

        // Mark in-flight + processing
        set((s) => ({
          processing: true,
          jobs: s.jobs.map((j) =>
            j.id === next.id
              ? { ...j, status: "processing", started_at: nowIso() }
              : j
          ),
          version: s.version + 1,
        }));

        // Declared out here so the catch below can see it: a 5xx often carries
        // a clean message ("Failed to generate speech") that no text pattern
        // would flag as retryable, but the status code says it's transient.
        let httpStatus = 0;

        try {
          const settings = next.settings ? JSON.parse(next.settings) : {};
          const jobEngine: JobEngine = next.engine || "fish-speech";

          // Pick the right proxy endpoint + body shape per engine. The Telugu
          // API expects `voice` (not `reference_id`) and restricts output
          // format to wav/mp3.
          let endpoint = "/api/tts";
          let body: Record<string, unknown>;
          if (jobEngine === "indic-parler") {
            endpoint = "/api/v1/telugu/tts";
            body = {
              text: next.text,
              format: next.format === "opus" ? "wav" : next.format,
              voice: next.voice_id || undefined,
              temperature: settings.temperature,
              top_p: settings.top_p,
              max_new_tokens: settings.max_new_tokens,
              chunk_length: settings.chunk_length,
            };
          } else if (jobEngine === "elevenlabs") {
            // Real ElevenLabs cloud voice. voice_id holds the el-* ref id;
            // the route maps it to the ElevenLabs voice_id. Output is MP3.
            endpoint = "/api/v1/elevenlabs/tts";
            body = {
              text: next.text,
              voice: next.voice_id || undefined,
              format: "mp3",
            };
          } else {
            body = {
              text: next.text,
              format: next.format,
              ...settings,
            };
            if (next.voice_id) body.reference_id = next.voice_id;
            // Cache the reference-audio encoding on the backend so it's
            // encoded once and reused, instead of re-encoded on every request
            // (Fish reference_loader.load_by_id). For a long story split into
            // many same-voice chunks this skips the VQGAN encode per chunk —
            // faster, and the identical conditioning keeps the voice steadier
            // across chunks. Encoding is deterministic, so there's no quality
            // change vs "off", only the saved recompute. Harmless for the
            // default voice (nothing to cache).
            body.use_memory_cache = "on";
          }

          // Per-job timeout — if the backend tunnel is hung we'd rather see a
          // clear "TTS generation timed out" in the queue row than a request
          // that blocks forever. Matches the /api/tts route's own Vercel
          // maxDuration (300 s via Fluid Compute) + a small buffer so we
          // never abort earlier than the server would.
          const controller = new AbortController();
          activeController = controller;
          activeJobId = next.id;
          const timer = setTimeout(() => controller.abort(), 310_000);
          let res: Response;
          try {
            res = await fetch(endpoint, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
              signal: controller.signal,
            });
          } catch (fetchErr) {
            clearTimeout(timer);
            if ((fetchErr as Error)?.name === "AbortError") {
              throw new Error(
                "TTS generation timed out after 5 minutes — the backend is likely offline or overloaded. Check /api/health and restart your local Fish Speech server if needed."
              );
            }
            throw new Error(
              `Could not reach ${endpoint}: ${
                fetchErr instanceof Error ? fetchErr.message : String(fetchErr)
              }`
            );
          }
          clearTimeout(timer);

          if (!res.ok) {
            httpStatus = res.status;
            let errorMessage = `HTTP ${res.status}`;
            try {
              const errBody = await res.json();
              if (errBody?.error) errorMessage = errBody.error;
            } catch {
              const text = await res.text().catch(() => "");
              // Don't dump raw HTML error pages into the queue UI — they
              // usually mean the proxy layer (ngrok, Vercel) intercepted the
              // request, not our app. Show a cleaner message instead.
              if (text) {
                const looksHtml = /^\s*<!DOCTYPE|^\s*<html/i.test(text);
                errorMessage = looksHtml
                  ? `Backend returned an HTML error page (HTTP ${res.status}). The tunnel or proxy likely timed out or rejected the request.`
                  : text.length > 200
                    ? text.slice(0, 200).trim() + "…"
                    : text;
              }
            }
            throw new Error(errorMessage);
          }

          const blob = await res.blob();
          if (blob.size === 0) {
            throw new Error("Empty audio response from backend");
          }

          // Persist to IndexedDB
          const historyItem = await addHistoryItem({
            id: genId(),
            text: next.text,
            voice_id: next.voice_id,
            voice_name: next.voice_name,
            format: next.format,
            settings: next.settings,
            created_at: nowIso(),
            blob,
          });

          set((s) => ({
            processing: false,
            jobs: s.jobs.map((j) =>
              j.id === next.id
                ? {
                    ...j,
                    status: "completed",
                    history_id: historyItem.id,
                    completed_at: nowIso(),
                  }
                : j
            ),
            version: s.version + 1,
          }));
        } catch (err) {
          // If the user canceled this job, prefer a clear "Canceled" label over
          // the raw abort/timeout error.
          const wasCanceled = canceledJobIds.delete(next.id);
          const message = wasCanceled
            ? "Canceled by user"
            : err instanceof Error
              ? err.message
              : "Unknown error during generation";

          // Auto-retry transient failures. Generation on a single consumer GPU
          // is serialized behind the backend's TTS lock, so a busy moment can
          // push one segment past the gateway timeout while everything is
          // perfectly healthy. Retrying instead of hard-failing is the
          // difference between a long story finishing and the user being left
          // with a half-generated batch that never merges.
          const attempts = (next.attempts ?? 0) + 1;
          const willRetry =
            !wasCanceled &&
            attempts < MAX_ATTEMPTS &&
            (isRetryable(message) || httpStatus >= 500);

          if (willRetry) {
            const backoffMs = attempts === 1 ? 3_000 : 12_000;
            set((s) => ({
              processing: false,
              jobs: s.jobs.map((j) =>
                j.id === next.id
                  ? {
                      ...j,
                      status: "pending",
                      attempts,
                      retry_at: new Date(Date.now() + backoffMs).toISOString(),
                      started_at: null,
                      error: `Attempt ${attempts} of ${MAX_ATTEMPTS} failed (${message}) — retrying…`,
                    }
                  : j
              ),
              version: s.version + 1,
            }));
            return;
          }

          set((s) => ({
            processing: false,
            jobs: s.jobs.map((j) =>
              j.id === next.id
                ? {
                    ...j,
                    status: "failed",
                    attempts,
                    retry_at: null,
                    error:
                      !wasCanceled && attempts > 1
                        ? `${message} (after ${attempts} attempts)`
                        : message,
                    completed_at: nowIso(),
                  }
                : j
            ),
            version: s.version + 1,
          }));
        } finally {
          // Clear in-flight tracking regardless of success/failure/cancel.
          activeController = null;
          activeJobId = null;
        }
      },
    }),
    {
      name: "fish-speech-queue",
      storage: createJSONStorage(() => {
        if (typeof window === "undefined") {
          // SSR — no-op storage
          return {
            getItem: () => null,
            setItem: () => {},
            removeItem: () => {},
          };
        }
        return window.localStorage;
      }),
      partialize: (state) => ({
        jobs: state.jobs,
        batchResults: state.batchResults,
      }),
    }
  )
);
