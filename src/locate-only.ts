// `imgtune scan <dev-url> --locate-only --from <measured.json>`: reads the React owner source of the images a measured
// scan flagged (a saving or sharpness growth), from a dev page at one viewport. No image body is read, nothing is decoded,
// encoded or scored. Writes a copy of the measured scan with the sources joined in (locate-join.ts says how).

import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { writeFileAtomic } from "./atomic.js";
import { DEFAULT_VIEWPORTS } from "./config.js";
import { applyLocate, applyLocateVideos, devImagesOf, devVideosOf, isFlagged, isFlaggedVideo, joinLocate, joinKeyOfImage, joinKeyOfRecord, joinVideos, locateReasons, readMeasuredScan, resolvedCountOf, resolvedVideoCountOf, type DevImage, type LocateJoin, type LocateSummary, type MeasuredPage } from "./locate-join.js";
import { observeLight, rootOf } from "./remote.js";
import { applyTextFinds, locateByText, projectRelative, TEXT_LIMITS } from "./locate-text.js";
import { parseAllowHosts, thirdPartyFromFlags, type ThirdPartyPolicy } from "./third-party.js";
import type { PageResult } from "./remote.js";
import { unreadSourceNote } from "./source-root.js";
import { safeText } from "./text.js";
import { IMGTUNE_VERSION } from "./version.js";

/** The viewport a locate reads when --viewports does not name one: the scan's reference viewport. */
export const DEFAULT_LOCATE_VIEWPORT = "iphone-15";

export interface LocateArgs {
  url: string;
  from: string;
  viewport?: string;
  out?: string;
  ignoreRobots: boolean;
  /** --root: the folder the project sources are read from. */
  root?: string;
  /** Third-party requests: allowed by default, as in a scan (--block-third-party, --allow-host). */
  thirdParty: ThirdPartyPolicy;
}

const USAGE = "usage: imgtune scan <dev-url> --locate-only --from <measured-scan.json> [--viewports <name>] [--locate-out <file>]";

const KNOWN_VIEWPORTS: readonly string[] = DEFAULT_VIEWPORTS.map((v) => v.name);

/** The arguments after `scan` for --locate-only. Throws with the message the CLI prints. */
export function parseLocateArgs(argv: string[]): LocateArgs {
  let url: string | undefined;
  let from: string | undefined;
  let viewport: string | undefined;
  let out: string | undefined;
  let root: string | undefined;
  let ignoreRobots = false;
  let blockThirdParty = false;
  let allowHosts: string[] | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--locate-only") continue;
    if (arg === "--ignore-robots") {
      ignoreRobots = true;
      continue;
    }
    if (arg === "--block-third-party") {
      blockThirdParty = true;
      continue;
    }
    // --allow-third-party: deprecated, accepted as a no-op (the note is printed by the CLI).
    if (arg === "--allow-third-party") continue;
    if (arg === "--from" || arg === "--viewports" || arg === "--locate-out" || arg === "--root" || arg === "--allow-host") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) throw new Error(`${arg} needs a value (${USAGE})`);
      i++;
      if (arg === "--from") from = value;
      else if (arg === "--locate-out") out = value;
      else if (arg === "--root") root = value;
      else if (arg === "--allow-host") allowHosts = parseAllowHosts(value);
      else {
        if (!KNOWN_VIEWPORTS.includes(value)) throw new Error(`--viewports takes one viewport name for --locate-only, one of ${KNOWN_VIEWPORTS.join(", ")}`);
        viewport = value;
      }
      continue;
    }
    if (arg.startsWith("--")) throw new Error(`${safeText(arg)} is not an option of --locate-only (${USAGE})`);
    if (url !== undefined) throw new Error(`--locate-only reads one dev page (${USAGE})`);
    let parsed: URL;
    try {
      parsed = new URL(arg);
    } catch {
      throw new Error(`${safeText(arg)} is not a URL (${USAGE})`);
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error(`${safeText(arg)} is not an http or https URL`);
    url = parsed.href;
  }
  if (url === undefined) throw new Error(USAGE);
  if (from === undefined) throw new Error(`--locate-only needs --from <measured-scan.json> (${USAGE})`);
  return { url, from, viewport, out, ignoreRobots, root, thirdParty: thirdPartyFromFlags(blockThirdParty, allowHosts) };
}

/** The default output: the measured file's name with `.located.json` in its place. */
export function defaultLocateOut(from: string): string {
  return `${from.replace(/\.json$/i, "")}.located.json`;
}

const REASON_TEXT: Record<string, string> = {
  "not-measured": "not measured at this viewport",
  "no-dev-image": "no image with this URL on the dev page",
  "count-differs": "the dev page has a different number of this URL and alt",
  "alt-differs": "alt text differs and the URL is not unique",
  "no-order": "no element order: the scan is older than this feature (scan again)",
  "joined-no-file": "joined to the dev page, but the dev build gives no project file and line",
};

