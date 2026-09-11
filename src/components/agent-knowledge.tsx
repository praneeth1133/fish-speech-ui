"use client";

/**
 * Knowledge panel for the Voice Agent.
 *
 * Lets the user teach the agent live: drop/upload documents (extracted to text
 * in the browser via lib/extract-document) or type a note and press Enter.
 * Each source is POSTed straight to the agent (through the same tunnel as the
 * WebRTC offer) at {agentBase}/api/knowledge, where it's injected into Claude's
 * system prompt — updating any in-progress call on its next reply.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Upload,
  FileText,
  StickyNote,
  X,
  Trash2,
  Loader2,
  Radio,
  AlertCircle,
  CornerDownLeft,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { extractDocumentText } from "@/lib/extract-document";
import { agentUrl } from "@/lib/agent-client";

interface Source {
  id: string;
  label: string;
  chars: number;
  preview: string;
  added_at: number;
}

const MAX_DOC_CHARS = 100_000; // trim a huge doc client-side before sending

export function AgentKnowledge({ agentBase }: { agentBase: string }) {
  const [sources, setSources] = useState<Source[]>([]);
  const [total, setTotal] = useState(0);
  const [max, setMax] = useState(120_000);
  const [live, setLive] = useState(false);
  const [reachable, setReachable] = useState(true);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState<string[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const refresh = useCallback(async () => {
    try {
      const r = await fetch(await agentUrl(agentBase, "/api/knowledge"), { cache: "no-store" });
      if (!r.ok) throw new Error();
      const d = await r.json();
      setSources(Array.isArray(d.sources) ? d.sources : []);
      setTotal(d.total_chars || 0);
      setMax(d.max_chars || 120_000);
      setLive(!!d.live);
      setReachable(true);
    } catch {
      setReachable(false);
    }
  }, [agentBase]);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 4000);
    return () => clearInterval(t);
  }, [refresh]);

  const post = async (payload: { text: string; label: string }) => {
    const r = await fetch(await agentUrl(agentBase, "/api/knowledge"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.detail || `Couldn't add (HTTP ${r.status})`);
    return d as { live_update?: boolean };
  };

  const addText = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    try {
      const d = await post({ text: t, label: "Note" });
      setText("");
      toast.success(d.live_update ? "Added — the agent has it now" : "Added to the agent's knowledge");
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't add note");
    } finally {
      setBusy(false);
    }
  };

  const addFiles = async (files: File[]) => {
    for (const file of files) {
      setUploading((u) => [...u, file.name]);
      try {
        const doc = await extractDocumentText(file);
        let extracted = (doc.text || "").trim();
        if (!extracted) {
          toast.error(`"${file.name}" had no readable text`);
          continue;
        }
        if (extracted.length > MAX_DOC_CHARS) {
          extracted = extracted.slice(0, MAX_DOC_CHARS);
          toast.info(`"${file.name}" was long — added the first part`);
        }
        const d = await post({ text: extracted, label: file.name });
        toast.success(
          d.live_update ? `Added "${file.name}" — live` : `Added "${file.name}"`,
        );
      } catch (e) {
        toast.error(
          `${file.name}: ${e instanceof Error ? e.message : "couldn't read this file"}`,
        );
      } finally {
        setUploading((u) => u.filter((n) => n !== file.name));
      }
    }
    refresh();
  };

  const remove = async (id: string) => {
    setSources((s) => s.filter((x) => x.id !== id)); // optimistic
    try {
      await fetch(await agentUrl(agentBase, `/api/knowledge/${id}`), { method: "DELETE" });
    } catch {
      /* refresh will re-sync */
    }
    refresh();
  };

  const clearAll = async () => {
    if (sources.length && !window.confirm("Remove all knowledge sources from the agent?")) return;
    setSources([]);
    try {
      await fetch(await agentUrl(agentBase, "/api/knowledge"), { method: "DELETE" });
    } catch {
      /* ignore */
    }
    toast.success("Cleared the agent's knowledge");
    refresh();
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length) addFiles(files);
  };

  const pct = Math.min(100, Math.round((total / max) * 100));

  return (
    <div className="rounded-xl border border-border bg-card/40 p-4 sm:p-5 space-y-3">
      {/* header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-primary" />
          <span className="text-sm font-semibold">Knowledge</span>
          {sources.length > 0 && (
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {sources.length} source{sources.length === 1 ? "" : "s"}
            </span>
          )}
        </div>
        {reachable ? (
          live ? (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
              <Radio className="h-3.5 w-3.5 animate-pulse" />
              Using it live
            </span>
          ) : (
            <span className="text-[11px] text-muted-foreground">Ready — used when you talk</span>
          )
        ) : (
          <span className="inline-flex items-center gap-1.5 text-[11px] text-amber-600 dark:text-amber-400">
            <AlertCircle className="h-3.5 w-3.5" />
            Agent offline
          </span>
        )}
      </div>

      <p className="text-xs text-muted-foreground -mt-1">
        Give the agent documents or notes and it answers from them — even mid-call.
      </p>

      {/* dropzone */}
      <div
        onClick={() => fileRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        className={`flex flex-col items-center justify-center gap-1.5 rounded-lg border-2 border-dashed px-4 py-5 cursor-pointer transition-colors ${
          dragOver
            ? "border-primary bg-primary/5"
            : "border-border hover:border-ring hover:bg-accent/40"
        }`}
      >
        <Upload className="h-5 w-5 text-muted-foreground" />
        <p className="text-xs font-medium">
          Drop documents or <span className="text-primary">browse</span>
        </p>
        <p className="text-[10px] text-muted-foreground">PDF · DOCX · TXT · MD · CSV</p>
        <input
          ref={fileRef}
          type="file"
          multiple
          accept=".pdf,.docx,.txt,.md,.csv,.json,.log"
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files || []);
            if (files.length) addFiles(files);
            e.target.value = "";
          }}
        />
      </div>

      {/* type a note */}
      <div className="relative">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              addText();
            }
          }}
          rows={2}
          placeholder="Type a fact or paste text, then press Enter…"
          className="w-full resize-none rounded-lg border border-border bg-background px-3 py-2.5 pr-10 text-sm
                     placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-ring"
          spellCheck={false}
        />
        <div className="pointer-events-none absolute right-2.5 bottom-2.5 flex items-center gap-1 text-[10px] text-muted-foreground/60">
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CornerDownLeft className="h-3.5 w-3.5" />}
        </div>
      </div>

      {/* uploading spinners */}
      {uploading.map((name) => (
        <div key={name} className="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
          <span className="truncate">Reading {name}…</span>
        </div>
      ))}

      {/* source list */}
      {sources.length > 0 && (
        <div className="space-y-1.5">
          {sources.map((s) => (
            <div
              key={s.id}
              className="group flex items-start gap-2.5 rounded-lg border border-border bg-card px-3 py-2"
              title={s.preview}
            >
              <span className="mt-0.5 text-muted-foreground">
                {s.label === "Note" ? (
                  <StickyNote className="h-3.5 w-3.5" />
                ) : (
                  <FileText className="h-3.5 w-3.5" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium">{s.label}</p>
                <p className="truncate text-[11px] text-muted-foreground">{s.preview || " "}</p>
              </div>
              <span className="mt-0.5 shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground/70">
                {s.chars.toLocaleString()}
              </span>
              <button
                type="button"
                onClick={() => remove(s.id)}
                className="mt-0.5 shrink-0 text-muted-foreground/50 hover:text-destructive"
                title="Remove source"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* capacity + clear */}
      {sources.length > 0 && (
        <div className="flex items-center gap-3 pt-0.5">
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
            <div
              className={`h-full rounded-full ${pct > 90 ? "bg-amber-500" : "bg-primary"}`}
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="font-mono text-[10px] tabular-nums text-muted-foreground/70">
            {total.toLocaleString()} / {max.toLocaleString()}
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 gap-1 px-2 text-[11px] text-muted-foreground hover:text-destructive"
            onClick={clearAll}
          >
            <Trash2 className="h-3 w-3" />
            Clear
          </Button>
        </div>
      )}
    </div>
  );
}
