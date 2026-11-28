# VisitProof: 7-Slide Pitch Deck Outline

**Track:** Reonic "Site Visit Copilot" (Big Berlin Hack 2026)  
**Format:** 7 concise slides backed strictly by measured numbers.

---

## Slide 1: Problem - The Expensive Moment Is Leaving the House

- **Headline:** Installer capacity is the bottleneck, and missed site details stall installations.
- **Key points:**
  - Consultants juggle unsorted photos, spoken homeowner guesses, and technical checklists (PV, heat pump, meter cabinet, roof).
  - Spoken estimates often conflict with measurements (roof pitch, door width, neighbour distance), and unusable photos (closed cabinet, glare, blur) are discovered only after leaving the house.
  - Missing or contradictory facts force return visits and installation-day surprises (outdated meter cabinets, suspected asbestos roofs).

---

## Slide 2: Product - "Can I Leave?"

- **Headline:** A pre-departure verification gate for consultants, and an evidence-backed handoff for planners.
- **Key points:**
  - Drop in a visit transcript and unsorted photos to fill any Reonic-schema checklist automatically.
  - Top banner answers one binary question: **Can I leave?** (Red while blockers remain; Green when ready).
  - Blockers are grouped by owner (`Consultant on site`, `Ask the homeowner`, `Electrician`) and can be read aloud or updated by voice note via Gradium.
  - Live capture gate refuses unusable retakes on the spot with a plain reason.

---

## Slide 3: Architecture & Pipeline

- **Headline:** Purpose-built multi-step pipeline, not one giant prompt.
- **4 stages:**
  1. **Checklist Loader:** Flattens any Reonic-schema checklist by item ID and evaluates `conditionalAction` rules.
  2. **Parallel Extraction (Gemini 3.8 Flash):** Per-segment transcript pass (`12 to 14 s`) + parallel photo pass with slot matching, usability checks, and bounding boxes.
  3. **Deterministic Reconciliation:** Merges sources, flags photo-vs-speech conflicts, drops ungrounded quotes, and propagates postponed scope to missing block photos.
  4. **Gate & Capture Loop:** `computeBlockers()` drives the red/green banner; signed QR capture validates retakes live (`3.5 to 4.9 s` refusals).
- **End-to-end speed:** `19 s` full browser run on Visit 3.

---

## Slide 4: Evidence & Trust

- **Headline:** Every answer is auditable, and the human stays in control.
- **Key points:**
  - Click any item to inspect its verbatim timestamped quote or photo with an SVG highlight box.
  - **Real Visit 3 traps caught:** roof pitch corrected `40 -> 35` from an invoice; neighbour distance `6 m -> 3.60 m`; door `80 cm -> 71 cm`; both hot water tank and instantaneous heater captured; household income (`43,000`) separated from quotes; postponed PV marked N/A with quote.
  - Consultants can override any field or mark items N/A with a required reason and watch the gate update live.

---

## Slide 5: Live Demo (With Backup)

- **Headline:** End-to-end on Visit 3: Oil Heating to Heat Pump.
- **4 steps:**
  1. **Visit goes in:** Transcript + 11 unsorted photos analyzed in ~19 s.
  2. **Checklist fills with evidence:** Quotes, highlight-boxed photos, and planner flags.
  3. **Red gate -> Refusal -> Green:** Bad photo refused in ~4 s with plain reason; valid retake accepted; blockers cleared to green.
  4. **Proof Board:** 4-visit benchmark and honest limits right in the UI.

---

## Slide 6: Proof Board & Honest Limits

- **Headline:** Measured performance, own test visits, and transparent edge cases.
- **Measured results:**
  - **Transcript benchmark (3 visits):** `69/69` Radio/Checkbox items, `47/47` traps, `0` dropped quotes (`12 to 14 s`).
  - **Capture gate:** `8/8` expected verdicts (`3.5 to 4.9 s` refusals).
  - **4-visit Proof Board:**
    - Visit 1 (Asbestos + old cabinet): `22/23`, `13/14` traps, `2/2` domain checks (`17.1 s`).
    - Visit 2 (Conflicts + glare): `22/23`, `18/19` traps, glare photo rejected (`16.5 s`).
    - Visit 3 (Oil to HP + postponed PV): `23/23`, `14/14` traps, `3/3` domain checks (`17.9 s`, beats plain prompt `22/23`, `13/14`).
    - Visit 4 (Changed conditional checklist, 0 code changes): `22/23`, `2/2` domain checks (`17.7 s`, conditions hid irrelevant blockers and filled new custom asbestos item).
- **Honest limits:**
  - Annex/dormer tile photos can override main roof tile type (seen in Visits 1, 2, and 4).
  - Capture gate `8/8` is on hand-picked photos, not a blind field dataset.
  - Photos alone cannot prove exact metric distances without scale.

---

## Slide 7: Impact & Security

- **Headline:** Built for installer workflows and GDPR-conscious customer data handling.
- **Business impact:** Less time on post-visit paperwork, fewer second visits from bad or missing photos, and fewer installation-day surprises.
- **Security controls:**
  - Strict CSP and HTTP security headers, upload byte caps, JPEG/PNG magic-byte checks, filename sanitization, HMAC-SHA256 signed capture tokens (30-min TTL), and PII birth-date/email masking in logs (`16/16` unit tests passing).
  - Private Reonic data kept strictly out of the public repository.
  - **Aikido scan:** `[TBD: add Aikido scan status once account is connected]`.