/**
 * The exit code and the last line of the locate command, keyed on the resolved counts (the flagged images and videos with a file
 * and line). Joined elements with no file do not make the run a success: 1 with "nothing located" when none resolved.
 */
export function locateVerdictOf(counts: { flagged: number; joined: number; resolved: number }, outPath: string): { exitCode: number; line: string } {
  if (counts.flagged > 0 && counts.resolved === 0) {
    const line =
      counts.joined > 0
        ? "nothing located with a project file and line: the dev page's images matched, but the dev build gives no file for them (see the reasons above)"
        : "nothing located: is this the dev page of the measured scan, with the same images?";
    return { exitCode: 1, line };
  }
  return { exitCode: 0, line: `next: imgtune hints ${safeText(outPath)}` };
}

/**
 * The flagged-images count line of the locate command. "located" counts only the images with a resolved project file and line;
 * the joined count (the dev element matched) is shown as its own count. Not located is the flagged images that lack a file:line.
 */
export function locateCountLine(flagged: number, joined: number, resolved: number): string {
  return `flagged images: ${flagged}; located (file:line): ${resolved}; joined to the dev page: ${joined}; not located: ${flagged - resolved}`;
}

/** The join reasons of the flagged images that a text search located without a join, counted by reason (undefined when none). */
export function textNotJoinedOf(join: LocateJoin, finds: Map<string, unknown>): Record<string, number> | undefined {
  const counts: Record<string, number> = {};
  for (const [record, reason] of join.reasons) {
    if (finds.has(record.id)) counts[reason.code] = (counts[reason.code] ?? 0) + 1;
  }
  return Object.keys(counts).length > 0 ? counts : undefined;
}

