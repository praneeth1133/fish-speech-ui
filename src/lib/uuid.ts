/**
 * UUID v4 that works in NON-secure contexts.
 *
 * `crypto.randomUUID()` is only defined in a secure context — HTTPS or
 * `localhost`. When the app is opened over a plain-http LAN address
 * (e.g. http://192.168.1.173:3000 from a phone on the same Wi-Fi), the
 * browser leaves `crypto.randomUUID` undefined, so calling it throws
 * "crypto.randomUUID is not a function" and breaks queueing / batching.
 *
 * `crypto.getRandomValues()` IS available in non-secure contexts, so we use it
 * to build a proper v4 UUID; only if even that is missing do we fall back to
 * Math.random (non-cryptographic, but these ids are just local queue/batch
 * keys, not security tokens).
 */
export function uuid(): string {
  const c: Crypto | undefined =
    typeof crypto !== "undefined" ? crypto : undefined;

  if (c && typeof c.randomUUID === "function") {
    return c.randomUUID();
  }

  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") {
    c.getRandomValues(b);
  } else {
    for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  }
  b[6] = (b[6] & 0x0f) | 0x40; // version 4
  b[8] = (b[8] & 0x3f) | 0x80; // variant 10xx
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
