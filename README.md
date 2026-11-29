# VisitProof

**"Can I leave?"** Site visit copilot for solar and heat pump installers (Big Berlin Hack 2026, Reonic track).

**Live PWA demo (Google Cloud Run, `europe-west3`):** https://visitproof-728129504519.europe-west3.run.app
**2-Minute Demo Video:** [docs/visitproof-demo-2min.mp4](docs/visitproof-demo-2min.mp4) | **Pitch Deck (PDF):** [docs/visitproof-pitch-deck.pdf](docs/visitproof-pitch-deck.pdf)

Open the live URL to explore **3 pre-seeded German house visits** immediately with zero uploads:
- **Mueller House** (`Not yet: 1 blocker`): realistic oil boiler, open meter cabinet, and roof photos, 9 transcript turns, verbatim quotes, photo bounding boxes, and 2 risk flags.
- **Weber Residence** (`Ready to check`): 4 photos (including a closed-door flash-glare meter cabinet photo) + 9 transcript turns ready for a 1-tap live Gemini run and photo quality gate refusal.
- **Schmidt Villa** (`Safe to leave`, `8/8 ready`): complete visit unlocking Reonic Handoff, JSON export, and Vonage 2FA sign-off.
- Tap **Reset** on any analyzed house to clear its analysis and re-run Gemini live anytime.

VisitProof takes unsorted site-visit photos and live voice/transcript notes, fills any Reonic-schema checklist with grounded evidence, and tells the consultant on their phone whether they are clear to leave. A wrong, blurry, or incomplete photo is refused on the spot with a plain retake reason.

## Key Features

- **"Can I leave?" Gate & Safe-to-Leave Handoff:** Reonic sunset-coral banner while blockers remain, grouped by who must act (`Consultant on site`, `Ask the homeowner`, `Electrician`). Turns mint emerald when clear, unlocking **Copy Handoff Summary**, **Export JSON**, and optional **Vonage 2FA Sign-Off**.
- **Installable Mobile-First PWA:** React 19 + Vite + Tailwind CSS + self-hosted `Plus Jakarta Sans` + `manifest.webmanifest` + network-first `sw.js` + iOS/Android standalone safe-area support + Multi-Shot Site Camera with shutter flash and haptics.
- **Single Guided Homeowner Photo Link:** One signed expiring QR / URL (`HMAC-SHA256`, pinned to `visitId`, 30-minute TTL) walks a homeowner step-by-step through every missing photo (`Photo 1 of N`) with live quality verification and a gallery fallback.
- **Real-Time Gradium WebSocket Voice & Hands-Free Call Mode:**
  - `server/voice-ws.ts` + `client/src/lib/voice-stream.ts`: Streams native 24 kHz PCM to Gradium WebSocket STT (`wss://api.gradium.ai/api/speech/asr`) for ~200 ms live captions and streams 24 kHz PCM back from Gradium WebSocket TTS (`wss://api.gradium.ai/api/speech/tts`, ~400 ms time-to-first-audio).
  - **Call Mode** detects pauses hands-free, answers questions grounded on the active visit, **applies live voice checklist updates**, and supports 1-tap **Interrupt & Speak** with connect/disconnect chimes.
- **Multimodal Speaker Diarization (`Consultant` vs. `Homeowner`):** Stopping a live recording sends the audio clip to Gemini (`diarizeAudioToTurns`), which separates distinct voices and roles into color-coded `Consultant` and `Homeowner` turns and updates the checklist automatically.
- **Vonage Verify 2FA + SMS Delivery:**
  - `server/vonage.ts`: Full 4-step **Vonage Verify API** 2FA sign-off (`POST /api/2fa/start` -> 6-digit SMS OTP -> `POST /api/2fa/check` -> access granted/denied) plus 1-tap **Vonage SMS** delivery (`POST /api/capture-sms`) for the Homeowner Photo Guide.
