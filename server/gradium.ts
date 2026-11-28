import type { Blocker } from "./gate.ts";
import { HttpError, maskPii } from "./security.ts";

const DEFAULT_BASE_URL = "https://api.gradium.ai/api";
const DEFAULT_VOICE_ID = "Bla6SbVMczYnOhfK";
const MAX_TTS_CHARS = 1400;

function getApiKey(): string {
  const key = process.env.GRADIUM_API_KEY?.trim();
  if (!key) {
    throw new HttpError(503, "Gradium voice is not configured yet (GRADIUM_API_KEY missing)");
  }
  return key;
}

function getBaseUrl(): string {
  return (process.env.GRADIUM_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, "");
}

export function buildBlockerSpeechText(blockers: Blocker[]): string {
  if (blockers.length === 0) {
    return "Safe to leave. All required items and photos are verified.";
  }

  const parts: string[] = [
    `Do not leave yet. You have ${blockers.length} ${blockers.length === 1 ? "blocker" : "blockers"}.`,
  ];

  const grouped = new Map<string, Blocker[]>();
  for (const b of blockers) {
    const list = grouped.get(b.owner) ?? [];
    list.push(b);
    grouped.set(b.owner, list);
  }

  for (const [owner, list] of grouped.entries()) {
    const items = list
      .slice(0, 4)
      .map((b) => b.title)
      .join(", ");
    parts.push(`${owner}: ${items}.`);
  }

  const text = parts.join(" ").trim();
  return text.length > MAX_TTS_CHARS ? `${text.slice(0, MAX_TTS_CHARS - 3)}...` : text;
}

export function parseGradiumAsrNdjson(ndjson: string): string {
  const chunks: string[] = [];
  for (const rawLine of ndjson.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    let msg: { type?: string; text?: string; message?: string };
    try {
      msg = JSON.parse(line) as { type?: string; text?: string; message?: string };
    } catch {
      continue;
    }
    if (msg.type === "error") {
      throw new HttpError(502, `Gradium ASR error: ${maskPii(msg.message ?? "unknown")}`);
    }
    if (msg.type === "text" && typeof msg.text === "string" && msg.text.trim()) {
      chunks.push(msg.text.trim());
    }
  }
  return chunks.join(" ").replace(/\s+/g, " ").trim();
}

export async function synthesizeSpeechWav(text: string): Promise<Buffer> {
  const apiKey = getApiKey();
  const cleanText = text.trim().slice(0, MAX_TTS_CHARS);
  if (!cleanText) {
    throw new HttpError(400, "Text is required for speech synthesis");
  }

  const url = `${getBaseUrl()}/speech/tts`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      text: cleanText,
      voice_id: process.env.GRADIUM_VOICE_ID?.trim() || DEFAULT_VOICE_ID,
      output_format: "wav",
      only_audio: true,
      model_name: "default",
    }),
    signal: AbortSignal.timeout(30_000),
  });

  if (!res.ok) {
    const errText = maskPii((await res.text().catch(() => "")).slice(0, 200));
    throw new HttpError(502, `Gradium TTS failed (${res.status}): ${errText}`);
  }

  const arrayBuf = await res.arrayBuffer();
  return Buffer.from(arrayBuf);
}

export async function transcribeAudioWav(
  audioBytes: Buffer,
  contentType: "audio/wav" | "audio/ogg" | "audio/opus" = "audio/wav",
  language = "en"
): Promise<string> {
  const apiKey = getApiKey();
  if (audioBytes.length < 44) {
    throw new HttpError(400, "Audio clip is empty or too short");
  }

  const jsonConfig = encodeURIComponent(JSON.stringify({ language }));
  const url = `${getBaseUrl()}/speech/asr?json_config=${jsonConfig}`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "Content-Type": contentType,
    },
    body: new Uint8Array(audioBytes),
    signal: AbortSignal.timeout(45_000),
  });

  const bodyText = await res.text();
  if (!res.ok) {
    throw new HttpError(502, `Gradium ASR failed (${res.status}): ${maskPii(bodyText.slice(0, 200))}`);
  }

  return parseGradiumAsrNdjson(bodyText);
}
