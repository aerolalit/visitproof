import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type {
  Candidate,
  Flag,
  FlatItem,
  ItemResult,
  PhotoAnalysis,
  Segment,
  Transcript,
} from "../shared/types.ts";
import { loadChecklist, visibleItemIds } from "./checklist.ts";
import { reconcile } from "./reconcile.ts";
import { computeBlockers, type Blocker } from "./gate.ts";

export type StoredPhoto = {
  id: string;
  file: string;
  path: string;
};

export type UserOverride = {
  itemId: string;
  partIds?: string[];
  text?: string;
  notApplicableReason?: string;
};

export type ProgressState = {
  photosDone: number;
  photosTotal: number;
  transcriptDone: boolean;
};

export type PublicPhoto = {
  id: string;
  file: string;
  url: string;
  usable: boolean;
  issues: string[];
};

export type PublicState = {
  meetingName: string;
  items: FlatItem[];
  results: ItemResult[];
  flags: Flag[];
  blockers: Blocker[];
  photos: PublicPhoto[];
  segments: Segment[];
  running: boolean;
  progress: ProgressState;
  timings: Record<string, number>;
};

type PersistedVisit = {
  transcript: Transcript | null;
  photos: StoredPhoto[];
  transcriptCandidates: Candidate[];
  transcriptFlags: Flag[];
  photoAnalyses: PhotoAnalysis[];
  overrides: Record<string, UserOverride>;
  timings: Record<string, number>;
};

export class VisitState {
  readonly checklistPath: string;
  readonly persistPath: string;

  items: FlatItem[] = [];
  transcript: Transcript | null = null;
  photos: StoredPhoto[] = [];
  transcriptCandidates: Candidate[] = [];
  transcriptFlags: Flag[] = [];
  photoAnalyses: PhotoAnalysis[] = [];
  overrides: Record<string, UserOverride> = {};
  results: ItemResult[] = [];
  flags: Flag[] = [];
  blockers: Blocker[] = [];
  running = false;
  progress: ProgressState = { photosDone: 0, photosTotal: 0, transcriptDone: false };
  timings: Record<string, number> = {};

  private photoById = new Map<string, StoredPhoto>();

  constructor(checklistPath: string, persistPath = "runs/visit.json") {
    this.checklistPath = checklistPath;
    this.persistPath = persistPath;
  }

  async init(): Promise<void> {
    this.items = await loadChecklist(this.checklistPath);
    await this.loadPersisted();
    this.recompute();
  }

  private async loadPersisted(): Promise<void> {
    try {
      const raw = await readFile(this.persistPath, "utf8");
      const data = JSON.parse(raw) as Partial<PersistedVisit>;
      if (data.transcript && Array.isArray(data.transcript.segments)) {
        this.transcript = data.transcript;
      }
      if (Array.isArray(data.photos)) {
        this.photos = data.photos.filter(
          (p): p is StoredPhoto =>
            Boolean(p) &&
            typeof p.id === "string" &&
            typeof p.file === "string" &&
            typeof p.path === "string"
        );
        this.rebuildPhotoIndex();
      }
      if (Array.isArray(data.transcriptCandidates)) {
        this.transcriptCandidates = data.transcriptCandidates;
      }
      if (Array.isArray(data.transcriptFlags)) {
        this.transcriptFlags = data.transcriptFlags;
      }
      if (Array.isArray(data.photoAnalyses)) {
        this.photoAnalyses = data.photoAnalyses;
      }
      if (data.overrides && typeof data.overrides === "object") {
        this.overrides = data.overrides;
      }
      if (data.timings && typeof data.timings === "object") {
        this.timings = data.timings;
      }
    } catch {
      // No persisted visit yet or unreadable; start clean.
    }
  }

  private rebuildPhotoIndex(): void {
    this.photoById.clear();
    for (const p of this.photos) {
      this.photoById.set(p.id, p);
    }
  }

  getPhotoById(id: string): StoredPhoto | undefined {
    return this.photoById.get(id);
  }

  uniquePhotoFile(preferred: string): string {
    const existing = new Set(this.photos.map((p) => p.file));
    if (!existing.has(preferred)) return preferred;
    const dot = preferred.lastIndexOf(".");
    const stem = dot > 0 ? preferred.slice(0, dot) : preferred;
    const ext = dot > 0 ? preferred.slice(dot) : "";
    let n = 2;
    while (existing.has(`${stem}_${n}${ext}`)) {
      n++;
    }
    return `${stem}_${n}${ext}`;
  }

  async setTranscript(transcript: Transcript): Promise<void> {
    this.transcript = transcript;
    this.transcriptCandidates = [];
    this.transcriptFlags = [];
    this.recompute();
    await this.persist();
  }

  async appendVoiceNote(text: string): Promise<Transcript> {
    return this.appendVoiceTurns([{ speaker: "Consultant", text, offsetSeconds: 0 }]);
  }

  async appendVoiceTurns(
    turns: { speaker: string; text: string; offsetSeconds?: number }[]
  ): Promise<Transcript> {
    const existing = this.transcript ?? { meetingName: "Site visit", segments: [] };
    const baseTime =
      existing.segments.length > 0 ? Math.round(existing.segments[existing.segments.length - 1].timeSeconds) + 5 : 0;
    const added = turns
      .filter((t) => t.text.trim().length > 0)
      .map((t, idx) => ({
        timeSeconds: baseTime + (typeof t.offsetSeconds === "number" && t.offsetSeconds >= 0 ? Math.round(t.offsetSeconds) : idx * 4),
        speaker: t.speaker.trim() || "Consultant",
        text: t.text.trim(),
      }));
    const next: Transcript = {
      meetingName: existing.meetingName,
      segments: [...existing.segments, ...added],
    };
    this.transcript = next;
    await this.persist();
    return next;
  }

