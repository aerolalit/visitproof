import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { parseArgs } from "node:util";
import { runVisit } from "../server/pipeline.ts";
import type { Status } from "../shared/types.ts";

const IMAGE_EXTS = new Set([".jpg", ".jpeg", ".png"]);

async function resolvePhotoPaths(photosArg?: string): Promise<string[]> {
  if (!photosArg) return [];
  const entries = photosArg
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const paths: string[] = [];
  for (const entry of entries) {
    const info = await stat(entry);
    if (info.isDirectory()) {
      const names = (await readdir(entry)).sort();
      for (const name of names) {
        if (IMAGE_EXTS.has(extname(name).toLowerCase())) {
          paths.push(join(entry, name));
        }
      }
    } else {
      paths.push(entry);
    }
  }
  return paths;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      checklist: { type: "string" },
      transcript: { type: "string" },
      photos: { type: "string" },
      out: { type: "string", default: "runs/result.json" },
    },
  });

  if (!values.checklist || !values.transcript) {
    console.error(
      "Usage: tsx scripts/analyze.ts --checklist <path> --transcript <path> [--photos <dir or comma separated files>] [--out runs/result.json]"
    );
    process.exit(1);
  }

  const photoPaths = await resolvePhotoPaths(values.photos);
  const result = await runVisit({
    checklistPath: values.checklist,
    transcriptPath: values.transcript,
    photoPaths,
  });

  const outPath = values.out ?? "runs/result.json";
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, JSON.stringify(result, null, 2), "utf8");

  const counts: Record<Status, number> = {
    filled: 0,
    missing: 0,
    conflict: 0,
    needs_human: 0,
    not_applicable: 0,
  };
  for (const item of result.items) {
    counts[item.status]++;
  }

  console.log(`Wrote ${outPath}`);
  console.log(
    `Timings (s): transcript=${result.timings.transcript} photos=${result.timings.photos} total=${result.timings.total}`
  );
  console.log(`Tokens: ${result.tokens} (dropped quotes: ${result.droppedQuotes})`);
  console.log(
    `Status counts: filled=${counts.filled} missing=${counts.missing} conflict=${counts.conflict} needs_human=${counts.needs_human} not_applicable=${counts.not_applicable}`
  );

  const conflicts = result.items.filter((i) => i.status === "conflict");
  if (conflicts.length > 0) {
    console.log(`\nConflicts (${conflicts.length}):`);
    for (const c of conflicts) {
      console.log(`  - ${c.itemId}: ${c.note}`);
    }
  }

  if (result.flags.length > 0) {
    console.log(`\nFlags (${result.flags.length}):`);
    for (const f of result.flags) {
      const scope = f.itemIds.length > 0 ? ` [${f.itemIds.join(", ")}]` : "";
      console.log(`  - [${f.level}]${scope} ${f.text}`);
    }
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
