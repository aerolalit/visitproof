import type { Candidate, Evidence, Flag, FlatItem, Segment, Transcript } from "../shared/types.ts";
import { generateJson } from "./gemini.ts";

const TRANSCRIPT_ITEM_TYPES = new Set(["Radio", "Checkbox", "Freetext"]);

type RawTranscriptResponse = {
  answers: {
    item: string;
    options: string[];
    text: string;
    notApplicable: boolean;
    confidence: number;
    note: string;
    evidence: { segment: number; quote: string }[];
  }[];
  flags: {
    level: "high" | "medium" | "low";
    text: string;
    items: string[];
    evidence: { segment: number; quote: string }[];
  }[];
};

const TRANSCRIPT_SCHEMA: Record<string, unknown> = {
  type: "OBJECT",
  required: ["answers", "flags"],
  properties: {
    answers: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["item", "options", "text", "notApplicable", "confidence", "note", "evidence"],
        properties: {
          item: { type: "STRING" },
          options: { type: "ARRAY", items: { type: "STRING" } },
          text: { type: "STRING" },
          notApplicable: { type: "BOOLEAN" },
          confidence: { type: "NUMBER" },
          note: { type: "STRING" },
          evidence: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              required: ["segment", "quote"],
              properties: {
                segment: { type: "INTEGER" },
                quote: { type: "STRING" },
              },
            },
          },
        },
      },
    },
    flags: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["level", "text", "items", "evidence"],
        properties: {
          level: { type: "STRING", enum: ["high", "medium", "low"] },
          text: { type: "STRING" },
          items: { type: "ARRAY", items: { type: "STRING" } },
          evidence: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              required: ["segment", "quote"],
              properties: {
                segment: { type: "INTEGER" },
                quote: { type: "STRING" },
              },
            },
          },
        },
      },
    },
  },
};

