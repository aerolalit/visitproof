# VisitProof Architecture & Engineering Decisions

This document explains how VisitProof is designed, the key engineering trade-offs made during Big Berlin Hack 2026, and the exact technical specifications for each core and sponsor integration.

## 1. System Overview

VisitProof uses a **hybrid AI + deterministic architecture**:
- **Multimodal AI (`gemini-3.8-flash`)** handles perception and language understanding (transcript extraction, photo classification, bounding boxes, quality gating, audio speaker diarization, grounded voice Q&A, and spoken summaries).
- **Deterministic TypeScript** handles schema loading, conditional visibility, conflict reconciliation, postponed-scope propagation, blocker ownership, and security tokens so business rules never hallucinate.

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

### Live Site-Visit Processing Flow

```mermaid
sequenceDiagram
  actor Consultant
  participant App as VisitProof Server (Cloud Run)
  participant Gemini as Google Gemini (3.8-flash)
  participant Gate as Deterministic Reconciler & Gate
  participant Vonage as Vonage (SMS & Verify 2FA)
  participant CH as ClickHouse Cloud

  Consultant->>App: Upload photos + transcript (or tap Check Visit)
  par Parallel Transcript Segments
    App->>Gemini: Extract checklist items + verbatim quotes
  and Parallel Vision Analysis
    App->>Gemini: Classify slots + bounding boxes + quality check
  end
  Gemini-->>App: Strict schema JSON candidates + photo verdicts
  App->>Gate: Apply conditionalAction rules, conflict check, owner grouping
  Gate-->>Consultant: Coral Gate (Blockers by owner) or Emerald Gate (Safe to leave)
  App-->>CH: Async JSONEachRow telemetry (latency, tokens, pass/refuse)
  Consultant->>App: Generate Homeowner Link / Send SMS
  App->>Vonage: Send signed expiring link via SMS
  Consultant->>App: Sign Off (2FA) on Safe-to-Leave Handoff
  App->>Vonage: Trigger & verify 6-digit SMS OTP
  Vonage-->>Consultant: Access granted (Reonic Handoff unlocked)
```

---

## 2. Architecture Decision Records (ADRs)

### ADR-1: Parallel Per-Segment Transcript Extraction vs. Single Monolithic Prompt
- **Problem:** Early tests sending an entire site-visit transcript and full checklist in one prompt took `33 to 238 s` and occasionally dropped verbatim quotes. A multi-pass "evidence court" claim-ranking approach scored worse on Radio/Checkbox items and was dropped.
- **Decision:** `server/transcript.ts` partitions checklist items by segment and runs `gemini-3.8-flash` (`thinkingLevel: "low"`) in parallel with strict JSON `responseSchema` constrained to valid checklist `partIds`.
- **Measured Result:** Latency dropped to **`12 to 14 s`** while achieving **`69/69` (`100%`)** choice accuracy, **`47/47` (`100%`)** trap accuracy, `0` wrong fills, and `0` dropped quotes across 3 full German site visits.

### ADR-2: Deterministic Schema & Conditional Visibility (`0` Code Changes)
- **Problem:** Installers frequently modify checklists (adding custom items or `conditionalAction` hide/show rules). Hardcoding checklist logic breaks on any new template.
- **Decision:** `server/checklist.ts` parses any Reonic-schema JSON checklist dynamically, and `server/reconcile.ts` evaluates `conditionalAction` rules deterministically after merging transcript, photo, and override candidates.
- **Measured Result:** Verified on **Visit 4** of the Proof Board (`eval/proof-board-summary.json`), where a modified checklist with conditional rules and a new custom item ran with `0` code changes.

