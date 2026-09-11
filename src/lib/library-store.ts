import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

/**
 * Permanent, server-side audio library.
 *
 * Files are written to BEST_AUDIO/saved-audio/<YYYY-MM-DD>/<time>-<slug>-<id>.<ext>
 * — a date-based folder + a unique, human-readable filename. Each audio file
 * gets a sidecar `<name>.meta.json` describing it, so listing is just a
 * directory walk and delete is atomic (remove the pair) — no shared manifest
 * to corrupt under concurrent saves.
 *
 * This lives ONE level above the Next app (…/saved-audio), so it survives app
 * rebuilds. It only works where the Next server shares a disk with the user
 * (local / Wi-Fi / Tailscale portal) — never on Vercel's ephemeral FS, which
 * the API routes guard against.
 */

export interface LibraryItem {
  id: string;
  /** Path relative to the library root, e.g. "2026-08-06/143022-hello-a1b2c3d4.wav" */
  file: string;
  text: string;
  voice: string;
  format: string;
  size: number;
  created_at: string;
}

const ROOT = path.resolve(process.cwd(), "..", "saved-audio");

function extFor(format: string): string {
  const f = (format || "wav").toLowerCase();
  return ["wav", "mp3", "opus", "pcm", "flac"].includes(f) ? f : "wav";
}

function slugify(text: string): string {
  const s = (text || "")
    .replace(/\[[^\]]*\]/g, " ") // drop expression tags
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return (s || "audio").slice(0, 40).replace(/-+$/g, "") || "audio";
}

/** YYYY-MM-DD / HH-MM-SS from a Date, in local time. */
function stamp(d: Date): { date: string; time: string } {
  const p = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
    time: `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`,
  };
}

/** Persist an audio buffer + metadata. Returns the created record. */
export async function saveAudio(input: {
  buffer: Buffer;
  text: string;
  voice: string;
  format: string;
}): Promise<LibraryItem> {
  const now = new Date();
  const { date, time } = stamp(now);
  const id = crypto.randomBytes(4).toString("hex"); // 8 hex chars — unique enough per second
  const ext = extFor(input.format);
  const name = `${time}-${slugify(input.text)}-${id}.${ext}`;
  const rel = `${date}/${name}`;

  const dir = path.join(ROOT, date);
  await fs.mkdir(dir, { recursive: true });

  const absAudio = path.join(ROOT, rel);
  await fs.writeFile(absAudio, input.buffer);

  const record: LibraryItem = {
    id,
    file: rel,
    text: (input.text || "").slice(0, 2000),
    voice: input.voice || "Default",
    format: ext,
    size: input.buffer.length,
    created_at: now.toISOString(),
  };
  await fs.writeFile(`${absAudio}.meta.json`, JSON.stringify(record, null, 2), "utf8");
  return record;
}

/** Guard against path traversal — resolved path must stay inside ROOT. */
function insideRoot(rel: string): string | null {
  const abs = path.resolve(ROOT, rel);
  const rootWithSep = ROOT.endsWith(path.sep) ? ROOT : ROOT + path.sep;
  if (abs !== ROOT && !abs.startsWith(rootWithSep)) return null;
  return abs;
}

/** List every saved item, newest first. */
export async function listAudio(): Promise<LibraryItem[]> {
  let dateDirs: string[] = [];
  try {
    dateDirs = (await fs.readdir(ROOT, { withFileTypes: true }))
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return []; // root doesn't exist yet — empty library
  }

  const items: LibraryItem[] = [];
  for (const d of dateDirs) {
    let files: string[] = [];
    try {
      files = await fs.readdir(path.join(ROOT, d));
    } catch {
      continue;
    }
    for (const f of files) {
      if (!f.endsWith(".meta.json")) continue;
      try {
        const raw = await fs.readFile(path.join(ROOT, d, f), "utf8");
        const rec = JSON.parse(raw) as LibraryItem;
        // Verify the audio file still exists before listing it.
        const abs = insideRoot(rec.file);
        if (abs) {
          await fs.access(abs);
          items.push(rec);
        }
      } catch {
        /* skip broken/orphaned meta */
      }
    }
  }
  items.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  return items;
}

/** Find one record + its absolute audio path by id. */
export async function findAudio(
  id: string,
): Promise<{ record: LibraryItem; abs: string } | null> {
  if (!/^[a-f0-9]{6,16}$/i.test(id)) return null;
  const all = await listAudio();
  const record = all.find((r) => r.id === id);
  if (!record) return null;
  const abs = insideRoot(record.file);
  if (!abs) return null;
  return { record, abs };
}

/** Delete an item's audio + meta. Returns true if something was removed. */
export async function deleteAudio(id: string): Promise<boolean> {
  const found = await findAudio(id);
  if (!found) return false;
  await fs.rm(found.abs, { force: true });
  await fs.rm(`${found.abs}.meta.json`, { force: true });
  // Best-effort: remove the date folder if it's now empty.
  try {
    const dir = path.dirname(found.abs);
    const remaining = await fs.readdir(dir);
    if (remaining.length === 0) await fs.rmdir(dir);
  } catch {
    /* non-fatal */
  }
  return true;
}

export const LIBRARY_ROOT = ROOT;