function formatTime(timeSeconds: number): string {
  const total = Math.max(0, Math.floor(timeSeconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function verifyEvidence(
  rawEvidence: { segment: number; quote: string }[],
  segments: Segment[],
  normalizedSegments: string[]
): { evidence: Evidence[]; dropped: number } {
  const evidence: Evidence[] = [];
  let dropped = 0;

  for (const ev of rawEvidence) {
    const normQuote = normalizeText(ev.quote ?? "");
    if (!normQuote) {
      dropped++;
      continue;
    }

    let matchedIndex = -1;
    if (
      Number.isInteger(ev.segment) &&
      ev.segment >= 0 &&
      ev.segment < segments.length &&
      normalizedSegments[ev.segment].includes(normQuote)
    ) {
      matchedIndex = ev.segment;
    } else {
      for (let i = 0; i < normalizedSegments.length; i++) {
        if (normalizedSegments[i].includes(normQuote)) {
          matchedIndex = i;
          break;
        }
      }
    }

    if (matchedIndex === -1) {
      dropped++;
      continue;
    }

    evidence.push({
      kind: "quote",
      segmentIndex: matchedIndex,
      timeSeconds: segments[matchedIndex].timeSeconds,
      quote: ev.quote,
    });
  }

  return { evidence, dropped };
}

function buildBlockPrompt(blockName: string, blockItems: FlatItem[], transcriptLines: string): {
  prompt: string;
  itemMap: Map<string, { item: FlatItem; optionMap: Map<string, string> }>;
} {
  const itemMap = new Map<string, { item: FlatItem; optionMap: Map<string, string> }>();
  const itemLines: string[] = [];

  blockItems.forEach((item, idx) => {
    const shortId = `i${idx + 1}`;
    const optionMap = new Map<string, string>();
    const header = `${shortId} [${item.type}] (${item.segmentName}) ${item.title}`;
    const desc = item.description ? ` — ${item.description}` : "";
    if (item.parts.length > 0) {
      const opts = item.parts
        .map((p, pIdx) => {
          const optId = `o${pIdx + 1}`;
          optionMap.set(optId, p.id);
          return `${optId}: ${p.text}`;
        })
        .join(" | ");
      itemLines.push(`${header}${desc}\n  Options: ${opts}`);
    } else {
      itemLines.push(`${header}${desc}`);
    }
    itemMap.set(shortId, { item, optionMap });
  });

  const prompt = [
    `You are extracting checklist answers for block "${blockName}" from a site-visit transcript.`,
    "Rules:",
    "- Extract ONLY facts stated during this visit about this customer's property/project.",
    "- Later corrections and actual measurements beat earlier guesses; explain this in `note`.",
    "- Statements about other people's houses, advertisements, or played videos do NOT count.",
    "- The consultant's sales wish or suggestion is NOT the customer's wish unless the customer agrees.",
    "- Omit items that nobody discussed. Do NOT answer \"No\" by inference when nobody explicitly stated \"No\" for this customer (e.g., planning to get offers later is not an explicit \"No\" to having a competing offer).",
    "- NEVER answer \"Photo quality check\" items from speech alone; photo quality can only be verified from actual photos, so always omit them here.",
    "- If a stated fact does not cleanly match any listed option (for example, a mid-terrace house when only single-family, semi-detached, or multi-family are listed), either omit it or pick the closest fit with confidence below 0.5 so a human verifies it; never pick a wrong option at high confidence.",
    "- Set `notApplicable: true` (with a supporting quote) ONLY when the customer excludes or postpones that scope AND did not answer that specific question. If the customer explicitly stated a building fact (such as scaffolding access or roof tiles), extract that answer.",
    "- Every quote MUST be copied verbatim from a single transcript segment, with its exact segment index.",
    "- For Radio items select at most one option id (o1, o2...). For Checkbox items select all applicable option ids. For Freetext items fill `text` and leave `options` empty.",
    "- Add `flags` for important risks, contradictions, customer concerns, or follow-ups noticed in the transcript.",
    "",
    "Checklist items:",
    ...itemLines,
    "",
    "Transcript:",
    transcriptLines,
  ].join("\n");

  return { prompt, itemMap };
}

export async function analyzeTranscript(
  items: FlatItem[],
  transcript: Transcript
): Promise<{ candidates: Candidate[]; flags: Flag[]; droppedQuotes: number; tokens: number }> {
  if (transcript.segments.length === 0) {
    return { candidates: [], flags: [], droppedQuotes: 0, tokens: 0 };
  }

  // One call per segment (or per block) runs in parallel, so the slowest call sets the latency.
  const groupBySegment = (process.env.TRANSCRIPT_GROUP ?? "segment") === "segment";
  const byBlock = new Map<string, FlatItem[]>();
  for (const item of items) {
    if (!TRANSCRIPT_ITEM_TYPES.has(item.type)) continue;
    const key = groupBySegment ? `${item.blockIndex}/${item.segmentName}` : `${item.blockIndex}`;
    const list = byBlock.get(key) ?? [];
    list.push(item);
    byBlock.set(key, list);
  }

  if (byBlock.size === 0) {
    return { candidates: [], flags: [], droppedQuotes: 0, tokens: 0 };
  }

  const transcriptLines = transcript.segments
    .map((seg, i) => `[${i}] ${formatTime(seg.timeSeconds)} ${seg.speaker}: ${seg.text}`)
    .join("\n");
  const normalizedSegments = transcript.segments.map((seg) => normalizeText(seg.text));

  const blockEntries = [...byBlock.entries()];

  const blockResults = await Promise.all(
    blockEntries.map(async ([, blockItems]) => {
      const { prompt, itemMap } = buildBlockPrompt(blockItems[0].blockName, blockItems, transcriptLines);
      const { data, tokens } = await generateJson<RawTranscriptResponse>({
        model: process.env.TRANSCRIPT_MODEL,
        thinking: process.env.TRANSCRIPT_THINKING === "medium" ? "medium" : "low",
        parts: [{ text: prompt }],
        schema: TRANSCRIPT_SCHEMA,
      });

      const candidates: Candidate[] = [];
      const flags: Flag[] = [];
      let droppedQuotes = 0;

      for (const ans of data.answers ?? []) {
        const mapped = itemMap.get(ans.item);
        if (!mapped) continue;

        const verified = verifyEvidence(ans.evidence ?? [], transcript.segments, normalizedSegments);
        droppedQuotes += verified.dropped;
        if (verified.evidence.length === 0) continue;

        const partIds: string[] = [];
        for (const opt of ans.options ?? []) {
          const partId = mapped.optionMap.get(opt);
          if (partId && !partIds.includes(partId)) {
            partIds.push(partId);
          }
        }

        const normalizedPartIds = mapped.item.type === "Radio" ? partIds.slice(0, 1) : partIds;
        const text = mapped.item.type === "Freetext" ? (ans.text ?? "").trim() : "";
        const notApplicable = Boolean(ans.notApplicable);

        if (!notApplicable && normalizedPartIds.length === 0 && !text) continue;

        candidates.push({
          itemId: mapped.item.id,
          source: "transcript",
          partIds: notApplicable ? [] : normalizedPartIds,
          text: notApplicable ? "" : text,
          notApplicable,
          confidence: Math.max(0, Math.min(1, Number(ans.confidence) || 0)),
          note: ans.note ?? "",
          evidence: verified.evidence,
        });
      }

      for (const f of data.flags ?? []) {
        const verified = verifyEvidence(f.evidence ?? [], transcript.segments, normalizedSegments);
        droppedQuotes += verified.dropped;
        const itemIds = (f.items ?? [])
          .map((shortId) => itemMap.get(shortId)?.item.id)
          .filter((id): id is string => Boolean(id));
        const level = f.level === "high" || f.level === "medium" || f.level === "low" ? f.level : "medium";

        flags.push({
          level,
          text: f.text,
          itemIds,
          evidence: verified.evidence,
        });
      }

      return { candidates, flags, droppedQuotes, tokens };
    })
  );

  const candidates: Candidate[] = [];
  const flags: Flag[] = [];
  let droppedQuotes = 0;
  let tokens = 0;

  for (const res of blockResults) {
    candidates.push(...res.candidates);
    flags.push(...res.flags);
    droppedQuotes += res.droppedQuotes;
    tokens += res.tokens;
  }

  return { candidates, flags, droppedQuotes, tokens };
}
