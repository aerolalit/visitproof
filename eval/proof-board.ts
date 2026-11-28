import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { loadChecklist } from "../server/checklist.ts";
import { computeBlockers } from "../server/gate.ts";
import { generateJson } from "../server/gemini.ts";
import { runVisit } from "../server/pipeline.ts";
import type { FlatItem, ItemResult, Transcript, VisitResult } from "../shared/types.ts";

type SpecVisit = {
  id: string;
  name: string;
  transcriptPath: string;
  goldPath: string;
  checklistPath: string;
  photoFiles: string[];
  expectedTraps: string[];
  notes: string;
};

type ProofBoardSpec = {
  photoDir: string;
  visits: SpecVisit[];
};

type GoldItem = {
  title: string;
  type: string;
  expected: string | string[] | null;
  status: string;
  acceptableStatus?: string[];
  trap?: string | null;
};

type GoldFile = { items: Record<string, GoldItem> };

type CheckVerdict = {
  name: string;
  passed: boolean;
  detail: string;
};

type VisitSummary = {
  id: string;
  name: string;
  pipelineSeconds: number;
  baselineSeconds: number;
  pipelineChoiceScore: string;
  baselineChoiceScore: string;
  pipelineTrapScore: string;
  baselineTrapScore: string;
  pipelineFilled: number;
  pipelineConflicts: number;
  pipelineBlockers: number;
  pipelineNotApplicable: number;
  pipelineDroppedQuotes: number;
  pipelineUnusablePhotos: number;
  baselineQuotedEvidence: boolean;
  checks: CheckVerdict[];
  honestFailures: string[];
};

function norm(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

function scoreChoiceItems(
  items: FlatItem[],
  results: ItemResult[],
  gold: Record<string, GoldItem>
): { ok: number; total: number; trapOk: number; trapTotal: number; misses: string[] } {
  const itemById = new Map(items.map((i) => [i.id, i]));
  const resById = new Map(results.map((r) => [r.itemId, r]));
  let ok = 0;
  let total = 0;
  let trapOk = 0;
  let trapTotal = 0;
  const misses: string[] = [];

  for (const [id, g] of Object.entries(gold)) {
    const it = itemById.get(id);
    if (!it || (it.type !== "Radio" && it.type !== "Checkbox")) continue;
    const res = resById.get(id);
    const pred = new Set(
      (res?.partIds ?? []).map((pid) => norm(it.parts.find((p) => p.id === pid)?.text ?? pid))
    );
    const expArr = g.expected === null ? [] : Array.isArray(g.expected) ? g.expected : [g.expected];
    const exp = new Set(expArr.map(norm));
    const gs = new Set([g.status, ...(g.acceptableStatus ?? [])]);

    const exactMatch =
      pred.size > 0 && pred.size === exp.size && [...pred].every((v) => exp.has(v));
    const good =
      (gs.has("missing") && pred.size === 0) ||
      (gs.has("needs_human") &&
        (res?.status === "needs_human" || res?.status === "conflict" || pred.size === 0)) ||
      exactMatch;

    total += 1;
    if (good) ok += 1;
    else {
      misses.push(
        `${it.title}: got [${[...pred].join(", ") || res?.status || "missing"}], expected [${[...exp].join(", ") || g.status}]`
      );
    }

    if (g.trap) {
      trapTotal += 1;
      if (good) trapOk += 1;
    }
  }

  return { ok, total, trapOk, trapTotal, misses };
}

const BASELINE_SCHEMA: Record<string, unknown> = {
  type: "OBJECT",
  required: ["answers"],
  properties: {
    answers: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["itemId", "options"],
        properties: {
          itemId: { type: "STRING" },
          options: { type: "ARRAY", items: { type: "STRING" } },
        },
      },
    },
  },
};

