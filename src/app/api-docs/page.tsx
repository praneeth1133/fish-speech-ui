"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { BookOpen, Copy, Loader2, KeyRound } from "lucide-react";
import { toast } from "sonner";

interface Endpoint {
  method: string;
  path: string;
  scope: string;
  returns?: string;
  body?: string;
  fields?: Record<string, string>;
  note?: string;
}
interface Engine {
  id: string;
  label: string;
  voices: Endpoint;
  tts: Endpoint;
  references?: { note?: string; add: Endpoint; delete: Endpoint };
}
interface Discovery {
  name: string;
  version: string;
  baseUrl: string;
  auth: { scheme: string; headers: string[]; note: string; scopes: string[] };
  concurrency: { note: string };
  engines: Engine[];
  utility: Endpoint[];
  examples: { curl: string };
}

const METHOD_COLOR: Record<string, string> = {
  GET: "text-green-500 border-green-500/30 bg-green-500/10",
  POST: "text-blue-500 border-blue-500/30 bg-blue-500/10",
  DELETE: "text-red-500 border-red-500/30 bg-red-500/10",
  PATCH: "text-amber-500 border-amber-500/30 bg-amber-500/10",
};

function MethodBadge({ m }: { m: string }) {
  return (
    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold font-mono border ${METHOD_COLOR[m] || "text-muted-foreground border-border"}`}>
      {m}
    </span>
  );
}

function EndpointRow({ ep }: { ep: Endpoint }) {
  return (
    <div className="rounded-lg border border-border bg-card/40 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <MethodBadge m={ep.method} />
        <code className="text-[13px] font-mono">{ep.path}</code>
        {ep.scope && ep.scope !== "(open)" && ep.scope !== "(any)" && (
          <Badge variant="outline" className="text-[10px]">scope: {ep.scope}</Badge>
        )}
        {ep.returns && <span className="text-[11px] text-muted-foreground">→ {ep.returns}</span>}
        {ep.body && <span className="text-[11px] text-muted-foreground">· body: {ep.body}</span>}
      </div>
      {ep.fields && (
        <div className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
          {Object.entries(ep.fields).map(([k, v]) => (
            <div key={k} className="flex gap-2 text-[11px]">
              <code className="shrink-0 text-primary">{k}</code>
              <span className="text-muted-foreground">{v}</span>
            </div>
          ))}
        </div>
      )}
      {ep.note && <p className="mt-1.5 text-[11px] text-amber-600 dark:text-amber-400">{ep.note}</p>}
    </div>
  );
}

export default function ApiDocsPage() {
  const [doc, setDoc] = useState<Discovery | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/discovery", { cache: "no-store" })
      .then((r) => r.json())
      .then(setDoc)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const copy = (t: string) => {
    navigator.clipboard.writeText(t);
    toast.success("Copied");
  };

  return (
    <div className="flex flex-col h-full">
      <div className="border-b px-6 py-4">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <BookOpen className="h-5 w-5" /> API Reference
        </h2>
        <p className="text-sm text-muted-foreground">
          Every endpoint, live from <code className="font-mono">/api/discovery</code> — the same catalog your integrations can fetch.
        </p>
      </div>

      <div className="flex-1 overflow-auto p-6">
        {loading ? (
          <div className="flex items-center justify-center py-20 text-muted-foreground">
            <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading…
          </div>
        ) : !doc ? (
          <p className="text-sm text-muted-foreground">Couldn&apos;t load the API catalog.</p>
        ) : (
          <div className="mx-auto max-w-3xl space-y-6">
            {/* Auth */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <KeyRound className="h-5 w-5" /> Auth
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-muted-foreground">Base URL:</span>
                  <code className="font-mono text-xs">{doc.baseUrl}</code>
                </div>
                <div className="flex flex-wrap gap-2">
                  {doc.auth.headers.map((h) => (
                    <code key={h} className="rounded bg-muted px-2 py-1 text-xs font-mono">{h}</code>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">{doc.auth.note}</p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-muted-foreground">Scopes:</span>
                  {doc.auth.scopes.map((s) => (
                    <Badge key={s} variant="secondary" className="text-[10px]">{s}</Badge>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">{doc.concurrency.note}</p>
              </CardContent>
            </Card>

            {/* Engines */}
            {doc.engines.map((e) => (
              <Card key={e.id}>
                <CardHeader>
                  <CardTitle className="text-base">{e.label}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  <EndpointRow ep={e.voices} />
                  <EndpointRow ep={e.tts} />
                  {e.references && (
                    <>
                      <EndpointRow ep={e.references.add} />
                      <EndpointRow ep={e.references.delete} />
                      {e.references.note && (
                        <p className="px-1 text-[11px] text-muted-foreground">{e.references.note}</p>
                      )}
                    </>
                  )}
                </CardContent>
              </Card>
            ))}

            {/* Utility */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Utility</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {doc.utility.map((u) => (
                  <EndpointRow key={u.path} ep={u} />
                ))}
              </CardContent>
            </Card>

            {/* Example */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center justify-between text-base">
                  Example
                  <Button variant="outline" size="sm" className="h-7 gap-1.5" onClick={() => copy(doc.examples.curl)}>
                    <Copy className="h-3 w-3" /> Copy
                  </Button>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <pre className="overflow-x-auto rounded-lg bg-muted p-3 text-xs font-mono">{doc.examples.curl}</pre>
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
