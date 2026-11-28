import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { answerVisitQuestion, applyVoiceUpdates, buildBlockerSpeechText, diarizeAudioToTurns, parseGradiumAsrNdjson } from "./gradium.ts";
import { VisitState } from "./state.ts";
import { resolve } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("gradium", () => {
  it("builds concise spoken summary for zero or multiple blockers", () => {
    assert.match(buildBlockerSpeechText([]), /Safe to leave/);
    const text = buildBlockerSpeechText([
      {
        itemId: "i1",
        partId: "p1",
        owner: "Consultant on site",
        title: "Nameplate of the current heating system",
        reason: "Missing photo",
        kind: "photo",
      },
      {
        itemId: "i2",
        partId: null,
        owner: "Ask the homeowner",
        title: "Ownership",
        reason: "Missing answer",
        kind: "answer",
      },
    ]);
    assert.match(text, /Do not leave yet\. You have 2 blockers\./);
    assert.match(text, /Consultant on site: Nameplate/);
    assert.match(text, /Ask the homeowner: Ownership/);
  });

  it("parses Gradium ASR NDJSON chunks and throws on in-stream error", () => {
    const ndjson = [
      JSON.stringify({ type: "text", text: "The customer confirmed", start_s: 0.2 }),
      JSON.stringify({ type: "text", text: "they own the house.", start_s: 1.4 }),
      JSON.stringify({ type: "end_text", stop_s: 2.3 }),
    ].join("\n");
    assert.equal(parseGradiumAsrNdjson(ndjson), "The customer confirmed they own the house.");

    assert.throws(() => {
      parseGradiumAsrNdjson(JSON.stringify({ type: "error", message: "bad audio" }));
    }, /Gradium ASR error/);
  });

  it("falls back cleanly when answering a visit question without GEMINI_API_KEY", async () => {
    const prev = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const res = await answerVisitQuestion("Can I leave?", {
        clientName: "Test House",
        blockers: [],
        flags: [],
        items: [],
        results: [],
      });
      assert.match(res.answer, /Safe to leave/);
      assert.deepEqual(res.updates, []);
    } finally {
      if (prev !== undefined) process.env.GEMINI_API_KEY = prev;
    }
  });

  it("applies validated voice updates and ignores unknown ids", async () => {
    const td = await mkdtemp(join(tmpdir(), "vp-voice-upd-"));
    try {
      const st = new VisitState(resolve("samples/sample-checklist.json"), join(td, "v.json"));
      await st.init();
      const count = await applyVoiceUpdates(st, [
        { itemId: "sample-cabinet-replace", partIds: ["cab-yes"] },
        { itemId: "sample-roof-pitch", text: "38°" },
        { itemId: "nonexistent-id", text: "ignored" },
      ]);
      assert.equal(count, 2);
      assert.deepEqual(st.results.find((r) => r.itemId === "sample-cabinet-replace")?.partIds, ["cab-yes"]);
      assert.equal(st.results.find((r) => r.itemId === "sample-roof-pitch")?.text, "38°");
    } finally {
      await rm(td, { recursive: true, force: true });
    }
  });

  it("falls back to hint text when diarizing without GEMINI_API_KEY", async () => {
    const prev = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const turns = await diarizeAudioToTurns(Buffer.alloc(0), "audio/wav", "We checked the meter cabinet.");
      assert.deepEqual(turns, [{ speaker: "Consultant", text: "We checked the meter cabinet.", offsetSeconds: 0 }]);
    } finally {
      if (prev !== undefined) process.env.GEMINI_API_KEY = prev;
    }
  });
});
