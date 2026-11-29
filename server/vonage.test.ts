import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizePhoneDigits } from "./vonage.ts";

describe("vonage", () => {
  it("normalizes international phone numbers and rejects invalid ones", () => {
    assert.equal(normalizePhoneDigits("+49 170 123-4567"), "491701234567");
    assert.equal(normalizePhoneDigits("0049 (170) 1234567"), "491701234567");
    assert.throws(() => normalizePhoneDigits("12345"), /valid phone number/i);
    assert.throws(() => normalizePhoneDigits("not-a-number"), /valid phone number/i);
  });
});
