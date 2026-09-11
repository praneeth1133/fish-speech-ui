"use client";

import { useCallback, useEffect, useState } from "react";
import { AudioPlayer } from "@/components/audio-player";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  HardDrive,
  Download,
  Trash2,
  Loader2,
  Clock,
  Music,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";

interface LibraryItem {
  id: string;
  file: string;
  text: string;
  voice: string;
  format: string;
  size: number;
  created_at: string;
}

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fmtTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function prettyDate(date: string): string {
  try {
    const d = new Date(date + "T00:00:00");
    return d.toLocaleDateString([], { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  } catch {
    return date;
  }
}

export default function LibraryPage() {
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [remote, setRemote] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/library", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      setRemote(Boolean(data.remote));
      setItems(Array.isArray(data.items) ? data.items : []);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const remove = async (id: string) => {
    setDeletingId(id);
    try {
      const res = await fetch(`/api/library/${id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Delete failed");
      setItems((prev) => prev.filter((i) => i.id !== id));
      toast.success("Deleted from server");
    } catch (e) {
      toast.error("Couldn't delete", {
        description: e instanceof Error ? e.message : "Unknown error",
      });
    } finally {
      setDeletingId(null);
      setConfirmId(null);
    }
  };

  // Group by the date folder embedded in each file path (YYYY-MM-DD/...).
  const groups = new Map<string, LibraryItem[]>();
  for (const it of items) {
    const date = it.file.split("/")[0] || it.created_at.slice(0, 10);
    const arr = groups.get(date) || [];
    arr.push(it);
    groups.set(date, arr);
  }
  const dates = [...groups.keys()].sort((a, b) => (a < b ? 1 : -1));

  const totalSize = items.reduce((s, i) => s + i.size, 0);

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between gap-3 border-b px-6 py-4">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <HardDrive className="h-5 w-5" />
            Library
          </h2>
          <p className="text-sm text-muted-foreground">
            Audio saved permanently on your server
            {items.length > 0 && (
              <> · {items.length} file{items.length === 1 ? "" : "s"} · {fmtSize(totalSize)}</>
            )}
          </p>
        </div>
        <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={load} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      <div className="flex-1 overflow-auto p-6">
        {loading ? (
          <div className="flex items-center justify-center py-20 text-muted-foreground">
            <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading…
          </div>
        ) : remote ? (
          <div className="mx-auto max-w-md rounded-2xl border border-border bg-card/50 p-8 text-center">
            <HardDrive className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
            <h3 className="mb-1 font-semibold">Open on your server</h3>
            <p className="text-sm text-muted-foreground">
              Your saved audio lives on the PC running Fish Speech. Open it from any device via
              your server link below (or <span className="font-mono">localhost:3000</span> / Wi-Fi IP).
            </p>
            {process.env.NEXT_PUBLIC_STUDIO_URL && (
              <a
                href={`${process.env.NEXT_PUBLIC_STUDIO_URL}/library`}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.02]"
                style={{ backgroundImage: "var(--nm-grad)" }}
              >
                Open my library →
              </a>
            )}
          </div>
        ) : items.length === 0 ? (
          <div className="mx-auto max-w-md rounded-2xl border border-border bg-card/50 p-8 text-center">
            <Music className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
            <h3 className="mb-1 font-semibold">No saved audio yet</h3>
            <p className="text-sm text-muted-foreground">
              Generate speech, then tap <span className="font-medium">Save to Server</span> next to
              Download. Files show up here, grouped by date.
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-8">
            {dates.map((date) => (
              <div key={date} className="space-y-3">
                <h3 className="sticky top-0 z-10 -mx-1 flex items-center gap-2 bg-background/70 px-1 py-1 text-sm font-semibold text-muted-foreground backdrop-blur">
                  <Clock className="h-3.5 w-3.5" />
                  {prettyDate(date)}
                  <span className="text-xs font-normal text-muted-foreground/60">
                    ({groups.get(date)!.length})
                  </span>
                </h3>
                <div className="space-y-2.5">
                  {groups.get(date)!.map((it) => (
                    <div
                      key={it.id}
                      className="rounded-xl border border-border bg-card/60 p-3.5"
                    >
                      <p className="mb-2 line-clamp-2 text-sm">{it.text || "(no text)"}</p>
                      <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline" className="text-[10px]">{it.voice}</Badge>
                        <Badge variant="outline" className="text-[10px] uppercase">{it.format}</Badge>
                        <span className="text-[10px] text-muted-foreground tabular-nums">
                          {fmtTime(it.created_at)} · {fmtSize(it.size)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="min-w-[180px] flex-1">
                          <AudioPlayer src={`/api/library/${it.id}`} compact />
                        </div>
                        <a
                          href={`/api/library/${it.id}`}
                          download={it.file.split("/").pop()}
                          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-transparent px-3 text-[13px] font-medium hover:bg-accent"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Download
                        </a>
                        {confirmId === it.id ? (
                          <div className="flex shrink-0 items-center gap-1.5">
                            <Button
                              variant="destructive"
                              size="sm"
                              className="h-8 gap-1.5"
                              onClick={() => remove(it.id)}
                              disabled={deletingId === it.id}
                            >
                              {deletingId === it.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="h-3.5 w-3.5" />
                              )}
                              Confirm
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8"
                              onClick={() => setConfirmId(null)}
                              disabled={deletingId === it.id}
                            >
                              Cancel
                            </Button>
                          </div>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 shrink-0 gap-1.5 text-destructive hover:bg-destructive/10 hover:text-destructive"
                            onClick={() => setConfirmId(it.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