### ADR-3: Intentional Restriction on Photo-Only Metric Distances
- **Problem:** Vision models hallucinate metric distances (such as `< 5 m` outdoor heat pump setback to a neighbour's building) from single uncalibrated photos.
- **Decision:** `server/photos.ts` restricts photo-only answers on distance/measurement items unless corroborated by transcript/laser measurement, preventing false confidence.

### ADR-4: Postponed-Scope Propagation & Conflict Reconciliation
- **Problem:** When a homeowner postpones solar PV during a heat pump visit, naive pipelines still flag missing PV roof photos as blockers. Conversely, when a photo contradicts speech, silent overwrites hide real risks.
- **Decision:** `server/reconcile.ts` propagates `not_applicable` quotes from postponed blocks to missing photo slots in the same block, and flags `high` severity conflicts when high-confidence photo evidence disagrees with transcript speech.

### ADR-5: Real-Time 24 kHz PCM WebSockets for Gradium Voice
- **Problem:** REST audio upload/download adds 3 to 5 seconds of turn latency, breaking hands-free use in a basement boiler room.
- **Decision:** `server/voice-ws.ts` and `client/src/lib/voice-stream.ts` stream raw 24 kHz PCM frames (`frame_size=1920`) directly over WebSockets to Gradium ASR and stream 24 kHz PCM audio back from Gradium TTS (~200 ms live captions, ~400 ms time-to-first-audio, auto-pause turn-taking, and 1-tap barge-in).

### ADR-6: Non-Blocking Async Telemetry into ClickHouse Cloud
- **Problem:** Synchronous analytics writes add latency and risk failing user requests if an external database blips.
- **Decision:** `server/clickhouse.ts` fires asynchronous `INSERT INTO visitproof_events FORMAT JSONEachRow` calls with 5 s timeouts and PII masking (`maskPii`), while `GET /api/analytics` runs real-time SQL aggregations (`count()`, `quantile(0.95)(latency_ms)`, `sum(tokens)`, `countIf()`) for the Proof Board.

### ADR-7: Vonage Verify 2FA on Safe-to-Leave Sign-Off (Not Login)
- **Problem:** Adding a mandatory login wall slows down field consultants and creates friction for judges evaluating the app.
- **Decision:** `server/vonage.ts` places the 4-step Vonage Verify 2FA check (`start` -> SMS OTP -> `check` -> grant/deny) strictly on the high-stakes **Safe-to-Leave Consultant Sign-Off** action, keeping initial capture uncluttered while locking down final sign-off and export.

---

## 3. Side-Challenge Technical Specifications

### Reonic Track (Core Site Visit Copilot)
- **Pipeline:** `server/checklist.ts`, `server/transcript.ts`, `server/photos.ts`, `server/reconcile.ts`, `server/gate.ts`, `server/pipeline.ts`
- **Capabilities:** Reonic JSON checklist schema + `conditionalAction` rules, verbatim timestamped quote grounding, normalized photo bounding boxes (`[ymin, xmin, ymax, xmax]`), live photo quality gate (`POST /api/photo-live`, `POST /api/capture`), owner-grouped blockers, Reonic Handoff summary + JSON export, and 4-visit Proof Board (`eval/proof-board.ts`).
- **Pre-Seeded Demo Scenarios (`samples/`):** `Mueller House` (1 blocker, pre-analyzed), `Weber Residence` (4 photos incl. closed-door flash glare + 9-turn transcript, ready for 1-click live Gemini run), `Schmidt Villa` (8/8 Safe to leave).

### Google DeepMind ("Best use of Gemini")
- **Model:** `gemini-3.8-flash` via Google Generative Language API (`server/gemini.ts`) using structured JSON outputs (`responseMimeType: "application/json"`, `responseSchema`).
- **6 Live Multimodal Paths:**
  1. Text extraction (`server/transcript.ts`)
  2. Vision slot classification + bounding boxes (`server/photos.ts`)
  3. Vision live photo quality gate (`server/index.ts`)
  4. Audio speaker diarization into `Consultant` vs. `Homeowner` turns (`server/gradium.ts`: `diarizeAudioToTurns`)
  5. Grounded voice Q&A + validated live checklist overrides (`server/gradium.ts`: `answerVisitQuestion`, `applyVoiceUpdates`)
  6. Natural spoken blocker summary (`server/gradium.ts`: `summarizeBlockersForSpeech`)

### Google Cloud Run
- **Deployment:** `Dockerfile` (`node:22-slim`, non-root `node` user, `PORT=8080`, `/healthz`), deployed in `europe-west3` at `https://visitproof-728129504519.europe-west3.run.app`.

### Gradium AI Voice
- **Protocols & Endpoints:**
  - WebSocket ASR: `wss://api.gradium.ai/api/speech/asr` (`input_format: "pcm"`, `24000 Hz`, 1920-sample frames) in `server/voice-ws.ts`
  - WebSocket TTS: `wss://api.gradium.ai/api/speech/tts` (`output_format: "pcm_24000"`) in `server/voice-ws.ts`
  - HTTP fallback TTS/ASR in `server/gradium.ts`
- **Tests:** `server/gradium.test.ts`

### Vonage ("Lock It Down with 2FA" + SMS)
- **APIs & Endpoints (`server/vonage.ts`, `server/index.ts`):**
  - **Vonage Verify API:** `https://api.nexmo.com/verify/json` (`POST /api/2fa/start`) and `https://api.nexmo.com/verify/check/json` (`POST /api/2fa/check`) implementing all 4 steps (trigger, SMS OTP delivery, code check, grant/deny).
  - **Vonage SMS API:** `https://rest.nexmo.com/sms/json` (`POST /api/capture-sms`) to text the signed guided homeowner photo link.
- **Validation & Tests:** Strict E.164 digit normalization (`/^\d{8,15}$/`), OTP code validation (`/^\d{4,6}$/`), PII-masked error messages, tested in `server/vonage.test.ts`.

### ClickHouse ("Best Build on ClickHouse")
- **Database:** ClickHouse Cloud (GCP `europe-west4`), `MergeTree` table `visitproof_events` (`ORDER BY (event_type, created_at)`).
- **Ingestion (`server/clickhouse.ts`):** Async HTTP `INSERT INTO visitproof_events FORMAT JSONEachRow` on every `visit_analysis`, `photo_gate`, `voice_call`, `voice_diarize`, and `vonage_2fa` event.
- **Real-Time SQL Queries (`GET /api/analytics`):** `count()`, `round(quantile(0.95)(latency_ms))`, `sum(tokens)`, `countIf(event_type = 'photo_gate' AND ok = 1)`, `countIf(event_type = 'photo_gate' AND ok = 0)`, and ordered recent traces rendered live in the Proof Board UI.
- **Tests:** `server/clickhouse.test.ts`

---

## 4. Security & Verification Summary

- **Security (`server/security.ts`, `server/security.test.ts`):** Visit-wide `HMAC-SHA256` tokens (30-min TTL, timing-safe verification), JPEG/PNG magic-byte checks, upload size caps, filename sanitization, `maskPii()` for birth dates and emails, strict CSP and security headers, zero committed secrets.
- **Automated Tests (`npm test`):** `21/21` unit tests across 6 suites (`clickhouse`, `gate`, `gradium`, `reconcile`, `security`, `vonage`), `tsc --noEmit` clean, plus Playwright E2E checks across Desktop (`1280x720`) and Mobile (`390x844`) with `0` errors and `0` horizontal overflow.