  async addPhoto(photo: StoredPhoto): Promise<void> {
    this.photos.push(photo);
    this.photoById.set(photo.id, photo);
    this.recompute();
    await this.persist();
  }

  async replacePhotos(photos: StoredPhoto[]): Promise<void> {
    this.photos = photos;
    this.rebuildPhotoIndex();
    this.photoAnalyses = [];
    this.recompute();
    await this.persist();
  }

  async addCapturedPhoto(photo: StoredPhoto, analysis: PhotoAnalysis): Promise<void> {
    this.photos.push(photo);
    this.photoById.set(photo.id, photo);
    this.photoAnalyses = [
      ...this.photoAnalyses.filter((a) => a.file !== photo.file),
      analysis,
    ];
    this.recompute();
    await this.persist();
  }

  async setOverride(override: UserOverride): Promise<void> {
    this.overrides[override.itemId] = override;
    this.recompute();
    await this.persist();
  }

  async setAnalysisResults(params: {
    transcriptCandidates: Candidate[];
    transcriptFlags: Flag[];
    photoAnalyses: PhotoAnalysis[];
    timings: Record<string, number>;
  }): Promise<void> {
    this.transcriptCandidates = params.transcriptCandidates;
    this.transcriptFlags = params.transcriptFlags;
    this.photoAnalyses = params.photoAnalyses;
    this.timings = params.timings;
    this.recompute();
    await this.persist();
  }

  async clearAnalysis(): Promise<void> {
    this.transcriptCandidates = [];
    this.transcriptFlags = [];
    this.photoAnalyses = [];
    this.overrides = {};
    this.timings = {};
    this.recompute();
    await this.persist();
  }

  recompute(): void {
    const unconditionedItems = this.items.map((item) => ({ ...item, conditions: [] }));
    const baseResults = reconcile(
      unconditionedItems,
      this.transcriptCandidates,
      this.photoAnalyses
    );

    const itemById = new Map<string, FlatItem>(this.items.map((i) => [i.id, i]));
    const overriddenResults: ItemResult[] = baseResults.map((res) => {
      const override = this.overrides[res.itemId];
      if (!override) return res;

      const item = itemById.get(res.itemId);
      if (override.notApplicableReason && override.notApplicableReason.trim().length > 0) {
        return {
          itemId: res.itemId,
          status: "not_applicable",
          partIds: [],
          text: "",
          images: [],
          confidence: 1,
          note: override.notApplicableReason.trim(),
          evidence: res.evidence,
        };
      }

      const partIds =
        item?.type === "Radio"
          ? (override.partIds ?? []).slice(0, 1)
          : item?.type === "Checkbox"
            ? [...(override.partIds ?? [])]
            : [];
      const text = item?.type === "Freetext" ? (override.text ?? "") : "";

      return {
        ...res,
        status: "filled",
        partIds,
        text,
        confidence: 1,
        note: "Corrected by user",
      };
    });

    const resultMap = new Map<string, ItemResult>(overriddenResults.map((r) => [r.itemId, r]));
    const visible = visibleItemIds(this.items, resultMap);

    this.results = overriddenResults.map((res) => {
      if (visible.has(res.itemId)) return res;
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
    });

    const conflictFlags: Flag[] = this.results
      .filter((r) => r.status === "conflict")
      .map((r) => ({
        level: "high",
        text: `${itemById.get(r.itemId)?.title ?? r.itemId}: ${r.note}`,
        itemIds: [r.itemId],
        evidence: r.evidence,
      }));

    this.flags = [
      ...conflictFlags,
      ...this.transcriptFlags,
      ...this.photoAnalyses.flatMap((a) => a.flags),
    ];

    this.blockers = computeBlockers(this.items, this.results, this.flags);
  }

  async persist(): Promise<void> {
    const payload: PersistedVisit = {
      transcript: this.transcript,
      photos: this.photos,
      transcriptCandidates: this.transcriptCandidates,
      transcriptFlags: this.transcriptFlags,
      photoAnalyses: this.photoAnalyses,
      overrides: this.overrides,
      timings: this.timings,
    };
    await mkdir(dirname(this.persistPath), { recursive: true });
    const tmpPath = `${this.persistPath}.tmp`;
    await writeFile(tmpPath, JSON.stringify(payload, null, 2), "utf8");
    await rename(tmpPath, this.persistPath);
  }

  toPublicState(): PublicState {
    const analysisByFile = new Map<string, PhotoAnalysis>(
      this.photoAnalyses.map((a) => [a.file, a])
    );

    const photos: PublicPhoto[] = this.photos.map((p) => {
      const analysis = analysisByFile.get(p.file);
      return {
        id: p.id,
        file: p.file,
        url: `/photos/${encodeURIComponent(p.id)}`,
        usable: analysis ? analysis.usable : true,
        issues: analysis ? analysis.issues : [],
      };
    });

    return {
      meetingName: this.transcript?.meetingName || "Site visit",
      items: this.items,
      results: this.results,
      flags: this.flags,
      blockers: this.blockers,
      photos,
      segments: this.transcript?.segments ?? [],
      running: this.running,
      progress: { ...this.progress },
      timings: { ...this.timings },
    };
  }
}
