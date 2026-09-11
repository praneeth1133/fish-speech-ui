"use client";

import { useState } from "react";
import { getHistoryItem } from "@/lib/idb";
import { Button } from "@/components/ui/button";
import { HardDriveDownload, Check, Loader2 } from "lucide-react";
import { toast } from "sonner";

/**
 * "Save to Server" — persists a generated clip (currently only in the browser's
 * IndexedDB) to the PC's disk via /api/library/save, where it lives permanently
 * and shows up on the Library page. Works from the local / Wi-Fi / Tailscale
 * link (same PC as the server); on Vercel the route returns a clear hint.
 */
export function SaveToServerButton({ historyId }: { historyId: string | null }) {
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");

  const save = async () => {
    if (!historyId || state === "saving") return;
    setState("saving");
    try {
      const item = await getHistoryItem(historyId);
      if (!item?.blob) throw new Error("Audio isn't in this browser anymore.");

      const fd = new FormData();
      fd.append("audio", item.blob, `audio.${item.format || "wav"}`);
      fd.append("text", item.text || "");
      fd.append("voice", item.voice_name || "Default");
      fd.append("format", item.format || "wav");

      const res = await fetch("/api/library/save", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Save failed.");

      setState("saved");
      toast.success("Saved to server", {
        description: data.item?.file,
        action: {
          label: "Library",
          onClick: () => {
            window.location.href = "/library";
          },
        },
      });
      setTimeout(() => setState("idle"), 4000);
    } catch (e) {
      setState("idle");
      toast.error("Couldn't save to server", {
        description: e instanceof Error ? e.message : "Unknown error",
      });
    }
  };

  return (
    <Button
      variant="outline"
      size="sm"
      className="h-8 gap-1.5 shrink-0"
      onClick={save}
      disabled={state === "saving" || !historyId}
      title="Save this audio permanently to the server"
    >
      {state === "saving" ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : state === "saved" ? (
        <Check className="h-3.5 w-3.5 text-green-500" />
      ) : (
        <HardDriveDownload className="h-3.5 w-3.5" />
      )}
      {state === "saved" ? "Saved" : "Save to Server"}
    </Button>
  );
}
