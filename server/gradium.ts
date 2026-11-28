import type { Flag, FlatItem, ItemResult } from "../shared/types.ts";
import type { Blocker } from "./gate.ts";
import { generateJson } from "./gemini.ts";
import { HttpError, maskPii } from "./security.ts";
import type { VisitState } from "./state.ts";

const SPEECH_SUMMARY_SCHEMA: Record<string, unknown> = {
  type: "OBJECT",
  required: ["script"],
  properties: {
    script: { type: "STRING" },
  },
};

const VOICE_ANSWER_SCHEMA: Record<string, unknown> = {
  type: "OBJECT",
  required: ["answer", "updates"],
  properties: {
    answer: { type: "STRING" },
    updates: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["itemId"],
        properties: {
          itemId: { type: "STRING" },
          partIds: { type: "ARRAY", items: { type: "STRING" } },
          text: { type: "STRING" },
          notApplicableReason: { type: "STRING" },
        },
      },
    },
  },
};

export type VoiceVisitUpdate = {
  itemId: string;
  partIds?: string[];
  text?: string;
  notApplicableReason?: string;
};

export type VoiceQaResult = {
  answer: string;
  updates: VoiceVisitUpdate[];
};

const DIARIZE_SCHEMA: Record<string, unknown> = {
  type: "OBJECT",
  required: ["turns"],
  properties: {
    turns: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["speaker", "text", "offsetSeconds"],
        properties: {
          speaker: { type: "STRING", enum: ["Consultant", "Homeowner"] },
          text: { type: "STRING" },
          offsetSeconds: { type: "NUMBER" },
        },
      },
    },
  },
};

export type DiarizedTurn = {
  speaker: "Consultant" | "Homeowner";
  text: string;
  offsetSeconds: number;
};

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

export async function summarizeBlockersForSpeech(
  blockers: Blocker[],
  clientName?: string
): Promise<string> {
  if (blockers.length === 0) {
    const place = clientName ? ` at ${clientName}` : "";
    return `All clear${place}. Every required checklist item and photo is verified, so you are good to leave.`;
  }

  if (!process.env.GEMINI_API_KEY) {
    return buildBlockerSpeechText(blockers);
  }

  try {
    const compact = blockers.slice(0, 14).map((b) => ({
      owner: b.owner,
      kind: b.kind,
      title: b.title,
      reason: b.reason,
    }));

    const prompt = [
      "You are a calm, helpful field copilot speaking aloud to a solar and heat pump consultant who is about to leave a customer's house.",
      `Client: ${clientName || "this site visit"}`,
      `Remaining blockers (${blockers.length} total): ${JSON.stringify(compact)}`,
      "Write a short, natural spoken update (2 to 3 conversational sentences, maximum 55 words).",
      "Rules:",
      "- Start clearly: let them know they cannot leave yet and give the total count.",
      "- Group similar items naturally instead of reading raw checklist titles or repeating words (for example: 'You still need three photos of the boiler room and the meter cabinet, and ask the homeowner to confirm property ownership').",
      "- Plain spoken English only. No bullet points, no colons, no field codes, no markdown.",
    ].join("\n");

    const res = await generateJson<{ script: string }>({
      thinking: "low",
      timeoutMs: 12_000,
      parts: [{ text: prompt }],
      schema: SPEECH_SUMMARY_SCHEMA,
    });

    const script = res.data?.script?.replace(/\s+/g, " ").trim();
    if (script && script.length >= 12) {
      return script.length > MAX_TTS_CHARS ? `${script.slice(0, MAX_TTS_CHARS - 3)}...` : script;
    }
  } catch {
    // Fall back to deterministic summary if Gemini is temporarily unavailable.
  }

  return buildBlockerSpeechText(blockers);
}

export type VisitQaContext = {
  clientName: string;
  blockers: Blocker[];
  flags: Flag[];
  items: FlatItem[];
  results: ItemResult[];
};

