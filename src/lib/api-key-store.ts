// (No "server-only" marker: this module is imported by BOTH route handlers and
// the Node Proxy, and the proxy's bundler doesn't like that marker. It's still
// server-only in practice — it touches node:fs.)
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

/**
 * Multi-key store for machine-to-machine access.
 *
 * Keys are persisted to BEST_AUDIO/api-keys/keys.json (one level above the app,
 * survives rebuilds). Each key carries the FEATURES it may use (scopes) and a
 * running USAGE count — usage is tracked, never blocked (per the product
 * choice). Raw keys are stored as-is: this is a single-user studio behind login
 * on the owner's own machine, and the dashboard needs to show/copy them.
 *
 * The env var FISH_API_KEY remains a separate "master" key with full access and
 * no scoping — the existing backend integration uses it; do not break it.
 */

export const ALL_SCOPES = [
  "tts",
  "omnivoice",
  "dramabox",
  "voices",
  "agent",
  "ask",
  "audio8",
] as const;
export type Scope = (typeof ALL_SCOPES)[number];

export interface StoredKey {
  id: string;
  name: string;
  key: string;
  scopes: Scope[];
  usage: { total: number; byScope: Record<string, number> };
  lastUsedAt: string | null;
  createdAt: string;
  active: boolean;
}

interface StoreFile {
  keys: StoredKey[];
}

const ROOT = path.resolve(process.cwd(), "..", "api-keys");
const FILE = path.join(ROOT, "keys.json");

// mtime-cached read so the proxy can validate keys without hitting disk every
// request. Reloads only when the file changes.
let cache: { mtimeMs: number; data: StoreFile } | null = null;

function readStore(): StoreFile {
  try {
    const st = fs.statSync(FILE);
    if (cache && cache.mtimeMs === st.mtimeMs) return cache.data;
    const raw = fs.readFileSync(FILE, "utf8");
    const data = JSON.parse(raw) as StoreFile;
    if (!Array.isArray(data.keys)) data.keys = [];
    cache = { mtimeMs: st.mtimeMs, data };
    return data;
  } catch {
    return { keys: [] };
  }
}

function writeStore(data: StoreFile): void {
  fs.mkdirSync(ROOT, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(data, null, 2), "utf8");
  try {
    cache = { mtimeMs: fs.statSync(FILE).mtimeMs, data };
  } catch {
    cache = null;
  }
}

function genRawKey(): string {
  return `fss_live_${crypto.randomBytes(24).toString("hex")}`;
}

/** Map a request path to the scope it needs, or "health" (open), or null
 *  (management routes — not reachable with an API key). */
export function featureForPath(pathname: string): Scope | "health" | null {
  // "health" here = reachable by any valid active key, no scope needed, no usage.
  if (pathname === "/api/health" || pathname === "/api/discovery") return "health";
  if (pathname.startsWith("/api/omnivoice")) return "omnivoice";
  if (pathname.startsWith("/api/dramabox")) return "dramabox";
  if (pathname.startsWith("/api/audio8")) return "audio8";
  if (pathname.startsWith("/api/agent")) return "agent";
  if (pathname.startsWith("/api/ask")) return "ask";
  if (pathname.startsWith("/api/voices") || pathname.startsWith("/api/voice-preview"))
    return "voices";
  if (
    pathname.startsWith("/api/tts") ||
    pathname.startsWith("/api/generate-expressions") ||
    pathname.startsWith("/api/identify-characters") ||
    pathname.startsWith("/api/v1/")
  )
    return "tts";
  return null;
}

/** Look up an active key by its raw value (constant-time compare per candidate). */
export function getByRawKey(rawKey: string): StoredKey | null {
  if (!rawKey) return null;
  const provided = Buffer.from(rawKey);
  for (const k of readStore().keys) {
    const stored = Buffer.from(k.key);
    if (stored.length === provided.length && crypto.timingSafeEqual(stored, provided)) {
      return k;
    }
  }
  return null;
}

/** Record one use of a key against a scope. Best-effort; never throws. */
export function recordUsage(id: string, scope: string): void {
  try {
    const data = readStore();
    const k = data.keys.find((x) => x.id === id);
    if (!k) return;
    k.usage.total += 1;
    k.usage.byScope[scope] = (k.usage.byScope[scope] || 0) + 1;
    k.lastUsedAt = new Date().toISOString();
    writeStore(data);
  } catch {
    /* usage tracking is best-effort */
  }
}

// ── Management (session-gated routes call these) ──

export function listKeys(): StoredKey[] {
  return readStore()
    .keys.slice()
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export function createKey(name: string, scopes: Scope[]): StoredKey {
  const data = readStore();
  const record: StoredKey = {
    id: crypto.randomBytes(5).toString("hex"),
    name: name.trim().slice(0, 80) || "Untitled key",
    key: genRawKey(),
    scopes: scopes.filter((s) => ALL_SCOPES.includes(s)),
    usage: { total: 0, byScope: {} },
    lastUsedAt: null,
    createdAt: new Date().toISOString(),
    active: true,
  };
  data.keys.push(record);
  writeStore(data);
  return record;
}

export function rotateKey(id: string): StoredKey | null {
  const data = readStore();
  const k = data.keys.find((x) => x.id === id);
  if (!k) return null;
  k.key = genRawKey();
  writeStore(data);
  return k;
}

export function setActive(id: string, active: boolean): StoredKey | null {
  const data = readStore();
  const k = data.keys.find((x) => x.id === id);
  if (!k) return null;
  k.active = active;
  writeStore(data);
  return k;
}

export function updateScopes(id: string, scopes: Scope[]): StoredKey | null {
  const data = readStore();
  const k = data.keys.find((x) => x.id === id);
  if (!k) return null;
  k.scopes = scopes.filter((s) => ALL_SCOPES.includes(s));
  writeStore(data);
  return k;
}

export function deleteKey(id: string): boolean {
  const data = readStore();
  const before = data.keys.length;
  data.keys = data.keys.filter((x) => x.id !== id);
  if (data.keys.length === before) return false;
  writeStore(data);
  return true;
}