- **ClickHouse Cloud Real-Time AI Agent Observability:** `server/clickhouse.ts` streams every live Gemini analysis, photo quality gate verdict, Gradium Call Mode turn, and Vonage 2FA event asynchronously into a ClickHouse `MergeTree` table (`visitproof_events`) and queries live SQL aggregations (`count()`, `quantile(0.95)(latency_ms)`, photo gate pass/refusal rate, recent traces) inside the **Proof Board** tab (`/api/analytics`).
- **Proof Board:** Built-in 4-visit benchmark (`eval/proof-board.ts` and `eval/proof-board-summary.json`) comparing the multi-step pipeline against a single plain prompt, including a modified conditional checklist and honest limits.

## Architecture

```mermaid
flowchart LR
  subgraph Client["Client Layer"]
    PWA["React 19 PWA (Desktop & Mobile)"]
    CAP["Guided Homeowner Photo Page"]
  end

  subgraph Server["Node 22 + TypeScript on Google Cloud Run"]
    API["REST + SSE API (server/index.ts)"]
    WS["Voice WebSocket Bridge (server/voice-ws.ts)"]
    DET["Deterministic Reconciler & Gate (checklist, reconcile, gate)"]
  end

  subgraph AI["AI & Sponsor Services"]
    GEM["Google Gemini (gemini-3.8-flash: Text, Vision, Audio)"]
    GRAD["Gradium AI (24 kHz PCM WebSocket STT & TTS)"]
    VON["Vonage (Verify 2FA OTP + Guided Link SMS)"]
    CH["ClickHouse Cloud (MergeTree Events + Live SQL)"]
  end

  PWA -->|"REST / SSE"| API
  CAP -->|"Signed HMAC-SHA256 Token"| API
  PWA <-->|"24 kHz PCM Call Mode"| WS
  API -->|"Parallel Segment Text + Photo Boxes + Gate"| GEM
  GEM -->|"Structured JSON + Quotes"| DET
  DET -->|"Blockers, Flags, Safe-to-Leave"| API
  WS <-->|"Live Captions + Streaming Audio"| GRAD
  API -->|"2FA Sign-Off & SMS Link"| VON
  API -.->|"Async JSONEachRow Telemetry"| CH
  CH -->|"Live p95 & Trace SQL"| API
```

## Side-Challenge Technical Specifications

Full engineering rationale and Architecture Decision Records (ADRs) are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

| Track / Sponsor | Live Tech Spec | Implementation & Tests |
|---|---|---|
| **Reonic (Main Track)** | Reonic JSON checklist loader + `conditionalAction` visibility, parallel transcript & photo extraction, bounding boxes, live photo quality gate, owner-grouped blockers, 4-visit Proof Board (`69/69` choices, `47/47` traps, `0` code changes on Visit 4) | [`server/checklist.ts`](server/checklist.ts), [`server/transcript.ts`](server/transcript.ts), [`server/photos.ts`](server/photos.ts), [`server/reconcile.ts`](server/reconcile.ts), [`server/gate.ts`](server/gate.ts), [`eval/proof-board.ts`](eval/proof-board.ts) |
| **Google DeepMind (Gemini)** | `gemini-3.8-flash` live across 6 multimodal paths (text, vision bounding boxes, photo quality gate, audio diarization, voice Q&A + live updates, spoken briefing) with strict `responseSchema` | [`server/gemini.ts`](server/gemini.ts), [`server/transcript.ts`](server/transcript.ts), [`server/photos.ts`](server/photos.ts), [`server/gradium.ts`](server/gradium.ts) |
| **Google Cloud Run** | Non-root `node:22-slim` container, `/healthz`, SSE progress streaming, 3 pre-seeded German house scenarios live in `europe-west3` | [`Dockerfile`](Dockerfile), [`server/index.ts`](server/index.ts) |
| **Gradium AI Voice** | Native 24 kHz PCM WebSocket STT (`wss://api.gradium.ai/api/speech/asr`) + streaming 24 kHz PCM TTS (`wss://api.gradium.ai/api/speech/tts`), hands-free Call Mode with barge-in | [`server/voice-ws.ts`](server/voice-ws.ts), [`client/src/lib/voice-stream.ts`](client/src/lib/voice-stream.ts), [`server/gradium.test.ts`](server/gradium.test.ts) |
| **Vonage (2FA + SMS)** | 4-step Vonage Verify API 2FA (`start` -> SMS OTP -> `check` -> grant/deny) on Consultant Sign-Off + Vonage SMS delivery for guided homeowner photo links | [`server/vonage.ts`](server/vonage.ts), [`server/vonage.test.ts`](server/vonage.test.ts) |
| **ClickHouse Cloud** | Async `JSONEachRow` ingestion into `MergeTree` table `visitproof_events` (GCP `europe-west4`) + live SQL (`count()`, `quantile(0.95)`, `sum(tokens)`, `countIf()`) in Proof Board (`/api/analytics`) | [`server/clickhouse.ts`](server/clickhouse.ts), [`server/clickhouse.test.ts`](server/clickhouse.test.ts) |