/** `imgtune scan <dev-url> --locate-only`: the text to print and the exit code (1 when nothing joined). */
export async function locateCommand(argv: string[], cwd: string, log: (message: string) => void): Promise<{ output: string; exitCode: number }> {
  const args = parseLocateArgs(argv);
  const { page: measured, dropped } = await readMeasuredScan(args.from, cwd);
  if (dropped > 0) log(`warning: ${dropped} image record(s) of ${safeText(args.from)} are not usable and were left out`);
  const viewport = args.viewport ?? (measured.viewports.includes(DEFAULT_LOCATE_VIEWPORT) ? DEFAULT_LOCATE_VIEWPORT : measured.viewports[0]);
  if (viewport === undefined || !measured.viewports.includes(viewport)) {
    throw new Error(`${safeText(args.from)} has no measured viewport to locate at (measured: ${measured.viewports.map((v) => safeText(v)).join(", ")})`);
  }
  // A page that redirected is measured where it ended (finalUrl): the dev page is compared with that.
  const measuredPath = new URL(measured.finalUrl ?? measured.url).pathname;
  const devPath = new URL(args.url).pathname;
  if (devPath !== measuredPath) throw new Error(`the dev page path ${safeText(devPath)} is not the measured page's ${safeText(measuredPath)}`);

  const flagged = measured.images.filter(isFlagged);
  const flaggedSet = new Set(flagged);
  const flaggedPatterns = new Set(flagged.map((r) => joinKeyOfRecord(r)));
  const started = Date.now();
  const root = await rootOf(args.root, cwd);
  const light = await observeLight(args.url, {
    cwd,
    root,
    viewports: DEFAULT_VIEWPORTS.filter((v) => v.name === viewport).map((v) => ({ ...v })),
    log,
    ignoreRobots: args.ignoreRobots,
    wanted: (img, pageUrl) => flaggedPatterns.has(joinKeyOfImage(img, pageUrl)),
    thirdParty: args.thirdParty,
    videos: true,
  });
  if (light.status !== "ok") {
    return { output: `locate: the dev page is ${light.status}${light.error ? `: ${safeText(light.error)}` : ""}\n`, exitCode: 1 };
  }
  const observation = light.observations[0];
  const devImages = devImagesOf(observation, args.url, light.resolved);
  const unread = await unreadSourceNote(
    devImages.flatMap((d) => (d.kind === "unread" && d.file !== undefined ? [d.file] : [])),
    cwd,
    root,
  );
  const join = joinLocate(measured.images, viewport, devImages, (record) => flaggedSet.has(record));
  // Videos are joined by URL (no element order): a flagged video (one that costs bytes per view) gets its dev file:line.
  const videoJoin = joinVideos(measured.videos ?? [], devVideosOf(observation, args.url, light.resolvedVideos), isFlaggedVideo);
  const flaggedVideos = (measured.videos ?? []).filter(isFlaggedVideo).length;

  const imagesJoined = applyLocate(measured.images, join, viewport);
  // A flagged image with no file:line after the join (none on the dev build, or not joined) is searched for in the project's
  // sources (locate-text.ts). The record ids are the join's keys: a joined record is found by its id.
  const devOf = new Map<string, DevImage>();
  for (const [record, joined] of join.pairs) devOf.set(record.id, joined.dev);
  // The project the text is searched in: --root, else the working directory (the scan's own project).
  const textRoot = root ?? resolve(cwd);
  const text = await locateByText(
    imagesJoined.filter((r) => isFlagged(r) && r.locator.file === undefined),
    {
      root: textRoot,
      owners: (record) => {
        const files = (devOf.get(record.id)?.frameworkFiles ?? []).flatMap((f) => {
          const rel = projectRelative(textRoot, f);
          return rel === undefined ? [] : [rel];
        });
        return files.length > 0 ? files : undefined;
      },
    },
  );
  const imagesLocated = applyTextFinds(imagesJoined, text.finds);
  // The joined images that the text search located are no longer "joined, no file": the reasons count what is left.
  const resolvedDev = resolvedCountOf(imagesJoined);
  const textJoined = [...text.finds.keys()].filter((id) => devOf.has(id)).length;
  const resolved = resolvedCountOf(imagesLocated);
  // The time of the whole locate, the text search included.
  const seconds = (Date.now() - started) / 1000;
  const summary: LocateSummary = {
    url: args.url,
    viewport,
    scannedAt: new Date().toISOString(),
    imgtuneVersion: IMGTUNE_VERSION,
    seconds: Math.round(seconds * 10) / 10,
    flagged: flagged.length,
    joined: join.pairs.size,
    notJoined: flagged.length - join.pairs.size,
    devLeft: join.devLeft.length,
    noOrder: join.noOrder,
    reasons: locateReasons(join, resolvedDev + textJoined, new Set(text.finds.keys())),
    textNotJoined: textNotJoinedOf(join, text.finds),
  };
  const located: PageResult = {
    ...measured,
    locate: summary,
    images: imagesLocated,
    ...(measured.videos !== undefined ? { videos: applyLocateVideos(measured.videos, videoJoin) } : {}),
  };
  const outPath = resolve(cwd, args.out ?? defaultLocateOut(args.from));
  if (outPath === resolve(cwd, args.from)) throw new Error("--locate-out must not be the measured scan itself");
  await mkdir(dirname(outPath), { recursive: true });
  await writeFileAtomic(outPath, `${JSON.stringify(located, null, 2)}\n`, { root: dirname(outPath) });

  const lines = [
    `locate: ${safeText(args.url)} at ${viewport} in ${summary.seconds} s (no image bytes read, nothing decoded or scored)`,
    locateCountLine(summary.flagged, summary.joined, resolved),
  ];
  for (const [code, count] of Object.entries(summary.reasons)) lines.push(`  not located, ${count}: ${REASON_TEXT[code] ?? code}`);
  for (const [code, count] of Object.entries(summary.textNotJoined ?? {})) {
    lines.push(`  located by text, not joined, ${count}: ${REASON_TEXT[code] ?? code} (the dev page did not match these images; the file is a text match)`);
  }
  if (text.searched > 0) {
    lines.push(
      text.complete
        ? `text search of the project's sources, for ${text.searched} image(s) with no file:line: located ${text.located}; ambiguous ${text.ambiguous} (more than one line matches); no match ${text.none}`
        : `text search stopped early: ${text.stopped ?? "a cap or the time limit"}. Located ${text.located} by text before it stopped; the other ${text.searched - text.located} were not searched or not unique`,
    );
  }
  if (text.skipped.length > 0) {
    const shown = text.skipped.slice(0, 10).map((f) => safeText(f)).join(", ");
    lines.push(`text search skipped ${text.skipped.length} file(s) over ${TEXT_LIMITS.fileBytes / (1024 * 1024)} MB (not searched): ${shown}${text.skipped.length > 10 ? ", and more" : ""}`);
  }
  const resolvedVideos = resolvedVideoCountOf(located.videos ?? []);
  if (flaggedVideos > 0) lines.push(`flagged videos: ${flaggedVideos}; located (file:line): ${resolvedVideos}; joined to the dev page: ${videoJoin.pairs.size}; not located: ${flaggedVideos - resolvedVideos}`);
  if (summary.devLeft > 0) lines.push(`dev images of a flagged URL with no measured partner: ${summary.devLeft}`);
  if (summary.noOrder > 0) lines.push(`measured elements without an element order: ${summary.noOrder} (the scan is older: scan again)`);
  lines.push(`wrote ${safeText(outPath)}`);
  const verdict = locateVerdictOf(
    { flagged: flagged.length + flaggedVideos, joined: summary.joined + videoJoin.pairs.size, resolved: resolved + resolvedVideos },
    outPath,
  );
  lines.push(verdict.line);
  const exitCode = verdict.exitCode;
  return { output: `${lines.join("\n")}\n${unread ?? ""}`, exitCode };
}
