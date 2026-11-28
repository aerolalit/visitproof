import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { basename } from "node:path";

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
export const MAX_JSON_BYTES = 5 * 1024 * 1024;
export const CAPTURE_TOKEN_TTL_MS = 30 * 60 * 1000;

export const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy":
    "default-src 'self'; connect-src 'self' ws: wss:; font-src 'self' data:; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self'; script-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
};

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function detectImageType(
  buf: Buffer
): { ext: ".jpg" | ".png"; mime: "image/jpeg" | "image/png" } | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: ".jpg", mime: "image/jpeg" };
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: ".png", mime: "image/png" };
  }
  return null;
}

export function readBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let done = false;

    const fail = (err: Error) => {
      if (done) return;
      done = true;
      req.pause();
      reject(err);
    };

    req.on("data", (chunk: Buffer) => {
      if (done) return;
      total += chunk.length;
      if (total > maxBytes) {
        fail(new HttpError(413, "Payload too large"));
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks));
    });

    req.on("error", () => {
      fail(new HttpError(400, "Request stream error"));
    });
  });
}

export async function readJsonBody<T>(req: IncomingMessage, maxBytes = MAX_JSON_BYTES): Promise<T> {
  const buf = await readBody(req, maxBytes);
  const text = buf.toString("utf8").trim();
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(400, "Invalid JSON body");
  }
}

export function maskPii(text: string): string {
  return text
    .replace(/\b(0?[1-9]|[12]\d|3[01])[./-](0?[1-9]|1[0-2])[./-](19\d{2}|20\d{2})\b/g, "[REDACTED_DATE]")
    .replace(/\b(19\d{2}|20\d{2})-(0?[1-9]|1[0-2])-(0?[1-9]|[12]\d|3[01])\b/g, "[REDACTED_DATE]")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[REDACTED_EMAIL]");
}

export function safeEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, "utf8");
  const bBuf = Buffer.from(b, "utf8");
  if (aBuf.length !== bBuf.length) return false;
  return timingSafeEqual(aBuf, bBuf);
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function sanitizeFilename(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const base = basename(raw.replace(/\\/g, "/")).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
  if (!base || base === "." || base === "..") return fallback;
  return base;
}

type CapturePayload = {
  visitId: string;
  itemId?: string;
  partId?: string;
  exp: number;
};

export function signCaptureToken(
  secret: Buffer,
  visitId: string,
  itemId?: string,
  partId?: string,
  ttlMs = CAPTURE_TOKEN_TTL_MS
): string {
  const payload: CapturePayload = { visitId, exp: Date.now() + ttlMs };
  if (itemId) payload.itemId = itemId;
  if (partId) payload.partId = partId;
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyCaptureToken(
  secret: Buffer,
  token: string
): { visitId: string; itemId?: string; partId?: string } | null {
  if (!token || typeof token !== "string") return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot === token.length - 1) return null;
  const encoded = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac("sha256", secret).update(encoded).digest("base64url");
  if (!safeEqual(sig, expected)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Partial<CapturePayload>;
    if (
      typeof parsed.visitId !== "string" ||
      !parsed.visitId ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }
    const result: { visitId: string; itemId?: string; partId?: string } = { visitId: parsed.visitId };
    if (typeof parsed.itemId === "string" && parsed.itemId) result.itemId = parsed.itemId;
    if (typeof parsed.partId === "string" && parsed.partId) result.partId = parsed.partId;
    return result;
  } catch {
    return null;
  }
}
