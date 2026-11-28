import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Flag, FlatItem, ItemResult } from "../shared/types.ts";
import { computeBlockers } from "./gate.ts";

function makeItem(overrides: Partial<FlatItem> & { id: string; type: string }): FlatItem {
  return {
    title: overrides.id,
    description: "",
    required: true,
    parts: [],
    blockIndex: 0,
    blockName: "General",
    segmentName: "Details",
    conditions: [],
    ...overrides,
  };
}

function makeResult(overrides: Partial<ItemResult> & { itemId: string }): ItemResult {
  return {
    status: "missing",
    partIds: [],
    text: "",
    images: [],
    confidence: 0,
    note: "",
    evidence: [],
    ...overrides,
  };
}

describe("computeBlockers", () => {
  it("returns no blockers when all required visible items are filled or not_applicable", () => {
    const items: FlatItem[] = [
      makeItem({ id: "r1", type: "Radio", title: "Roof type", parts: [{ id: "p1", text: "Tile" }] }),
      makeItem({ id: "f1", type: "Freetext", title: "Notes" }),
      makeItem({ id: "sig", type: "Signature", title: "Customer signature", required: true }),
    ];
    const results: ItemResult[] = [
      makeResult({ itemId: "r1", status: "filled", partIds: ["p1"], confidence: 0.9 }),
      makeResult({ itemId: "f1", status: "not_applicable", note: "Postponed" }),
    ];

    const blockers = computeBlockers(items, results, []);
    assert.equal(blockers.length, 0);
  });

  it("never treats Signature, Title, Description, or optional items as blockers", () => {
    const items: FlatItem[] = [
      makeItem({ id: "sig", type: "Signature", title: "Signature", required: true }),
      makeItem({ id: "ttl", type: "Title", title: "Section", required: true }),
      makeItem({ id: "dsc", type: "Description", title: "Info", required: true }),
      makeItem({ id: "opt", type: "Freetext", title: "Optional note", required: false }),
    ];
    const results: ItemResult[] = [
      makeResult({ itemId: "opt", status: "missing" }),
    ];

    const blockers = computeBlockers(items, results, []);
    assert.equal(blockers.length, 0);
  });

  it("excludes items hidden by checklist conditions", () => {
    const items: FlatItem[] = [
      makeItem({
        id: "has_ev",
        type: "Radio",
        title: "EV charger wanted?",
        parts: [
          { id: "yes", text: "Yes" },
          { id: "no", text: "No" },
        ],
      }),
      makeItem({
        id: "ev_loc",
        type: "Freetext",
        title: "EV charger location",
        required: true,
        conditions: [
          {
            action: "show",
            condition: { type: "partFilled", filled: true, itemId: "has_ev", partId: "yes" },
          },
        ],
      }),
    ];
    const results: ItemResult[] = [
      makeResult({ itemId: "has_ev", status: "filled", partIds: ["no"], confidence: 0.95 }),
      makeResult({ itemId: "ev_loc", status: "missing" }),
    ];

    const blockers = computeBlockers(items, results, []);
    assert.equal(blockers.length, 0);
  });

  it("creates one photo blocker per missing part of a required Image item", () => {
    const items: FlatItem[] = [
      makeItem({
        id: "img1",
        type: "Image",
        title: "Meter cabinet photos",
        required: true,
        parts: [
          { id: "open", text: "Cover open" },
          { id: "closed", text: "Cover closed" },
        ],
      }),
    ];
    const results: ItemResult[] = [
      makeResult({
        itemId: "img1",
        status: "missing",
        images: [{ partId: "closed", file: "a.jpg" }],
      }),
    ];

    const blockers = computeBlockers(items, results, []);
    assert.equal(blockers.length, 1);
    assert.deepEqual(blockers[0], {
      itemId: "img1",
      partId: "open",
      owner: "Consultant on site",
      title: "Meter cabinet photos: Cover open",
      reason: "Missing photo: Cover open",
      kind: "photo",
    });
  });

  it("assigns owners correctly for homeowner, measurements, conflicts, and electrical", () => {
    const items: FlatItem[] = [
      makeItem({ id: "home", type: "Radio", title: "Preferred color" }),
      makeItem({ id: "meas", type: "Freetext", title: "Roof width in cm" }),
      makeItem({ id: "conf", type: "Radio", title: "Inverter location" }),
      makeItem({ id: "elec", type: "Radio", title: "Meter cabinet phase", segmentName: "Meter cabinet" }),
    ];
    const results: ItemResult[] = [
      makeResult({ itemId: "home", status: "missing" }),
      makeResult({ itemId: "meas", status: "needs_human", note: "Low confidence" }),
      makeResult({ itemId: "conf", status: "conflict", note: "Photo vs transcript" }),
      makeResult({ itemId: "elec", status: "missing" }),
    ];

    const blockers = computeBlockers(items, results, []);
    const byId = new Map(blockers.map((b) => [b.itemId, b]));

    assert.equal(byId.get("home")?.owner, "Ask the homeowner");
    assert.equal(byId.get("home")?.kind, "answer");
    assert.equal(byId.get("meas")?.owner, "Consultant on site");
    assert.equal(byId.get("conf")?.owner, "Consultant on site");
    assert.equal(byId.get("conf")?.kind, "conflict");
    assert.equal(byId.get("elec")?.owner, "Electrician");
  });

  it("includes high conflict flags without duplicating covered conflict items", () => {
    const items: FlatItem[] = [
      makeItem({ id: "c1", type: "Radio", title: "Roof material", required: true }),
      makeItem({ id: "c2", type: "Radio", title: "Optional item", required: false }),
    ];
    const results: ItemResult[] = [
      makeResult({ itemId: "c1", status: "conflict", note: "Conflict: tile vs slate" }),
      makeResult({ itemId: "c2", status: "conflict", note: "Conflict: a vs b" }),
    ];
    const flags: Flag[] = [
      { level: "high", text: "Roof material: Conflict: tile vs slate", itemIds: ["c1"], evidence: [] },
      { level: "high", text: "Optional item: Conflict: a vs b", itemIds: ["c2"], evidence: [] },
      { level: "high", text: "Conflict in meter cabinet fuse rating", itemIds: [], evidence: [] },
      { level: "medium", text: "Conflict minor", itemIds: [], evidence: [] },
      { level: "high", text: "General safety reminder", itemIds: [], evidence: [] },
    ];

    const blockers = computeBlockers(items, results, flags);
    assert.equal(blockers.length, 3);
    assert.equal(blockers[0].itemId, "c1");
    assert.equal(blockers[1].itemId, "c2");
    assert.equal(blockers[1].owner, "Consultant on site");
    assert.equal(blockers[2].itemId, "");
    assert.equal(blockers[2].owner, "Electrician");
    assert.equal(blockers[2].kind, "conflict");
  });
});
