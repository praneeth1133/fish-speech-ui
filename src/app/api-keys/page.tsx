"use client";

import { useState, useEffect, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  Plus,
  Copy,
  Trash2,
  Key,
  Eye,
  EyeOff,
  Ban,
  Code2,
  RotateCw,
  CheckCircle2,
  Activity,
} from "lucide-react";
import { toast } from "sonner";

interface AppKey {
  id: string;
  name: string;
  key: string;
  scopes: string[];
  usage: { total: number; byScope: Record<string, number> };
  lastUsedAt: string | null;
  createdAt: string;
  active: boolean;
}

const SCOPE_LABELS: Record<string, string> = {
  tts: "Text to Speech",
  omnivoice: "OmniVoice",
  dramabox: "DramaBox",
  voices: "Voice Library",
  agent: "Voice Agent",
  ask: "Ask Docs",
};

export default function ApiKeysPage() {
  const [keys, setKeys] = useState<AppKey[]>([]);
  const [allScopes, setAllScopes] = useState<string[]>([]);
  const [remote, setRemote] = useState(false);
  const [masterKey, setMasterKey] = useState<string | null>(null);
  const [origin, setOrigin] = useState("");
  const [backendStatus, setBackendStatus] = useState<"checking" | "connected" | "disconnected">("checking");

  const [isOpen, setIsOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newScopes, setNewScopes] = useState<Set<string>>(new Set());
  const [createdKey, setCreatedKey] = useState<AppKey | null>(null);

  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [showMaster, setShowMaster] = useState(false);
  const [showKeyInExamples, setShowKeyInExamples] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/keys", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      setKeys(Array.isArray(data.keys) ? data.keys : []);
      setRemote(Boolean(data.remote));
      if (Array.isArray(data.scopes)) {
        setAllScopes(data.scopes);
        setNewScopes((prev) => (prev.size === 0 ? new Set(data.scopes) : prev));
      }
    } catch {
      setKeys([]);
    }
  }, []);

  useEffect(() => {
    load();
    if (typeof window !== "undefined") setOrigin(window.location.origin);
    fetch("/api/api-key")
      .then((r) => r.json())
      .then((d) => setMasterKey(d?.key || null))
      .catch(() => {});
    fetch("/api/health")
      .then((r) => r.json())
      .then((d) => setBackendStatus(d.status === "connected" ? "connected" : "disconnected"))
      .catch(() => setBackendStatus("disconnected"));
  }, [load]);

  const create = async () => {
    if (!newName.trim() || newScopes.size === 0) return;
    try {
      const res = await fetch("/api/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName.trim(), scopes: [...newScopes] }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to create key");
      setCreatedKey(data.key);
      setNewName("");
      await load();
      toast.success("API key created");
    } catch (e) {
      toast.error("Couldn't create key", { description: e instanceof Error ? e.message : "" });
    }
  };

  const rotate = async (id: string) => {
    try {
      const res = await fetch(`/api/keys/${id}/rotate`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Rotate failed");
      setRevealed((p) => new Set(p).add(id));
      await load();
      toast.success("Key rotated — the old value no longer works");
    } catch (e) {
      toast.error("Couldn't rotate", { description: e instanceof Error ? e.message : "" });
    }
  };

  const toggleActive = async (k: AppKey) => {
    try {
      const res = await fetch(`/api/keys/${k.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: !k.active }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Failed");
      await load();
      toast.success(k.active ? "Key revoked" : "Key re-enabled");
    } catch (e) {
      toast.error("Couldn't update", { description: e instanceof Error ? e.message : "" });
    }
  };

  const del = async (id: string) => {
    try {
      const res = await fetch(`/api/keys/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Failed");
      await load();
      toast.success("Key deleted");
    } catch (e) {
      toast.error("Couldn't delete", { description: e instanceof Error ? e.message : "" });
    }
  };

  const copy = (text: string) => {
    navigator.clipboard.writeText(text);
    toast.success("Copied to clipboard");
  };
  const mask = (k: string) => k.slice(0, 12) + "…" + k.slice(-4);
  const toggleReveal = (id: string) =>
    setRevealed((p) => {
      const n = new Set(p);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  const toggleScope = (s: string) =>
    setNewScopes((p) => {
      const n = new Set(p);
      n.has(s) ? n.delete(s) : n.add(s);
      return n;
    });

  const proxyHost = origin || "https://your-deployment";
  const exampleKey =
    showKeyInExamples && masterKey ? masterKey : "YOUR_API_KEY";

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-6 py-4 border-b">
        <div>
          <h2 className="text-lg font-semibold">API Keys</h2>
          <p className="text-sm text-muted-foreground">
            Per-app keys with scopes &amp; usage — stored on your server
          </p>
        </div>
        <Dialog
          open={isOpen}
          onOpenChange={(o) => {
            setIsOpen(o);
            if (!o) setCreatedKey(null);
          }}
        >
          <DialogTrigger render={<Button className="gap-2" disabled={remote} />}>
            <Plus className="h-4 w-4" />
            Create Key
          </DialogTrigger>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{createdKey ? "Key created" : "Create API Key"}</DialogTitle>
            </DialogHeader>
            {createdKey ? (
              <div className="space-y-4 pt-2">
                <div className="rounded-lg border border-green-500/20 bg-green-500/10 p-4 space-y-2">
                  <p className="flex items-center gap-1.5 text-sm font-medium text-green-500">
                    <CheckCircle2 className="h-4 w-4" /> {createdKey.name}
                  </p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 break-all rounded bg-background px-3 py-2 text-xs font-mono">
                      {createdKey.key}
                    </code>
                    <Button variant="outline" size="icon" onClick={() => copy(createdKey.key)}>
                      <Copy className="h-4 w-4" />
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {createdKey.scopes.map((s) => (
                      <Badge key={s} variant="secondary" className="text-[10px]">
                        {SCOPE_LABELS[s] || s}
                      </Badge>
                    ))}
                  </div>
                </div>
                <Button
                  className="w-full"
                  onClick={() => {
                    setIsOpen(false);
                    setCreatedKey(null);
                  }}
                >
                  Done
                </Button>
              </div>
            ) : (
              <div className="space-y-4 pt-2">
                <div className="space-y-2">
                  <Label>App name</Label>
                  <Input
                    placeholder="e.g. Mobile client, Story pipeline"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Scopes — features this key can use</Label>
                  <div className="grid grid-cols-2 gap-2">
                    {allScopes.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => toggleScope(s)}
                        className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                          newScopes.has(s)
                            ? "border-primary/50 bg-primary/10 text-foreground"
                            : "border-border bg-card/40 text-muted-foreground hover:bg-accent"
                        }`}
                      >
                        <span
                          className={`flex h-4 w-4 items-center justify-center rounded border ${
                            newScopes.has(s) ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40"
                          }`}
                        >
                          {newScopes.has(s) && <CheckCircle2 className="h-3 w-3" />}
                        </span>
                        {SCOPE_LABELS[s] || s}
                      </button>
                    ))}
                  </div>
                </div>
                <Button
                  className="w-full"
                  onClick={create}
                  disabled={!newName.trim() || newScopes.size === 0}
                >
                  Generate key
                </Button>
              </div>
            )}
          </DialogContent>
        </Dialog>
      </div>

      <div className="flex-1 overflow-auto p-6">
        <div className="max-w-4xl space-y-6">
          {remote && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-600 dark:text-amber-400">
              <span>
                Keys live on your PC&apos;s disk — create &amp; manage them on your server.
                (The master key below works from anywhere.)
              </span>
              {process.env.NEXT_PUBLIC_STUDIO_URL && (
                <a
                  href={`${process.env.NEXT_PUBLIC_STUDIO_URL}/api-keys`}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-500/20 px-3 py-1.5 text-[13px] font-semibold text-amber-700 transition-colors hover:bg-amber-500/30 dark:text-amber-300"
                >
                  Open on your server →
                </a>
              )}
            </div>
          )}

          {/* Master key */}
          {masterKey && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Key className="h-5 w-5" /> Master key
                  <Badge variant="secondary" className="text-[10px]">full access</Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <p className="text-xs text-muted-foreground">
                  The <code className="font-mono">FISH_API_KEY</code> env key — every scope, no
                  usage cap. Used by the backend integration; works on every URL including Vercel.
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 break-all rounded bg-muted px-3 py-2 text-xs font-mono">
                    {showMaster ? masterKey : mask(masterKey)}
                  </code>
                  <Button variant="ghost" size="icon" onClick={() => setShowMaster((s) => !s)}>
                    {showMaster ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </Button>
                  <Button variant="ghost" size="icon" onClick={() => copy(masterKey)}>
                    <Copy className="h-4 w-4" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {/* App keys */}
          {keys.length === 0 ? (
            !remote && (
              <div className="flex flex-col items-center justify-center rounded-xl border border-border bg-card/40 py-16 text-center">
                <Key className="mb-3 h-10 w-10 text-muted-foreground" />
                <h3 className="font-medium">No application keys yet</h3>
                <p className="mt-1 max-w-sm text-sm text-muted-foreground">
                  Create a key per app and choose which features it can use. Usage is tracked per
                  key and per feature.
                </p>
              </div>
            )
          ) : (
            <div className="space-y-3">
              {keys.map((k) => (
                <div key={k.id} className="rounded-xl border border-border bg-card p-4">
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                      <Key className="h-5 w-5 text-primary" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-medium">{k.name}</p>
                        {k.active ? (
                          <Badge variant="secondary" className="text-[10px]">Active</Badge>
                        ) : (
                          <Badge variant="destructive" className="text-[10px]">Revoked</Badge>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-2">
                        <code className="truncate text-xs font-mono text-muted-foreground">
                          {revealed.has(k.id) ? k.key : mask(k.key)}
                        </code>
                        <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => toggleReveal(k.id)}>
                          {revealed.has(k.id) ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                        </Button>
                        <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => copy(k.key)}>
                          <Copy className="h-3 w-3" />
                        </Button>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {k.scopes.map((s) => (
                          <Badge key={s} variant="outline" className="text-[10px]">
                            {SCOPE_LABELS[s] || s}
                          </Badge>
                        ))}
                      </div>
                      <div className="mt-2 flex items-center gap-2 text-[11px] text-muted-foreground">
                        <Activity className="h-3 w-3" />
                        <span className="tabular-nums">{k.usage.total} calls</span>
                        {Object.entries(k.usage.byScope).length > 0 && (
                          <span className="truncate">
                            (
                            {Object.entries(k.usage.byScope)
                              .map(([s, n]) => `${SCOPE_LABELS[s] || s}: ${n}`)
                              .join(", ")}
                            )
                          </span>
                        )}
                        {k.lastUsedAt && (
                          <span>· last {new Date(k.lastUsedAt).toLocaleDateString()}</span>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button variant="ghost" size="icon" className="h-8 w-8" title="Rotate" onClick={() => rotate(k.id)}>
                        <RotateCw className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-orange-500"
                        title={k.active ? "Revoke" : "Re-enable"}
                        onClick={() => toggleActive(k)}
                      >
                        <Ban className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-destructive"
                        title="Delete"
                        onClick={() => del(k.id)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          <Separator />

          {/* Quick start */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center justify-between text-base">
                <span className="flex items-center gap-2">
                  <Code2 className="h-5 w-5" /> Quick Start
                </span>
                {masterKey && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1.5 text-[11px]"
                    onClick={() => setShowKeyInExamples((s) => !s)}
                  >
                    {showKeyInExamples ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                    {showKeyInExamples ? "Hide key" : "Insert my key"}
                  </Button>
                )}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Every request needs the key as <code className="font-mono">x-api-key</code> (or{" "}
                <code className="font-mono">Authorization: Bearer</code>). Use a per-app key above,
                or the master key.
              </p>
              <div className="space-y-4 overflow-x-auto rounded-lg bg-muted p-4 font-mono text-xs">
                <div>
                  <p className="mb-1 text-muted-foreground"># cURL</p>
                  <pre>{`curl -X POST ${proxyHost}/api/tts \\
  -H "Content-Type: application/json" \\
  -H "x-api-key: ${exampleKey}" \\
  -d '{"text": "[whisper] Hello from Fish Speech!", "format": "wav"}' \\
  --output speech.wav`}</pre>
                </div>
                <div>
                  <p className="mb-1 text-muted-foreground"># Python</p>
                  <pre>{`import requests
r = requests.post(
    "${proxyHost}/api/tts",
    headers={"x-api-key": "${exampleKey}"},
    json={"text": "Hello from Fish Speech!", "format": "wav"},
)
open("speech.wav", "wb").write(r.content)`}</pre>
                </div>
              </div>

              <div className="rounded-lg border p-4">
                <p className="mb-2 text-sm font-medium">Deployment</p>
                <div className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2 text-sm">
                  <span className="text-muted-foreground">This URL:</span>
                  <code className="break-all font-mono text-xs">{origin || "(loading)"}</code>
                  <span className="text-muted-foreground">Backend:</span>
                  <span>
                    {backendStatus === "connected" ? (
                      <Badge variant="secondary" className="text-[10px]">Connected</Badge>
                    ) : backendStatus === "disconnected" ? (
                      <Badge variant="destructive" className="text-[10px]">Disconnected</Badge>
                    ) : (
                      <Badge variant="outline" className="text-[10px]">Checking…</Badge>
                    )}
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
