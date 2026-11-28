# VisitProof: 5-Minute Live Demo Script

**Track:** Reonic "Site Visit Copilot" (Big Berlin Hack 2026)  
**Target length:** 5:00 (live walkthrough + backup ready)  
**Rubric alignment:** Visit goes in -> checklist fills with evidence -> red "Can I leave?" gate with blockers, photo refused with reason, then fixed -> Proof Board with own tests and honest failures.

---

## Pre-Demo Checklist (30 seconds before going on stage)

- App running locally on Visit 3 (oil heating to heat pump conversion) with clean state.
- Browser tab ready: VisitProof main screen (`http://localhost:8787`), which also includes the live Proof Board section at the bottom.
- Local test photos ready for the capture gate demo:
  - **Bad photo:** open service connection box (or closed meter cabinet / blurry shot)
  - **Good photo:** open meter cabinet or closed service box with sticker
- Backup ready: saved Visit 3 JSON result and recorded fallback video in case of venue network issues.

---

## 0:00 - 0:45 | Part 1: A Visit Happens

**Goal:** Establish the core question ("Can I leave?") and feed a real site visit into VisitProof.

**On screen:**
- Show the VisitProof header (`Add transcript`, `Add photos`, `Analyze visit`) with Visit 3 loaded.
- Click **Analyze visit** and point to the live progress timer.

**What to say:**
- "Installer capacity is the bottleneck of the energy transition. Consultants already have tools for summaries and follow-ups, but the hardest moment is still standing in the homeowner's hallway asking one question: **Can I leave?**"
- "If you drive away with a closed meter cabinet photo, a missed roof detail, or a spoken guess that contradicts a measurement, the planner hits a wall and someone has to go back."
- "Here is Visit 3: an oil heating to heat pump conversion. We drop in the raw meeting transcript and 11 unsorted site photos, and run VisitProof."
- "In our measured browser run on Visit 3, the full pipeline completes end to end in **19 seconds**."

---

## 0:45 - 1:55 | Part 2: The Checklist Fills Itself With Evidence

**Goal:** Show structured checklist completion, verifiable evidence, trap handling, and planner flags.

**On screen:**
- Scroll briefly through the filled **Checklist** grouped by block and segment.
- Click 2 to 3 filled items so the right-hand **Evidence** panel opens:
  1. **A transcript-backed trap item** (roof pitch corrected from 40 to 35 by an invoice around minute 29, neighbour distance guessed 6 m and measured 3.60 m, door width guessed 80 cm and measured 71 cm).
  2. **A photo-backed item** showing the sorted photo with its red SVG highlight box.
  3. **A postponed-scope item** (solar postponed around 5:11 in Visit 3, collapsed under N/A with the verbatim quote) and **Flags** highlighting the outdated meter cabinet and rejected blurry/finger photo.

**What to say:**
- "VisitProof runs two parallel passes with Gemini, one per transcript segment and one across the photos, then merges them through deterministic reconciliation."
- "Every answer is keyed by checklist item ID and backed by direct evidence. Click any field to see the verbatim speaker quote with timestamp, or the photo with a highlight box."
- "Notice how it handles real conversation traps in Visit 3: 40 degrees is corrected to 35 from an invoice, 6 m becomes 3.60 m measured, 80 cm becomes 71 cm, and postponed solar items are marked N/A with the homeowner's quote instead of blocking the visit."

---

## 1:55 - 3:40 | Part 3: Red "Can I Leave?" Gate, Photo Refusal, and Fix to Green

**Goal:** Demonstrate the blocking gate, live photo refusal with a concrete reason, recovery with a valid photo, and manual resolution turning the gate green.

**On screen:**
- Point to the red **Can I leave?** banner at the top showing the blocker count (plus **Speak blockers** and **Record voice note** via Gradium).
- Show **Blockers** grouped by owner: `Consultant on site`, `Ask the homeowner`, and `Electrician`.
- Click **Take photo** on a photo blocker to open the signed-token QR / capture dialog.
- **Step A (Refusal):** Upload a bad photo (e.g., blurry/incomplete shot or closed meter cabinet). Wait ~4 seconds for the verdict. Show the explicit refusal message explaining why it failed and how to retake it.
- **Step B (Accept):** Upload a valid photo. Show it pass the capture gate, attach to the checklist item, and clear that blocker.
- **Step C (Manual refinement to Green):** Resolve remaining blockers (or mark postponed items **Not applicable** with a required reason) and watch the **Can I leave?** banner turn **green**.

**What to say:**
- "Right now the banner is **red**. Blockers are grouped by owner so the consultant knows what to fix on site versus what needs the homeowner or an electrician."
- "Watch what happens when we submit a bad photo through the signed capture link: refused in about 4 seconds with a plain reason. In our capture gate tests, refusals take **3.5 to 4.9 seconds** and catch 8 out of 8 test cases."
- "Now we submit a valid retake: accepted, attached to the checklist slot, and the blocker clears. Once all blockers are resolved, the banner turns **green**: safe to leave."

---

## 3:40 - 4:45 | Part 4: Proof Board, Own Tests, and Honest Failures

**Goal:** Prove technical rigor with measured benchmarks, test methodology, and transparent limitations.

**On screen:**
- Scroll to the **Proof Board (4-visit eval)** card directly in the app.

**What to say:**
- "There is no hidden test set, so we built our own 4-visit Proof Board comparing our pipeline against a single plain prompt:"
  - "Across 3 transcripts, our transcript pipeline hits **69/69** Radio/Checkbox items and **47/47** traps in **12 to 14 seconds** with zero dropped quotes."
  - "On Visit 1, it catches the suspected asbestos annex roof and old meter cabinet. On Visit 2, it rejects the flash-glare meter photo. On Visit 3, it scores **23/23** choices and **14/14** traps, beating the plain prompt while adding verified quotes, photo sorting, and blockers. On Visit 4, we swapped in a modified checklist with conditional rules and a brand-new asbestos item: **zero code changes**, irrelevant items hid automatically, and the new item filled itself."
- "Where does it still fail? We show our honest limits right on the board:"
  - "In Visit 1 and Visit 4, a close-up photo of an annex asbestos roof overrode the main roof's Frankfurt pan tile type. Multi-roof disambiguation (main roof vs annex or dormer) is a real edge case."
  - "Our 8/8 capture gate score is on hand-picked test photos, not a blind field set."
  - "Photos alone cannot prove exact metric distances like neighbour spacing, so we restrict photo-only answers on those fields."

---

## 4:45 - 5:00 | Closing

**On screen:** Return to the green **Can I leave?** banner.

**What to say:**
- "VisitProof turns the end of a site visit into a fast, evidence-backed pre-departure check: fewer return visits, fewer installation-day surprises, and a checklist the planner can trust. Thank you."