export async function answerVisitQuestion(
  question: string,
  ctx: VisitQaContext
): Promise<VoiceQaResult> {
  const cleanQ = question.trim();
  if (!cleanQ) {
    throw new HttpError(400, "Question is required");
  }

  if (!process.env.GEMINI_API_KEY) {
    return { answer: buildBlockerSpeechText(ctx.blockers), updates: [] };
  }

  const itemById = new Map(ctx.items.map((it) => [it.id, it]));
  const summarizedItems = ctx.results
    .filter((r) => r.status !== "missing")
    .slice(0, 45)
    .map((r) => {
      const it = itemById.get(r.itemId);
      if (!it) return null;
      const partMap = new Map(it.parts.map((p) => [p.id, p.text]));
      const value =
        r.status === "not_applicable"
          ? `Not applicable (${r.note || "excluded"})`
          : it.type === "Image"
            ? `${r.images.length} of ${it.parts.length || 1} photo(s) attached`
            : r.partIds.length > 0
              ? r.partIds.map((id) => partMap.get(id) ?? id).join(", ")
              : r.text || r.note || r.status;
      return {
        block: it.blockName,
        title: it.title,
        status: r.status,
        value,
      };
    })
    .filter(Boolean);

  const editableSchema = ctx.items
    .filter((it) => it.type === "Radio" || it.type === "Checkbox" || it.type === "Freetext" || it.type === "Image")
    .slice(0, 45)
    .map((it) => ({
      itemId: it.id,
      type: it.type,
      title: it.title,
      parts: it.parts.map((p) => ({ id: p.id, text: p.text })),
    }));

  const prompt = [
    "You are VisitProof, a calm and concise voice copilot for a solar and heat pump consultant on a customer site visit.",
    `Client: ${ctx.clientName || "Site visit"}`,
    `Open blockers (${ctx.blockers.length}): ${JSON.stringify(
      ctx.blockers.slice(0, 15).map((b) => ({
        itemId: b.itemId,
        owner: b.owner,
        kind: b.kind,
        title: b.title,
        reason: b.reason,
      }))
    )}`,
    `Risk flags (${ctx.flags.length}): ${JSON.stringify(
      ctx.flags.slice(0, 10).map((f) => ({ level: f.level, text: f.text }))
    )}`,
    `Checked checklist items: ${JSON.stringify(summarizedItems)}`,
    `Editable checklist schema (for applying updates): ${JSON.stringify(editableSchema)}`,
    `Consultant message: ${cleanQ}`,
    "Rules:",
    "- You can BOTH answer questions AND update checklist items when the consultant reports a new fact, measurement, confirmation, or asks to change/mark N/A an item.",
    "- If the consultant is only asking a question, return updates: [].",
    "- If the consultant provides a value or asks to update/mark N/A an item, include exact matching entries in updates:",
    "  - For Radio: set itemId and partIds with 1 exact part id from Editable checklist schema.",
    "  - For Checkbox: set itemId and partIds with 1 or more exact part ids.",
    "  - For Freetext: set itemId and text.",
    "  - To mark ANY item (including Image) not applicable: set itemId and a short notApplicableReason.",
    "  - Never invent itemIds or partIds. Only update items the consultant clearly asked to update or confirmed.",
    "- answer: 1 to 3 short, natural spoken sentences (maximum 65 words). If you updated anything, confirm clearly what was updated. Plain spoken English only, no markdown, no bullet points, no colons, no field IDs.",
  ].join("\n");

  const res = await generateJson<{ answer: string; updates?: VoiceVisitUpdate[] }>({
    thinking: "low",
    timeoutMs: 15_000,
    parts: [{ text: prompt }],
    schema: VOICE_ANSWER_SCHEMA,
  });

  const rawAnswer = res.data?.answer?.replace(/\s+/g, " ").trim();
  const answer = !rawAnswer
    ? buildBlockerSpeechText(ctx.blockers)
    : rawAnswer.length > MAX_TTS_CHARS
      ? `${rawAnswer.slice(0, MAX_TTS_CHARS - 3)}...`
      : rawAnswer;

  const updates = Array.isArray(res.data?.updates) ? res.data.updates : [];
  return { answer, updates };
}

