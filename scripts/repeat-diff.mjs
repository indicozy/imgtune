#!/usr/bin/env node
// Compares two scan folders of the same URLs: how far one run's wasted total per page moves from the other's.
//
//   node scripts/repeat-diff.mjs <runA> <runB> [--json]
//
// Each folder holds the per-page JSON that `imgtune scan --out` writes. Per page it prints the wasted total (image exact +
// est., video saveable, resources) of each run, the parts and their differences, the relative difference, and page-variant
// when the set of image URLs differs. The summary counts the pages, the exact repeats (equal totals), the variants, and the
// 90th percentile of the relative difference over the pages that are not variants. A page that is not "ok" in a run (failed,
// blocked, broken) is listed as failed with its status and left out of every count, in either run. A time-limited asset
// (a video or an animated image whose encode the time limit stopped, in either run) is listed per page with its URL; a
// time-limited video's saving is left out of both runs' totals for that page, and the summary says how many were cut.
// Needs a build first: `npm run build`.
// Variants: by imageUrlSetHash when both pages have it; else by the <img> src of page.images, which is the reference viewport's only.
import { resolve, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { compareRuns, summarizePage } = await import(pathToFileURL(join(root, "dist", "repeat-diff.js")).href);
const { readRunPages } = await import(pathToFileURL(join(root, "dist", "summary.js")).href);

const args = process.argv.slice(2);
const json = args.includes("--json");
const [runA, runB] = args.filter((arg) => arg !== "--json");
if (!runA || !runB) {
  console.error("usage: node scripts/repeat-diff.mjs <runA> <runB> [--json]");
  process.exit(2);
}

const readRun = async (dir) => readRunPages(resolve(dir));
const [runAPages, runBPages] = [await readRun(runA), await readRun(runB)];
// A URL that failed in either run is not compared, and is not "only in" the other run.
const failedUrls = new Set([...runAPages.failed, ...runBPages.failed].map((f) => f.url));
const report = compareRuns(runAPages.pages.map(summarizePage), runBPages.pages.map(summarizePage));
report.onlyInA = report.onlyInA.filter((url) => !failedUrls.has(url));
report.onlyInB = report.onlyInB.filter((url) => !failedUrls.has(url));
report.failed = { a: runAPages.failed, b: runBPages.failed };

if (json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  for (const [label, list] of [["A", runAPages.failed], ["B", runBPages.failed]]) {
    for (const f of list) console.log(`failed in ${label} (excluded): ${f.url} [${f.status}]${f.error ? ` ${f.error}` : ""}`);
  }
  const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
  const pct = (value) => (value === null ? "n/a" : `${value.toFixed(1)} %`);
  console.log(`page${" ".repeat(40)} total A   total B   diff      rel     image A/B          video A/B          resources A/B`);
  for (const p of report.pages) {
    const url = p.url.length > 40 ? `${p.url.slice(0, 39)}…` : p.url.padEnd(40);
    const pair = (part) => `${kb(part.a)}/${kb(part.b)}`;
    console.log(
      `${url} ${kb(p.total.a).padStart(9)} ${kb(p.total.b).padStart(9)} ${kb(p.total.diff).padStart(9)} ${pct(p.relDiff).padStart(8)}  ${pair(p.image).padEnd(18)} ${pair(p.video).padEnd(18)} ${pair(p.resources)}${p.variant ? "  page-variant" : ""}${p.timeLimited.length > 0 ? `  time-limited ${p.timeLimited.length} (video cut ${p.timeLimitedCut})` : ""}`,
    );
  }
  for (const url of report.onlyInA) console.log(`only in A: ${url}`);
  for (const url of report.onlyInB) console.log(`only in B: ${url}`);
  const s = report.summary;
  for (const page of s.timeLimitedList) {
    console.log(`time-limited: ${page.url}: ${page.assets.map((asset) => `${asset.kind} ${asset.url}`).join(", ")}`);
  }
  console.log(
    `\n${s.pages} page(s) compared; failed ${runAPages.failed.length} in A, ${runBPages.failed.length} in B (excluded); exact repeats ${s.exactRepeats}; page-variant ${s.variants}; 90th percentile relative difference ${pct(s.p90RelativeDiff)} (non-variant pages)`,
  );
  console.log(
    `time-limited: ${s.timeLimited} page(s), ${s.timeLimitedAssets} asset(s) listed; ${s.timeLimitedCut} video file(s) cut from both runs' totals (a saving left out; animated images have none in the totals)`,
  );
}
