import type { Candidate, Evidence, FlatItem, ItemResult, PhotoAnalysis } from "../shared/types.ts";
import { visibleItemIds } from "./checklist.ts";

const FILLABLE_TYPES = new Set(["Radio", "Checkbox", "Freetext", "Image"]);

function partLabel(item: FlatItem, partId: string): string {
  return item.parts.find((p) => p.id === partId)?.text ?? partId;
}

function bestByConfidence(list: Candidate[]): Candidate | undefined {
  if (list.length === 0) return undefined;
  return list.reduce((best, cur) => (cur.confidence > best.confidence ? cur : best));
}

function emptyResult(itemId: string): ItemResult {
  return {
    itemId,
    status: "missing",
    partIds: [],
    text: "",
    images: [],
    confidence: 0,
    note: "",
    evidence: [],
  };
}

function reconcileImage(item: FlatItem, photos: PhotoAnalysis[]): ItemResult {
  const images: { partId: string; file: string }[] = [];
  const evidence: Evidence[] = [];
  const seen = new Set<string>();
  const confidences: number[] = [];

  for (const photo of photos) {
    if (!photo.usable) continue;
    for (const slot of photo.slots) {
      if (slot.itemId !== item.id || slot.confidence < 0.5) continue;
      const key = `${slot.partId}\0${photo.file}`;
      if (seen.has(key)) continue;
      seen.add(key);
      images.push({ partId: slot.partId, file: photo.file });
      confidences.push(slot.confidence);
      evidence.push({
        kind: "photo",
        file: photo.file,
        note: photo.description || partLabel(item, slot.partId),
        ...(slot.box ? { box: slot.box } : {}),
      });
    }
  }

  const coveredParts = new Set(images.map((img) => img.partId));
  const missingTitles = item.parts.filter((p) => !coveredParts.has(p.id)).map((p) => p.text);
  const allFilled = item.parts.length > 0 && missingTitles.length === 0;
  const confidence =
    confidences.length > 0 ? confidences.reduce((a, b) => a + b, 0) / confidences.length : 0;

  return {
    itemId: item.id,
    status: allFilled ? "filled" : "missing",
    partIds: [],
    text: "",
    images,
    confidence,
    note: missingTitles.length > 0 ? `Missing photos: ${missingTitles.join(", ")}` : "",
    evidence,
  };
}

function reconcileRadio(item: FlatItem, itemCandidates: Candidate[]): ItemResult {
  const valueCandidates = itemCandidates.filter((c) => !c.notApplicable && c.partIds.length > 0);
  const naCandidates = itemCandidates.filter((c) => c.notApplicable);

  const bestTranscript = bestByConfidence(valueCandidates.filter((c) => c.source === "transcript"));
  const bestPhoto = bestByConfidence(valueCandidates.filter((c) => c.source === "photo"));

  if (bestTranscript && bestPhoto && bestPhoto.confidence >= 0.7) {
    const tPart = bestTranscript.partIds[0];
    const pPart = bestPhoto.partIds[0];
    if (tPart !== pPart) {
      return {
        itemId: item.id,
        status: "conflict",
        partIds: [pPart],
        text: "",
        images: [],
        confidence: bestPhoto.confidence,
        note: `Conflict: photo indicates "${partLabel(item, pPart)}", transcript indicates "${partLabel(item, tPart)}"`,
        evidence: [...bestPhoto.evidence, ...bestTranscript.evidence],
      };
    }
    const confidence = Math.max(bestPhoto.confidence, bestTranscript.confidence);
    const notes = [bestPhoto.note, bestTranscript.note].filter(Boolean).join("; ");
    return {
      itemId: item.id,
      status: confidence < 0.5 ? "needs_human" : "filled",
      partIds: [pPart],
      text: "",
      images: [],
      confidence,
      note: notes,
      evidence: [...bestPhoto.evidence, ...bestTranscript.evidence],
    };
  }

  if (valueCandidates.length > 0) {
    const winner =
      bestPhoto && bestPhoto.confidence >= 0.7
        ? bestPhoto
        : bestByConfidence(valueCandidates)!;
    return {
      itemId: item.id,
      status: winner.confidence < 0.5 ? "needs_human" : "filled",
      partIds: [winner.partIds[0]],
      text: "",
      images: [],
      confidence: winner.confidence,
      note: winner.note,
      evidence: [...winner.evidence],
    };
  }

  const bestNa = bestByConfidence(naCandidates);
  if (bestNa) {
    return {
      itemId: item.id,
      status: "not_applicable",
      partIds: [],
      text: "",
      images: [],
      confidence: bestNa.confidence,
      note: bestNa.note,
      evidence: [...bestNa.evidence],
    };
  }

  return emptyResult(item.id);
}