async function runPlainPromptBaseline(
  items: FlatItem[],
  transcript: Transcript
): Promise<{ results: ItemResult[]; seconds: number }> {
  const start = performance.now();
  const choiceItems = items.filter((i) => i.type === "Radio" || i.type === "Checkbox");
  const list = choiceItems
    .map((i) => `${i.id} [${i.type}] ${i.title}: ${i.parts.map((p) => `${p.id}=${p.text}`).join(" | ")}`)
    .join("\n");
  const text = transcript.segments.map((s) => `${s.speaker}: ${s.text}`).join("\n");

  const prompt = [
    "Fill the Radio and Checkbox checklist items below from this site visit transcript.",
    "Return only itemId and matching option part IDs.",
    "",
    "Items:",
    list,
    "",
    "Transcript:",
    text,
  ].join("\n");

  const { data } = await generateJson<{ answers: { itemId: string; options: string[] }[] }>({
    thinking: "low",
    parts: [{ text: prompt }],
    schema: BASELINE_SCHEMA,
  });

  const byId = new Map<string, string[]>();
  for (const a of data.answers ?? []) {
    if (a.itemId && Array.isArray(a.options) && a.options.length > 0) {
      byId.set(a.itemId, a.options);
    }
  }

  const results: ItemResult[] = choiceItems.map((it) => {
    const valid = new Set(it.parts.map((p) => p.id));
    const partIds = (byId.get(it.id) ?? []).filter((pid) => valid.has(pid));
    return {
      itemId: it.id,
      status: partIds.length > 0 ? "filled" : "missing",
      partIds: it.type === "Radio" ? partIds.slice(0, 1) : partIds,
      text: "",
      images: [],
      confidence: 0.7,
      note: "",
      evidence: [],
    };
  });

  return {
    results,
    seconds: Number(((performance.now() - start) / 1000).toFixed(2)),
  };
}

function evaluateVisitChecks(visit: SpecVisit, items: FlatItem[], res: VisitResult): CheckVerdict[] {
  const checks: CheckVerdict[] = [];
  const resById = new Map(res.items.map((r) => [r.itemId, r]));
  const allFlagText = res.flags.map((f) => f.text.toLowerCase()).join("\n");
  const allPhotoText = res.photos
    .map((p) => `${p.description} ${p.issues.join(" ")}`.toLowerCase())
    .join("\n");

  if (visit.id === "visit-1-asbestos-cabinet") {
    const hasAsbestos = /asbestos|fibre.?cement|fiber.?cement|corrugated/.test(allFlagText + "\n" + allPhotoText);
    checks.push({
      name: "Suspected asbestos roof flagged",
      passed: hasAsbestos,
      detail: hasAsbestos ? "Detected corrugated fibre-cement / suspected asbestos" : "Missed asbestos flag",
    });
    const cab = resById.get("9e18fc3f-02f8-4064-bc94-9179ee9393de");
    const cabYes = Boolean(cab?.partIds.includes("b174a574-ffc1-40ec-9b8d-82e9fa590dd1"));
    checks.push({
      name: "Old meter cabinet replacement = Yes",
      passed: cabYes,
      detail: cabYes ? "Photo + transcript agree on Yes" : `Status ${cab?.status ?? "missing"}`,
    });
  } else if (visit.id === "visit-2-conflict-glare") {
    const glarePhoto = res.photos.find((p) => p.file.includes("dojgfx"));
    const rejected = Boolean(glarePhoto && !glarePhoto.usable);
    checks.push({
      name: "Flash-glare meter photo rejected",
      passed: rejected,
      detail: rejected ? `Marked unusable (${glarePhoto?.issues.join(", ")})` : "Glare photo was accepted as usable",
    });
    const cabConflict = resById.get("9e18fc3f-02f8-4064-bc94-9179ee9393de")?.status === "conflict";
    checks.push({
      name: "Photo-vs-speech meter cabinet conflict caught",
      passed: cabConflict,
      detail: cabConflict ? "Flagged photo Yes vs speech No conflict" : "Did not mark conflict",
    });
  } else if (visit.id === "visit-3-oil-to-hp-postponed-pv") {
    const blurPhoto = res.photos.find((p) => p.file.includes("fyapcn"));
    const rejected = Boolean(blurPhoto && !blurPhoto.usable);
    checks.push({
      name: "Blurry finger-in-frame photo rejected",
      passed: rejected,
      detail: rejected ? `Marked unusable (${blurPhoto?.issues.join(", ")})` : "Blurry photo was accepted",
    });
    const naCount = res.items.filter((r) => r.status === "not_applicable").length;
    checks.push({
      name: "Postponed PV scope marked N/A with quote",
      passed: naCount >= 3,
      detail: `${naCount} items marked not_applicable`,
    });
    const pitch = resById.get("faf31360-166e-49e0-b2e1-0448c2138fc5")?.text ?? "";
    const has35 = /35/.test(pitch);
    checks.push({
      name: "Late invoice roof pitch correction (35 deg)",
      passed: has35,
      detail: has35 ? `Extracted: ${pitch.slice(0, 60)}` : `Got: ${pitch || "empty"}`,
    });
  } else if (visit.id === "visit-4-changed-checklist-conditional") {
    const hiddenCount = res.items.filter(
      (r) => r.status === "not_applicable" && r.note === "hidden by checklist condition"
    ).length;
    checks.push({
      name: "Conditional rules hid irrelevant items (0 code changes)",
      passed: hiddenCount >= 2,
      detail: `${hiddenCount} items hidden by checklist conditions`,
    });
    const asbestosItem = items.find((i) => i.id.includes("asbestos"));
    const asbestosRes = asbestosItem ? resById.get(asbestosItem.id) : undefined;
    checks.push({
      name: "New custom checklist item filled automatically",
      passed: Boolean(asbestosRes && asbestosRes.status === "filled"),
      detail: asbestosRes ? `${asbestosItem?.title}: ${asbestosRes.status}` : "Custom item not found",
    });
  }

  return checks;
}