export async function applyVoiceUpdates(
  state: VisitState,
  updates: VoiceVisitUpdate[]
): Promise<number> {
  if (!Array.isArray(updates) || updates.length === 0) return 0;
  let applied = 0;
  const itemById = new Map(state.items.map((i) => [i.id, i]));

  for (const upd of updates) {
    if (!upd || typeof upd.itemId !== "string") continue;
    const item = itemById.get(upd.itemId);
    if (!item) continue;

    if (typeof upd.notApplicableReason === "string" && upd.notApplicableReason.trim()) {
      await state.setOverride({
        itemId: item.id,
        notApplicableReason: upd.notApplicableReason.trim().slice(0, 240),
      });
      applied++;
      continue;
    }

    if (item.type === "Radio" || item.type === "Checkbox") {
      if (!Array.isArray(upd.partIds) || upd.partIds.length === 0) continue;
      const validIds = new Set(item.parts.map((p) => p.id));
      const selected = upd.partIds.filter((id): id is string => typeof id === "string" && validIds.has(id));
      if (selected.length === 0) continue;
      await state.setOverride({
        itemId: item.id,
        partIds: item.type === "Radio" ? selected.slice(0, 1) : selected,
      });
      applied++;
      continue;
    }

    if (item.type === "Freetext") {
      if (typeof upd.text !== "string" || !upd.text.trim()) continue;
      await state.setOverride({
        itemId: item.id,
        text: upd.text.trim().slice(0, 400),
      });
      applied++;
    }
  }

  return applied;
}

export async function diarizeAudioToTurns(
  audioBytes: Buffer,
  mimeType: "audio/wav" | "audio/ogg" | "audio/opus" = "audio/wav",
  gradiumHintText?: string
): Promise<DiarizedTurn[]> {
  if (audioBytes.length < 44 && !gradiumHintText?.trim()) {
    throw new HttpError(400, "Audio clip is empty or too short");
  }

  if (process.env.GEMINI_API_KEY && audioBytes.length >= 44) {
    try {
      const promptLines = [
        "You are transcribing and diarizing a live audio recording from a residential solar and heat pump site visit.",
        "Listen carefully to the distinct human voices AND conversational roles to split the audio into chronological turns.",
        "Allowed speaker labels ONLY: 'Consultant' or 'Homeowner'.",
        "- 'Consultant': the technical advisor/installer asking checklist questions, taking measurements, inspecting the boiler, roof, or meter cabinet, or dictating field notes.",
        "- 'Homeowner': the resident answering questions about their home, existing heating system, ownership, bills, or preferences.",
        "Rules:",
        "- Keep every turn verbatim and concise. Do not invent words that were not spoken.",
        "- If only one person is speaking (for example a solo voice note), label them based on role (default 'Consultant').",
        "- Set offsetSeconds to the approximate start second of each turn within this clip (starting at 0).",
        "- If no intelligible speech is present, return an empty turns array.",
      ];
      if (gradiumHintText?.trim()) {
        promptLines.push(`Live STT reference transcript (use as a helpful hint, but trust the audio): "${gradiumHintText.trim()}"`);
      }

      const res = await generateJson<{ turns: DiarizedTurn[] }>({
        thinking: "low",
        timeoutMs: 30_000,
        parts: [
          { text: promptLines.join("\n") },
          { inline_data: { mime_type: mimeType, data: audioBytes.toString("base64") } },
        ],
        schema: DIARIZE_SCHEMA,
      });

      const cleaned = (res.data?.turns ?? [])
        .filter((t) => t && typeof t.text === "string" && t.text.trim().length > 0)
        .map((t, idx) => ({
          speaker: (t.speaker === "Homeowner" ? "Homeowner" : "Consultant") as "Consultant" | "Homeowner",
          text: t.text.replace(/\s+/g, " ").trim(),
          offsetSeconds:
            typeof t.offsetSeconds === "number" && Number.isFinite(t.offsetSeconds) && t.offsetSeconds >= 0
              ? Math.round(t.offsetSeconds)
              : idx * 4,
        }));

      if (cleaned.length > 0) {
        return cleaned;
      }
    } catch {
      // Fall back to Gradium ASR below if Gemini audio fails.
    }
  }

  const fallbackText =
    gradiumHintText?.trim() || (audioBytes.length >= 44 ? await transcribeAudioWav(audioBytes, mimeType, "en") : "");
  if (!fallbackText) {
    return [];
  }
  return [{ speaker: "Consultant", text: fallbackText, offsetSeconds: 0 }];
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