## Visual Proof by Challenge

### 1. Google Cloud Run + 3 Pre-Seeded German Visits
![Site Visits Dashboard](docs/screenshots/01-visits-dashboard.png)

### 2. Reonic Main Track + Google Gemini (Gate, Bounding Boxes & Verbatim Proof)
![Can I Leave Gate and Gemini Bounding Box](docs/screenshots/02-gate-evidence-gemini.png)

### 3. Live Photo Quality Gate Refusal + Guided Homeowner Link (Vonage SMS & QR)
![Homeowner Photo Guide with Vonage SMS and Flagged Glare Photo](docs/screenshots/03-homeowner-sms-vonage.png)

### 4. Safe-to-Leave Reonic Handoff + Vonage Verify 2FA Sign-Off
![Safe to Leave Handoff and Vonage 2FA Sign-Off](docs/screenshots/04-safe-handoff-vonage-2fa.png)

### 5. ClickHouse Cloud Live SQL Observability + 4-Visit Proof Board
![ClickHouse Cloud AI Agent Observability and Proof Board](docs/screenshots/05-clickhouse-proof-board.png)

## Gemini Model Documentation

Every live AI capability in VisitProof runs on **Google Gemini (`gemini-3.8-flash`)** with strict structured JSON schemas (`responseMimeType: "application/json"`, `responseSchema`):

| Pipeline Step | File | Modality | Model & Thinking | Purpose |
|---|---|---|---|---|
| Transcript Extraction | `server/transcript.ts` | Text | `gemini-3.8-flash` (`low`) | Parallel per-segment checklist extraction with verbatim quote grounding and late-correction handling |
| Photo Classification & Boxes | `server/photos.ts` | Vision (JPEG/PNG) | `gemini-3.8-flash` (`low`) | Slot mapping, normalized bounding boxes (`[ymin, xmin, ymax, xmax]`), and glare/blur/finger rejection |
| Live Photo Quality Gate | `server/index.ts` | Vision (JPEG/PNG) | `gemini-3.8-flash` (`low`) | Strict pass/refuse check on phone retakes with plain 1-sentence retake reason |
| Audio Speaker Diarization | `server/gradium.ts` | Audio (WAV) | `gemini-3.8-flash` (`low`) | Splits live visit recordings into timestamped `Consultant` vs. `Homeowner` turns |
| Voice Copilot Q&A + Live Updates | `server/gradium.ts` | Text (grounded) | `gemini-3.8-flash` (`low`) | Answers visit questions and emits validated checklist overrides (`Radio`, `Checkbox`, `Freetext`, `N/A`) |
| Natural Spoken Briefing | `server/gradium.ts` | Text | `gemini-3.8-flash` (`low`) | Summarizes blockers into 2 to 3 natural conversational sentences before Gradium TTS |

Deterministic stages (`server/checklist.ts`, `server/reconcile.ts`, `server/gate.ts`) handle schema loading, `conditionalAction` visibility rules, photo-vs-speech conflict reconciliation, postponed-scope N/A propagation, and owner-grouped blocker calculation.

## Measured Results

