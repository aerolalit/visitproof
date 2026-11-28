import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { performance } from "node:perf_hooks";
import type { Flag, Photo, Transcript, VisitResult } from "../shared/types.ts";
import { loadChecklist } from "./checklist.ts";
import { analyzePhotos } from "./photos.ts";
import { reconcile } from "./reconcile.ts";
import { analyzeTranscript } from "./transcript.ts";

export type RunVisitParams = {
  checklistPath: string;
  transcriptPath: string;
  photoPaths: string[];
};

function secondsSince(startMs: number): number {
  return Number(((performance.now() - startMs) / 1000).toFixed(2));
}

export async function runVisit(params: RunVisitParams): Promise<VisitResult> {
  const totalStart = performance.now();
  const [items, rawTranscript] = await Promise.all([
    loadChecklist(params.checklistPath),
    readFile(params.transcriptPath, "utf8"),
  ]);
  const transcript = JSON.parse(rawTranscript) as Transcript;
  const photos: Photo[] = params.photoPaths.map((p) => ({ file: basename(p), path: p }));

  const transcriptStart = performance.now();
  const transcriptPromise = analyzeTranscript(items, transcript).then((res) => ({
    res,
    seconds: secondsSince(transcriptStart),
  }));

  const photosStart = performance.now();
  const photosPromise = analyzePhotos(items, photos).then((res) => ({
    res,
    seconds: secondsSince(photosStart),
  }));

  const [transcriptOut, photosOut] = await Promise.all([transcriptPromise, photosPromise]);

  const photoCandidates = photosOut.res.analyses.flatMap((a) => a.candidates);
  const itemResults = reconcile(
    items,
    [...transcriptOut.res.candidates, ...photoCandidates],
    photosOut.res.analyses
  );

  const itemTitleById = new Map(items.map((i) => [i.id, i.title]));
  const conflictFlags: Flag[] = itemResults
    .filter((r) => r.status === "conflict")
    .map((r) => ({
      level: "high",
      text: `${itemTitleById.get(r.itemId) ?? r.itemId}: ${r.note}`,
      itemIds: [r.itemId],
      evidence: r.evidence,
    }));

  const flags: Flag[] = [
    ...conflictFlags,
    ...transcriptOut.res.flags,
    ...photosOut.res.analyses.flatMap((a) => a.flags),
  ];

  return {
    meetingName: transcript.meetingName,
    items: itemResults,
    flags,
    photos: photosOut.res.analyses,
    droppedQuotes: transcriptOut.res.droppedQuotes,
    timings: {
      transcript: transcriptOut.seconds,
      photos: photosOut.seconds,
      total: secondsSince(totalStart),
    },
    tokens: transcriptOut.res.tokens + photosOut.res.tokens,
  };
}
