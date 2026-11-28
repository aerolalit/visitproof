import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Candidate, FlatItem, PhotoAnalysis } from "../shared/types.ts";
import { reconcile } from "./reconcile.ts";

function makeItem(overrides: Partial<FlatItem> & Pick<FlatItem, "id" | "type" | "title">): FlatItem {
  return {
    description: "",
    required: true,
    parts: [],
    blockIndex: 0,
    blockName: "Block",
    segmentName: "Segment",
    conditions: [],
    ...overrides,
  };
}

describe("reconcile", () => {
  it("marks Radio conflict when transcript and high-confidence photo disagree, keeping photo option", () => {
    const items: FlatItem[] = [
      makeItem({
        id: "tile",
        type: "Radio",
        title: "Tile type",
        parts: [
          { id: "p1", text: "Beaver tail" },
          { id: "p2", text: "Flat tile" },
        ],
      }),
    ];

    const candidates: Candidate[] = [
      {
        itemId: "tile",
        source: "transcript",
        partIds: ["p1"],
        text: "",
        notApplicable: false,
        confidence: 0.9,
        note: "Customer said beaver tail",
        evidence: [{ kind: "quote", segmentIndex: 3, timeSeconds: 42, quote: "beaver tail" }],
      },
      {
        itemId: "tile",
        source: "photo",
        partIds: ["p2"],
        text: "",
        notApplicable: false,
        confidence: 0.85,
        note: "Photo clearly shows flat tiles",
        evidence: [{ kind: "photo", file: "roof.jpg", note: "Flat tile visible" }],
      },
    ];

    const [res] = reconcile(items, candidates, []);
    assert.equal(res.status, "conflict");
    assert.deepEqual(res.partIds, ["p2"]);
    assert.match(res.note, /Flat tile/);
    assert.match(res.note, /Beaver tail/);
    assert.equal(res.evidence.length, 2);
  });

  it("marks item not_applicable when excluded with no filled value", () => {
    const items: FlatItem[] = [
      makeItem({
        id: "pv-size",
        type: "Radio",
        title: "Desired system size",
        parts: [{ id: "p1", text: "5-7 kWp" }],
      }),
    ];

    const candidates: Candidate[] = [
      {
        itemId: "pv-size",
        source: "transcript",
        partIds: [],
        text: "",
        notApplicable: true,
        confidence: 0.95,
        note: "Customer postponed PV until next year",
        evidence: [{ kind: "quote", segmentIndex: 10, timeSeconds: 120, quote: "no solar right now" }],
      },
    ];

    const [res] = reconcile(items, candidates, []);
    assert.equal(res.status, "not_applicable");
    assert.equal(res.note, "Customer postponed PV until next year");
    assert.equal(res.evidence.length, 1);
  });

  it("marks Image item missing and lists missing part titles when a part has no photo", () => {
    const items: FlatItem[] = [
      makeItem({
        id: "heating-photos",
        type: "Image",
        title: "Photos of current heating system",
        parts: [
          { id: "img1", text: "Current heating system" },
          { id: "img2", text: "Nameplate of the current heating system" },
        ],
      }),
    ];

    const photos: PhotoAnalysis[] = [
      {
        file: "boiler.jpg",
        usable: true,
        issues: [],
        description: "Oil boiler in basement",
        slots: [
          { itemId: "heating-photos", partId: "img1", confidence: 0.9 },
          { itemId: "heating-photos", partId: "img2", confidence: 0.3 },
        ],
        candidates: [],
        flags: [],
      },
    ];

    const [res] = reconcile(items, [], photos);
    assert.equal(res.status, "missing");
    assert.deepEqual(res.images, [{ partId: "img1", file: "boiler.jpg" }]);
    assert.match(res.note, /Nameplate of the current heating system/);
    assert.doesNotMatch(res.note, /Current heating system/);  });

  it("marks items hidden by checklist conditions as not_applicable", () => {
    const items: FlatItem[] = [
      makeItem({
        id: "has-solar",
        type: "Radio",
        title: "Existing solar thermal?",
        parts: [
          { id: "yes", text: "Yes" },
          { id: "no", text: "No" },
        ],
      }),
      makeItem({
        id: "solar-details",
        type: "Freetext",
        title: "Solar thermal details",
        conditions: [
          {
            action: "show",
            condition: { type: "partFilled", filled: true, itemId: "has-solar", partId: "yes" },
          },
        ],
      }),
    ];

    const candidates: Candidate[] = [
      {
        itemId: "has-solar",
        source: "transcript",
        partIds: ["no"],
        text: "",
        notApplicable: false,
        confidence: 0.9,
        note: "",
        evidence: [{ kind: "quote", segmentIndex: 1, timeSeconds: 5, quote: "no solar thermal" }],
      },
      {
        itemId: "solar-details",
        source: "transcript",
        partIds: [],
        text: "Some note",
        notApplicable: false,
        confidence: 0.8,
        note: "",
        evidence: [{ kind: "quote", segmentIndex: 2, timeSeconds: 10, quote: "some note" }],
      },
    ];

    const results = reconcile(items, candidates, []);
    assert.equal(results[0].status, "filled");
    assert.equal(results[1].status, "not_applicable");
    assert.equal(results[1].note, "hidden by checklist condition");
    assert.equal(results[1].text, "");
  });

  it("propagates postponed block scope with quote to missing Image items in that block", () => {
    const items: FlatItem[] = [
      makeItem({
        id: "pv-size",
        type: "Radio",
        title: "Desired system size",
        blockName: "PV",
        parts: [{ id: "p1", text: "5-7 kWp" }],
      }),
      makeItem({
        id: "pv-when",
        type: "Radio",
        title: "When should PV be carried out?",
        blockName: "PV",
        parts: [{ id: "p2", text: "ASAP" }],
      }),
      makeItem({
        id: "pv-roof-photo",
        type: "Image",
        title: "Roof photos",
        blockName: "PV",
        parts: [{ id: "img1", text: "Roof surfaces to cover" }],
      }),
      makeItem({
        id: "hp-photo",
        type: "Image",
        title: "Heating photos",
        blockName: "Heat pump",
        parts: [{ id: "img2", text: "Nameplate" }],
      }),
    ];

    const candidates: Candidate[] = [
      {
        itemId: "pv-size",
        source: "transcript",
        partIds: [],
        text: "",
        notApplicable: true,
        confidence: 0.95,
        note: "Customer postponed PV",
        evidence: [{ kind: "quote", segmentIndex: 12, timeSeconds: 311, quote: "The PV, I want to wait and see." }],
      },
      {
        itemId: "pv-when",
        source: "transcript",
        partIds: [],
        text: "",
        notApplicable: true,
        confidence: 0.9,
        note: "Customer postponed PV",
        evidence: [{ kind: "quote", segmentIndex: 12, timeSeconds: 311, quote: "The PV, I want to wait and see." }],
      },
    ];

    const results = reconcile(items, candidates, []);
    assert.equal(results[2].status, "not_applicable");
    assert.equal(results[2].evidence[0]?.kind, "quote");
    assert.equal(results[3].status, "missing");
  });
});
