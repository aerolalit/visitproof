# VisitProof

**"Can I leave?"** Site visit copilot for solar and heat pump installers (Big Berlin Hack 2026, Reonic track).

**Live demo (Google Cloud Run, `europe-west3`):** https://visitproof-728129504519.europe-west3.run.app

VisitProof takes unsorted site-visit photos and a conversation transcript (plus optional on-site voice notes), fills any Reonic-schema checklist with grounded evidence, and tells the consultant on their phone whether they are clear to leave. A wrong, blurry, or incomplete retake is refused on the spot with a plain reason.

## Key Features

- **"Can I leave?" gate:** Red banner while blockers remain, grouped by who must act (`Consultant on site`, `Ask the homeowner`, `Electrician`). Turns green when blockers are cleared.
- **Multi-step Gemini pipeline:**
  - `server/checklist.ts`: Loads any Reonic-schema checklist by item ID and evaluates `conditionalAction` visibility rules with zero code changes.
  - `server/transcript.ts`: Parallel per-segment extraction with verbatim quote verification (ungrounded quotes are dropped) and late-correction handling.
  - `server/photos.ts`: Classifies photos into image slots, rejects blurry/glare/finger-obstructed photos, returns normalized bounding boxes (`[ymin, xmin, ymax, xmax]`), and restricts non-photo-provable answers (like metric neighbour distances).
  - `server/reconcile.ts`: Deterministically merges transcript and photo candidates, flags photo-vs-speech conflicts, and propagates postponed scope (with cited quotes) to missing block photos.
  - `server/gate.ts`: Computes owner-grouped blockers for required visible items and high-severity conflicts.
- **Live phone capture gate:** Signed QR code links (`HMAC-SHA256`, 30-minute TTL) open a mobile camera page (`web/capture.html`). A strict photo gate refuses bad photos (e.g. closed meter cabinet, open service box without PV sticker, glare, blur) in 3.5 to 4.9 s with a plain retake instruction.
- **Evidence and human control:** Click any item to inspect verbatim timestamped quotes, photos with SVG highlight boxes, edit values, or mark items Not applicable with a required reason.
- **Gradium voice integration:** `server/gradium.ts` speaks the current blockers via Gradium TTS (`/api/voice/speak-blockers`) and transcribes on-site consultant voice notes via Gradium STT (`/api/voice/note`) to update the checklist live.
- **Proof Board:** Built-in 4-visit benchmark (`eval/proof-board.ts` and `eval/proof-board-summary.json`) comparing the multi-step pipeline against a single plain prompt, including a modified conditional checklist and honest failure cases.

## Measured Results

- **Transcript benchmark (3 visits, `gemini-3.8-flash` low thinking):** `69/69` Radio/Checkbox items and `47/47` conversation traps in `12 to 14 s` (`0` wrong filled, `0` dropped quotes).
- **Capture photo gate (8 hand-picked test cases):** `8/8` expected verdicts; refusals in `3.5 to 4.9 s`, accepts in `5.0 to 8.3 s`.
- **End-to-end browser run (Visit 3, 11 photos):** `19 s`, `0` console errors.
- **4-Visit Proof Board (`eval/proof-board-summary.json`):**

| Visit | Pipeline (choices / traps / time) | Plain prompt (choices / traps / time) | Domain checks |
|---|---|---|---|
| Visit 1: Asbestos roof + old meter cabinet | 22/23, 13/14, 17.1 s | 22/23, 13/14, 12.7 s (no photos/quotes) | 2/2 PASS (asbestos flagged, old cabinet = Yes) |
| Visit 2: Conflicts + glare meter | 22/23, 18/19, 16.5 s | 22/23, 18/19, 11.3 s (no photos/quotes) | 1/2 PASS (glare meter rejected) |
| Visit 3: Oil to HP + postponed PV | 23/23, 14/14, 17.9 s | 22/23, 13/14, 10.4 s (no photos/quotes) | 3/3 PASS (blur rejected, PV N/A, 35 deg pitch) |
| Visit 4: Changed conditional checklist (0 code changes) | 22/23, 13/14, 17.7 s | 22/23, 13/14, 13.5 s (no photos/quotes) | 2/2 PASS (conditions hid irrelevant items, new custom asbestos item filled) |

## Honest Limits

- Capture gate `8/8` score is on hand-picked test photos, not a blind field dataset.
- In Visit 1 and Visit 4, a close-up of a corrugated fibre-cement annex roof (`Tile type: Other`) overrode the main roof tile type (`Frankfurt pan tile`). Multi-roof disambiguation (main roof vs annex/dormer) is an open edge case.
- In Visit 2, a beaver-tail dormer photo conflicted with main roof tiles, and the antique meter cabinet conflict did not fire when transcript confidence was low.
- Single photos cannot reliably prove metric distances (like neighbour spacing) without a reference scale, so photo-only answers on those fields are intentionally restricted.

## Security Hygiene

- Strict HTTP security headers (CSP, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`).
- Upload size caps, JPEG/PNG magic-byte validation, filename sanitization, timing-safe token comparison, and optional `ADMIN_TOKEN` cookie protection.
- Birth dates and email addresses are masked in logs (`maskPii` in `server/security.ts`).
- Private hackathon data (transcripts, photos, `runs/`) is never committed to this repository.

## Setup and Usage

Requires Node 22+ and a `GEMINI_API_KEY` (plus optional `GRADIUM_API_KEY` for voice features).

```bash
npm install
npm run typecheck
npm test

# Start the server with local checklist, transcript, and photos
PORT=8787 \
  CHECKLIST=/path/to/checklist.json \
  TRANSCRIPT=/path/to/transcript.json \
  PHOTOS_DIR=/path/to/photos \
  npx tsx server/index.ts
```

Open `http://localhost:8787` in a browser.

## Docs

- [5-Minute Demo Script](docs/demo-script.md)
- [7-Slide Pitch Deck Outline](docs/slides-outline.md)