function reconcileCheckbox(item: FlatItem, itemCandidates: Candidate[]): ItemResult {
  const valueCandidates = itemCandidates.filter((c) => !c.notApplicable && c.partIds.length > 0);
  const naCandidates = itemCandidates.filter((c) => c.notApplicable);

  if (valueCandidates.length > 0) {
    const selectedSet = new Set<string>();
    const evidence: Evidence[] = [];
    const notes: string[] = [];
    let maxConf = 0;

    for (const c of valueCandidates) {
      for (const id of c.partIds) selectedSet.add(id);
      evidence.push(...c.evidence);
      if (c.note) notes.push(c.note);
      if (c.confidence > maxConf) maxConf = c.confidence;
    }

    const orderedPartIds = item.parts.map((p) => p.id).filter((id) => selectedSet.has(id));
    return {
      itemId: item.id,
      status: maxConf < 0.5 ? "needs_human" : "filled",
      partIds: orderedPartIds,
      text: "",
      images: [],
      confidence: maxConf,
      note: notes.join("; "),
      evidence,
    };
  }

  const bestNa = bestByConfidence(naCandidates);
  if (bestNa) {
    return {
      itemId: item.id,
      status: "not_applicable",
      partIds: [],
      text: "",
      images: [],
      confidence: bestNa.confidence,
      note: bestNa.note,
      evidence: [...bestNa.evidence],
    };
  }

  return emptyResult(item.id);
}

function reconcileFreetext(item: FlatItem, itemCandidates: Candidate[]): ItemResult {
  const transcriptCandidates = itemCandidates.filter(
    (c) => c.source === "transcript" && !c.notApplicable && c.text.trim().length > 0
  );
  const naCandidates = itemCandidates.filter((c) => c.notApplicable);

  const best = bestByConfidence(transcriptCandidates);
  if (best) {
    return {
      itemId: item.id,
      status: best.confidence < 0.5 ? "needs_human" : "filled",
      partIds: [],
      text: best.text,
      images: [],
      confidence: best.confidence,
      note: best.note,
      evidence: [...best.evidence],
    };
  }

  const bestNa = bestByConfidence(naCandidates);
  if (bestNa) {
    return {
      itemId: item.id,
      status: "not_applicable",
      partIds: [],
      text: "",
      images: [],
      confidence: bestNa.confidence,
      note: bestNa.note,
      evidence: [...bestNa.evidence],
    };
  }

  return emptyResult(item.id);
}

export function reconcile(
  items: FlatItem[],
  candidates: Candidate[],
  photos: PhotoAnalysis[]
): ItemResult[] {
  const allCandidates: Candidate[] = [...candidates];
  const seenCandidates = new Set<Candidate>(candidates);
  for (const photo of photos) {
    if (!photo.usable) continue;
    for (const c of photo.candidates) {
      if (!seenCandidates.has(c)) {
        seenCandidates.add(c);
        allCandidates.push(c);
      }
    }
  }

  const candidatesByItem = new Map<string, Candidate[]>();
  for (const c of allCandidates) {
    const list = candidatesByItem.get(c.itemId) ?? [];
    list.push(c);
    candidatesByItem.set(c.itemId, list);
  }

  const results: ItemResult[] = [];
  const resultMap = new Map<string, ItemResult>();

  for (const item of items) {
    if (!FILLABLE_TYPES.has(item.type)) continue;
    const itemCandidates = candidatesByItem.get(item.id) ?? [];
    let res: ItemResult;

    if (item.type === "Image") {
      res = reconcileImage(item, photos);
    } else if (item.type === "Radio") {
      res = reconcileRadio(item, itemCandidates);
    } else if (item.type === "Checkbox") {
      res = reconcileCheckbox(item, itemCandidates);
    } else {
      res = reconcileFreetext(item, itemCandidates);
    }

    results.push(res);
    resultMap.set(item.id, res);
  }

  const visible = visibleItemIds(items, resultMap);

  // Propagate postponed/excluded block scope (with quote evidence) to missing Image items in that block.
  const blockNaByBlock = new Map<string, { count: number; best: ItemResult }>();
  for (const item of items) {
    const res = resultMap.get(item.id);
    if (!res || res.status !== "not_applicable") continue;
    if (!res.evidence.some((e) => e.kind === "quote")) continue;
    const prev = blockNaByBlock.get(item.blockName);
    if (!prev) {
      blockNaByBlock.set(item.blockName, { count: 1, best: res });
    } else {
      prev.count += 1;
      if (res.confidence > prev.best.confidence) prev.best = res;
    }
  }

  const itemById = new Map<string, FlatItem>(items.map((i) => [i.id, i]));

  return results.map((res) => {
    if (!visible.has(res.itemId)) {
      return {
        itemId: res.itemId,
        status: "not_applicable",
        partIds: [],
        text: "",
        images: [],
        confidence: 1,
        note: "hidden by checklist condition",
        evidence: [],
      };
    }

    const item = itemById.get(res.itemId);
    if (item && item.type === "Image" && res.status === "missing" && res.images.length === 0) {
      const blockNa = blockNaByBlock.get(item.blockName);
      if (blockNa && blockNa.count >= 2) {
        return {
          itemId: res.itemId,
          status: "not_applicable",
          partIds: [],
          text: "",
          images: [],
          confidence: blockNa.best.confidence,
          note: blockNa.best.note || `Scope "${item.blockName}" postponed or excluded`,
          evidence: [...blockNa.best.evidence],
        };
      }
    }

    return res;
  });
}
