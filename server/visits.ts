import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { VisitState } from "./state.ts";

export type VisitMeta = {
  id: string;
  clientName: string;
  subtitle: string;
  createdAt: string;
};

export type VisitListItem = VisitMeta & {
  blockersCount: number;
  readyCount: number;
  totalCount: number;
  photoCount: number;
  segmentCount: number;
  active: boolean;
};

type VisitsIndex = {
  activeId: string;
  visits: VisitMeta[];
};

export class VisitManager {
  readonly checklistPath: string;
  readonly baseDir: string;
  readonly indexPath: string;

  private metas: VisitMeta[] = [];
  private states = new Map<string, VisitState>();
  activeId = "";

  constructor(checklistPath: string, persistPath = "runs/visit.json") {
    this.checklistPath = checklistPath;
    this.baseDir = join(dirname(persistPath), "visits");
    this.indexPath = join(dirname(persistPath), "visits-index.json");
  }

  async init(): Promise<void> {
    await mkdir(this.baseDir, { recursive: true });
    try {
      const raw = await readFile(this.indexPath, "utf8");
      const parsed = JSON.parse(raw) as Partial<VisitsIndex>;
      if (Array.isArray(parsed.visits) && parsed.visits.length > 0) {
        this.metas = parsed.visits.filter(
          (v): v is VisitMeta =>
            Boolean(v) && typeof v.id === "string" && typeof v.clientName === "string"
        );
        this.activeId =
          typeof parsed.activeId === "string" && this.metas.some((m) => m.id === parsed.activeId)
            ? parsed.activeId
            : this.metas[0].id;
      }
    } catch {
      // First run: seed a default client visit.
    }

    if (this.metas.length === 0) {
      const defaultId = "mueller-house";
      this.metas = [
        {
          id: defaultId,
          clientName: "Mueller House",
          subtitle: "Oil boiler to Heat pump",
          createdAt: new Date().toISOString(),
        },
      ];
      this.activeId = defaultId;
      await this.saveIndex();
    }

    for (const meta of this.metas) {
      const st = new VisitState(this.checklistPath, join(this.baseDir, `${meta.id}.json`));
      if (this.checklistPath) await st.init();
      this.states.set(meta.id, st);
    }
  }

  private async saveIndex(): Promise<void> {
    await mkdir(dirname(this.indexPath), { recursive: true });
    const tmp = `${this.indexPath}.tmp`;
    await writeFile(
      tmp,
      JSON.stringify({ activeId: this.activeId, visits: this.metas }, null, 2),
      "utf8"
    );
    await rename(tmp, this.indexPath);
  }

  getActiveMeta(): VisitMeta {
    return this.metas.find((m) => m.id === this.activeId) ?? this.metas[0];
  }

  getMetaById(id: string): VisitMeta | null {
    return this.metas.find((m) => m.id === id) ?? null;
  }

  getStateById(id: string): VisitState | null {
    return this.states.get(id) ?? null;
  }

  getActiveState(): VisitState {
    const st = this.states.get(this.activeId);
    if (st) return st;
    const first = this.states.values().next().value;
    if (!first) {
      throw new Error("No active visit initialized");
    }
    return first;
  }

  async ensureVisit(id: string, clientName: string, subtitle: string): Promise<VisitState> {
    const existing = this.states.get(id);
    if (existing) return existing;
    const meta: VisitMeta = {
      id,
      clientName: clientName.trim().slice(0, 80) || "Site Visit",
      subtitle: subtitle.trim().slice(0, 100) || "Site visit",
      createdAt: new Date().toISOString(),
    };
    const st = new VisitState(this.checklistPath, join(this.baseDir, `${id}.json`));
    if (this.checklistPath) await st.init();
    this.metas.push(meta);
    this.states.set(id, st);
    await this.saveIndex();
    return st;
  }

  async createVisit(clientName: string, subtitle = "Site visit"): Promise<VisitMeta> {
    const id = randomUUID().slice(0, 8);
    const meta: VisitMeta = {
      id,
      clientName: clientName.trim().slice(0, 80) || "New Client",
      subtitle: subtitle.trim().slice(0, 100) || "Site visit",
      createdAt: new Date().toISOString(),
    };
    const st = new VisitState(this.checklistPath, join(this.baseDir, `${id}.json`));
    if (this.checklistPath) await st.init();
    this.metas.unshift(meta);
    this.states.set(id, st);
    this.activeId = id;
    await this.saveIndex();
    return meta;
  }

  async selectVisit(id: string): Promise<VisitState | null> {
    if (!this.states.has(id)) return null;
    this.activeId = id;
    await this.saveIndex();
    return this.states.get(id)!;
  }

  listVisits(): { activeId: string; visits: VisitListItem[] } {
    const visits: VisitListItem[] = this.metas.map((meta) => {
      const st = this.states.get(meta.id);
      const fillable = (st?.items ?? []).filter(
        (i) => i.type !== "Title" && i.type !== "Description" && i.type !== "Signature"
      );
      const resById = new Map((st?.results ?? []).map((r) => [r.itemId, r]));
      let readyCount = 0;
      for (const it of fillable) {
        const status = resById.get(it.id)?.status ?? "missing";
        if (status === "filled" || status === "not_applicable") readyCount++;
      }
      return {
        ...meta,
        blockersCount: st?.blockers.length ?? 0,
        readyCount,
        totalCount: fillable.length,
        photoCount: st?.photos.length ?? 0,
        segmentCount: st?.transcript?.segments.length ?? 0,
        active: meta.id === this.activeId,
      };
    });
    return { activeId: this.activeId, visits };
  }
}
