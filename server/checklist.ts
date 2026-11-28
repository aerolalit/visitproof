import { readFile } from "node:fs/promises";
import type { Condition, FlatItem, ItemResult, Part } from "../shared/types.ts";

type RawPart = {
  id: string;
  text?: string;
  title?: string;
  description?: string;
  required?: boolean;
};

type RawItem = {
  id: string;
  type: string;
  title?: string;
  description?: string;
  required?: boolean;
  parts?: RawPart[];
  conditionalAction?: Condition;
};

type RawSegment = {
  name: string;
  conditionalAction?: Condition;
  items: RawItem[];
};

type RawBlock = {
  name: string;
  conditionalAction?: Condition;
  segments: RawSegment[];
};

type RawChecklist = {
  blocks: RawBlock[];
};

export async function loadChecklist(path: string): Promise<FlatItem[]> {
  const raw = JSON.parse(await readFile(path, "utf8")) as RawChecklist;
  const flat: FlatItem[] = [];

  for (let blockIndex = 0; blockIndex < raw.blocks.length; blockIndex++) {
    const block = raw.blocks[blockIndex];
    const blockConds: Condition[] = block.conditionalAction ? [block.conditionalAction] : [];

    for (const segment of block.segments) {
      const segConds: Condition[] = segment.conditionalAction
        ? [...blockConds, segment.conditionalAction]
        : blockConds;

      for (const item of segment.items) {
        const conditions: Condition[] = item.conditionalAction
          ? [...segConds, item.conditionalAction]
          : [...segConds];

        const parts: Part[] = (item.parts ?? []).map((p) => {
          const text = item.type === "Image" ? (p.title ?? p.text ?? "") : (p.text ?? p.title ?? "");
          return p.description ? { id: p.id, text, description: p.description } : { id: p.id, text };
        });

        const required =
          typeof item.required === "boolean"
            ? item.required
            : (item.parts ?? []).some((p) => Boolean(p.required));

        flat.push({
          id: item.id,
          type: item.type,
          title: item.title ?? "",
          description: item.description ?? "",
          required,
          parts,
          blockIndex,
          blockName: block.name,
          segmentName: segment.name,
          conditions,
        });
      }
    }
  }

  return flat;
}

export function visibleItemIds(items: FlatItem[], results: Map<string, ItemResult>): Set<string> {
  const itemById = new Map<string, FlatItem>(items.map((item) => [item.id, item]));
  const visible = new Set<string>();

  for (const item of items) {
    let isVisible = true;

    for (const cond of item.conditions) {
      if (cond.condition.type !== "partFilled") continue;
      const { itemId, partId, filled } = cond.condition;

      let partIsFilled = false;
      if (visible.has(itemId)) {
        const res = results.get(itemId);
        if (res) {
          const refItem = itemById.get(itemId);
          partIsFilled =
            refItem?.type === "Image"
              ? res.images.some((img) => img.partId === partId)
              : res.partIds.includes(partId) || res.images.some((img) => img.partId === partId);
        }
      }

      const matches = partIsFilled === filled;
      if (cond.action === "show" && !matches) {
        isVisible = false;
        break;
      }
      if (cond.action === "hide" && matches) {
        isVisible = false;
        break;
      }
    }

    if (isVisible) {
      visible.add(item.id);
    }
  }

  return visible;
}