- **Transcript benchmark (3 visits, `gemini-3.8-flash` low thinking):** `69/69` Radio/Checkbox items and `47/47` conversation traps in `12 to 14 s` (`0` wrong filled, `0` dropped quotes).
- **Capture photo gate (8 hand-picked test cases):** `8/8` expected verdicts; refusals in `3.5 to 4.9 s`, accepts in `5.0 to 8.3 s`.
- **Automated test suite:** `21/21` unit tests passing (`npm test`) plus full Playwright E2E checks across Mobile (`390x844`) and Desktop (`1280x800`) with `0` console/page errors and `0` horizontal overflow.
- **4-Visit Proof Board (`eval/proof-board-summary.json`):**

| Visit | Pipeline (choices / traps / time) | Plain prompt (choices / traps / time) | Domain checks |
|---|---|---|---|
| Visit 1: Asbestos roof + old meter cabinet | 22/23, 13/14, 17.1 s | 22/23, 13/14, 12.7 s (no photos/quotes) | 2/2 PASS (asbestos flagged, old cabinet = Yes) |
| Visit 2: Conflicts + glare meter | 22/23, 18/19, 16.5 s | 22/23, 18/19, 11.3 s (no photos/quotes) | 1/2 PASS (glare meter rejected) |
| Visit 3: Oil to HP + postponed PV | 23/23, 14/14, 17.9 s | 22/23, 13/14, 10.4 s (no photos/quotes) | 3/3 PASS (blur rejected, PV N/A, 35 deg pitch) |
| Visit 4: Changed conditional checklist (0 code changes) | 22/23, 13/14, 17.7 s | 22/23, 13/14, 13.5 s (no photos/quotes) | 2/2 PASS (conditions hid irrelevant items, new custom asbestos item filled) |

## Honest Limits

- Capture gate `8/8` score is on hand-picked test photos, not a blind field dataset.
- In Visit 1 and Visit 4, a close-up of a corrugated fibre-cement annex roof (`Tile type: Other`) overrode the main roof tile type (`Frankfurt pan tile`). Multi-roof disambiguation (main roof vs. annex/dormer) is an open edge case.
- In Visit 2, a beaver-tail dormer photo conflicted with main roof tiles, and the antique meter cabinet conflict did not fire when transcript confidence was low.
- Single photos cannot reliably prove metric distances (like neighbour spacing) without a reference scale, so photo-only answers on those fields are intentionally restricted.

## Security Hygiene

- Strict HTTP security headers (CSP including `manifest-src`, `worker-src`, `font-src`, `connect-src`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`).
- Upload size caps, JPEG/PNG magic-byte validation, filename sanitization, timing-safe HMAC token verification pinned to `visitId`, and optional `ADMIN_TOKEN` cookie protection.
- Birth dates and email addresses are masked in logs (`maskPii` in `server/security.ts`).
- Non-root Docker container (`node:22-slim`). Zero exposed API keys or private hackathon data in this repository.

## Setup and Usage

Requires Node 22+ and `GEMINI_API_KEY` (plus optional `GRADIUM_API_KEY` for voice, `VONAGE_API_KEY` / `VONAGE_API_SECRET` for SMS & 2FA, and `CLICKHOUSE_URL` / `CLICKHOUSE_USER` / `CLICKHOUSE_PASSWORD` for live SQL observability).

```bash
npm install
npm run build
npm run typecheck
npm test

# Start the server (auto-seeds the public Mueller House demo visit by default)
PORT=8787 npx tsx server/index.ts
```

Open `http://localhost:8787` in a browser.

## Docs

- [2-Minute Demo Video (MP4)](docs/visitproof-demo-2min.mp4)
- [Pitch Deck (PDF)](docs/visitproof-pitch-deck.pdf) ([HTML](docs/visitproof-pitch-deck.html))
- [Architecture & Engineering Decisions (ADRs)](docs/ARCHITECTURE.md)
- [5-Minute Demo Script](docs/demo-script.md)
- [7-Slide Pitch Deck Outline](docs/slides-outline.md)
