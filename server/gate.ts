import type { Flag, FlatItem, ItemResult } from "../shared/types.ts";
import { visibleItemIds } from "./checklist.ts";

export type BlockerOwner = "Consultant on site" | "Ask the homeowner" | "Electrician";
export type BlockerKind = "photo" | "answer" | "conflict";

export type Blocker = {
  itemId: string;
  partId: string | null;
  owner: BlockerOwner;
  title: string;
  reason: string;
  kind: BlockerKind;
};

const FILLABLE_TYPES = new Set(["Radio", "Checkbox", "Freetext", "Image"]);
const BLOCKING_STATUSES = new Set(["missing", "conflict", "needs_human"]);

const ELECTRICAL_RE =
  /\b(meter\s*cabinet|meterkast|groepenkast|electric|electrical|electrician|elektra|elektrisch|fuse\s*box|breaker|distribution\s*board|main\s*panel|hoofdzekering|aardlek|3[- ]?fase|1[- ]?fase|krachtstroom|verzwaring)\b/i;

const MEASUREMENT_RE =
  /\b(measure|measurement|measurements|dimension|dimensions|width|height|length|depth|distance|area|slope|pitch|angle|meters?|cm|mm|m2|afmeting|afmetingen|maat|maten|breedte|hoogte|lengte|diepte|oppervlak|helling|afstand)\b/i;

const CONFLICT_FLAG_RE =
  /\b(conflict|conflicts|conflicting|contradict|contradicts|contradiction|discrepancy|mismatch|inconsistent|tegenstrijdig)\b/i;

function isElectricalText(text: string): boolean {
  return ELECTRICAL_RE.test(text);
}

function isMeasurementText(text: string): boolean {
  return MEASUREMENT_RE.test(text);
}

function itemContextText(item: FlatItem, reason: string): string {
  return `${item.blockName} ${item.segmentName} ${item.title} ${item.description} ${reason}`;
}

function ownerForItemBlocker(item: FlatItem, kind: BlockerKind, reason: string): BlockerOwner {
  const text = itemContextText(item, reason);
  if (kind === "photo") {
    return "Consultant on site";
  }
  if (isElectricalText(text)) {
    return "Electrician";
  }
  if (kind === "conflict") {
    return "Consultant on site";
  }
  if (isMeasurementText(text)) {
    return "Consultant on site";
  }
  return "Ask the homeowner";
}

export function computeBlockers(
  items: FlatItem[],
  results: ItemResult[],
  flags: Flag[]
): Blocker[] {
  const resultMap = new Map<string, ItemResult>(results.map((r) => [r.itemId, r]));
  const itemById = new Map<string, FlatItem>(items.map((i) => [i.id, i]));
  const visible = visibleItemIds(items, resultMap);

  const blockers: Blocker[] = [];
  const conflictItemIdsCovered = new Set<string>();

  for (const item of items) {
    if (item.type === "Signature" || !FILLABLE_TYPES.has(item.type)) continue;
    if (!item.required) continue;
    if (!visible.has(item.id)) continue;

    const res = resultMap.get(item.id);
    const status = res?.status ?? "missing";
    if (!BLOCKING_STATUSES.has(status)) continue;

    if (item.type === "Image") {
      const coveredParts = new Set((res?.images ?? []).map((img) => img.partId));
      const missingParts = item.parts.filter((p) => !coveredParts.has(p.id));

      if (missingParts.length > 0) {
        for (const part of missingParts) {
          const title = item.title && part.text ? `${item.title}: ${part.text}` : part.text || item.title;
          const reason = `Missing photo: ${part.text || item.title}`;
          blockers.push({
            itemId: item.id,
            partId: part.id,
            owner: "Consultant on site",
            title,
            reason,
            kind: "photo",
          });
        }
      } else {
        const reason = res?.note || "Missing required photo";
        blockers.push({
          itemId: item.id,
          partId: null,
          owner: "Consultant on site",
          title: item.title,
          reason,
          kind: status === "conflict" ? "conflict" : "photo",
        });
        if (status === "conflict") {
          conflictItemIdsCovered.add(item.id);
        }
      }
      continue;
    }

    const kind: BlockerKind = status === "conflict" ? "conflict" : "answer";
    const defaultReason =
      status === "conflict"
        ? "Conflicting information"
        : status === "needs_human"
          ? "Needs human verification"
          : "Required answer is missing";
    const reason = res?.note || defaultReason;

    if (kind === "conflict") {
      conflictItemIdsCovered.add(item.id);
    }

    blockers.push({
      itemId: item.id,
      partId: null,
      owner: ownerForItemBlocker(item, kind, reason),
      title: item.title,
      reason,
      kind,
    });
  }

  const seenFlagKeys = new Set<string>();

  for (const flag of flags) {
    if (flag.level !== "high") continue;

    const refsConflictItem = flag.itemIds.some((id) => resultMap.get(id)?.status === "conflict");
    const textIsConflict = CONFLICT_FLAG_RE.test(flag.text);
    if (!refsConflictItem && !textIsConflict) continue;

    const primaryItemId = flag.itemIds[0] ?? "";
    if (primaryItemId && conflictItemIdsCovered.has(primaryItemId) && flag.itemIds.length === 1) {
      continue;
    }

    const flagKey = `${primaryItemId}\0${flag.text}`;
    if (seenFlagKeys.has(flagKey)) continue;
    seenFlagKeys.add(flagKey);

    const item = primaryItemId ? itemById.get(primaryItemId) : undefined;
    const contextText = item ? itemContextText(item, flag.text) : flag.text;
    const owner: BlockerOwner = isElectricalText(contextText) ? "Electrician" : "Consultant on site";

    blockers.push({
      itemId: primaryItemId,
      partId: null,
      owner,
      title: item?.title || "Conflict",
      reason: flag.text,
      kind: "conflict",
    });
  }

  return blockers;
}