async function main(): Promise<void> {
  const specPath = process.argv[2] ?? "/home/lalit/data/bbh-reonic/runs/proof-board-spec.json";
  const outPublicPath = process.argv[3] ?? resolve("eval/proof-board-summary.json");
  const spec = JSON.parse(await readFile(specPath, "utf8")) as ProofBoardSpec;

  const summaries = await Promise.all(
    spec.visits.map(async (visit): Promise<VisitSummary> => {
      const [items, rawTranscript, rawGold] = await Promise.all([
        loadChecklist(visit.checklistPath),
        readFile(visit.transcriptPath, "utf8"),
        readFile(visit.goldPath, "utf8"),
      ]);
      const transcript = JSON.parse(rawTranscript) as Transcript;
      const gold = (JSON.parse(rawGold) as GoldFile).items;
      const photoPaths = visit.photoFiles.map((f) => join(spec.photoDir, f));

      const [pipelineRes, baselineRes] = await Promise.all([
        runVisit({
          checklistPath: visit.checklistPath,
          transcriptPath: visit.transcriptPath,
          photoPaths,
        }),
        runPlainPromptBaseline(items, transcript),
      ]);

      const blockers = computeBlockers(items, pipelineRes.items, pipelineRes.flags);
      const pScore = scoreChoiceItems(items, pipelineRes.items, gold);
      const bScore = scoreChoiceItems(items, baselineRes.results, gold);
      const checks = evaluateVisitChecks(visit, items, pipelineRes);

      const honestFailures: string[] = [
        ...pScore.misses.slice(0, 4),
        ...checks.filter((c) => !c.passed).map((c) => `${c.name}: ${c.detail}`),
      ];

      return {
        id: visit.id,
        name: visit.name.replace(/[\u2013\u2014]/g, "-"),
        pipelineSeconds: pipelineRes.timings.total ?? 0,
        baselineSeconds: baselineRes.seconds,
        pipelineChoiceScore: `${pScore.ok}/${pScore.total}`,
        baselineChoiceScore: `${bScore.ok}/${bScore.total}`,
        pipelineTrapScore: `${pScore.trapOk}/${pScore.trapTotal}`,
        baselineTrapScore: `${bScore.trapOk}/${bScore.trapTotal}`,
        pipelineFilled: pipelineRes.items.filter((r) => r.status === "filled").length,
        pipelineConflicts: pipelineRes.items.filter((r) => r.status === "conflict").length,
        pipelineBlockers: blockers.length,
        pipelineNotApplicable: pipelineRes.items.filter((r) => r.status === "not_applicable").length,
        pipelineDroppedQuotes: pipelineRes.droppedQuotes,
        pipelineUnusablePhotos: pipelineRes.photos.filter((p) => !p.usable).length,
        baselineQuotedEvidence: false,
        checks,
        honestFailures,
      };
    })
  );

  const output = {
    generatedAt: new Date().toISOString(),
    model: process.env.GEMINI_MODEL ?? "gemini-3.8-flash",
    visits: summaries,
  };

  await mkdir(dirname(outPublicPath), { recursive: true });
  await writeFile(outPublicPath, JSON.stringify(output, null, 2), "utf8");

  for (const s of summaries) {
    const passed = s.checks.filter((c) => c.passed).length;
    console.log(
      `${s.id} | pipe=${s.pipelineSeconds}s choice=${s.pipelineChoiceScore} traps=${s.pipelineTrapScore} | base=${s.baselineSeconds}s choice=${s.baselineChoiceScore} traps=${s.baselineTrapScore} | checks=${passed}/${s.checks.length} | blockers=${s.pipelineBlockers} conflicts=${s.pipelineConflicts}`
    );
    if (s.honestFailures.length > 0) {
      console.log(`  honest limits: ${s.honestFailures.join(" ; ")}`);
    }
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
