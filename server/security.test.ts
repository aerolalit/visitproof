import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { maskPii, sanitizeFilename, signCaptureToken, verifyCaptureToken } from "./security.ts";

describe("security", () => {
  it("masks birth dates in European, ISO, and slash formats plus emails", () => {
    assert.equal(maskPii("DOB 11.02.1946 confirmed"), "DOB [REDACTED_DATE] confirmed");
    assert.equal(maskPii("Born 1946-02-11 in Berlin"), "Born [REDACTED_DATE] in Berlin");
    assert.equal(maskPii("Date 11/02/1946 and mail test@example.com"), "Date [REDACTED_DATE] and mail [REDACTED_EMAIL]");
  });

  it("signs and verifies slot and visit-wide capture tokens and rejects tampering", () => {
    const secret = randomBytes(32);
    const slotToken = signCaptureToken(secret, "visit-1", "item-1", "part-2", 60_000);
    assert.deepEqual(verifyCaptureToken(secret, slotToken), {
      visitId: "visit-1",
      itemId: "item-1",
      partId: "part-2",
    });
    const visitToken = signCaptureToken(secret, "visit-1", undefined, undefined, 60_000);
    assert.deepEqual(verifyCaptureToken(secret, visitToken), { visitId: "visit-1" });
    assert.equal(verifyCaptureToken(secret, slotToken + "x"), null);
    assert.equal(verifyCaptureToken(randomBytes(32), slotToken), null);
  });

  it("sanitizes untrusted filenames", () => {
    assert.equal(sanitizeFilename("../../etc/passwd", "fallback.jpg"), "passwd");
    assert.equal(sanitizeFilename("my photo (1).jpg", "fallback.jpg"), "my_photo__1_.jpg");
    assert.equal(sanitizeFilename("..", "fallback.jpg"), "fallback.jpg");
  });
});
