// Times the transcript pass for one visit. Usage: tsx scripts/bench.ts <checklist> <transcript> <out>
import { readFile, writeFile } from "node:fs/promises";
import { loadChecklist } from "../server/checklist.ts";
import { analyzeTranscript } from "../server/transcript.ts";
import { reconcile } from "../server/reconcile.ts";

const [checklist, transcriptPath, out] = process.argv.slice(2);
const items = await loadChecklist(checklist);
const transcript = JSON.parse(await readFile(transcriptPath, "utf8"));
const start = performance.now();
const pass = await analyzeTranscript(items, transcript);
const seconds = (performance.now() - start) / 1000;
const results = reconcile(items, pass.candidates, []);
await writeFile(out, JSON.stringify({ seconds, tokens: pass.tokens, droppedQuotes: pass.droppedQuotes, items: results, flags: pass.flags }));
console.log(`${seconds.toFixed(1)}s tokens=${pass.tokens} dropped=${pass.droppedQuotes}`);
