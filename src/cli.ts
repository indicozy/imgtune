#!/usr/bin/env node
import { scanCommand } from "./remote.js";
import { hintsCommand } from "./hints.js";
import { recheckScan } from "./recheck.js";
import { locateCommand } from "./locate-only.js";
import { sizesRecheck } from "./sizes-recheck.js";
import { imageCommand } from "./image-file.js";
import { compareCommand } from "./compare.js";
import { reportCommand } from "./report.js";
import { runCommand, DEFAULT_RUN_DIR, DEFAULT_DEEP } from "./run.js";
import { DEFAULT_RESOURCE_SAMPLE } from "./resource-sample.js";
import { hintsDiffCommand, pagesCommand } from "./diff/pages-command.js";
import { checkCommand, DEFAULT_CHECK_DIR, DEFAULT_CHECK_SAMPLE } from "./check.js";
import { auditCommand, DEFAULT_AUDIT_DIR, DEFAULT_MAX_LOCALES } from "./audit.js";
import { indexCommand, DEFAULT_INDEX_MAX_PAGES, INDEX_USAGE } from "./index-command.js";
import { ALLOW_THIRD_PARTY_NOTE } from "./third-party.js";
import { svgBudgetNoteOf } from "./checks.js";
import { summaryCommand } from "./summary.js";
import { UsageError } from "./usage-error.js";
import { ChromiumMissingError } from "./browser.js";
import { IMGTUNE_VERSION } from "./version.js";

const progress = (message: string) => {
  process.stderr.write(`imgtune: ${message}\n`);
};

/** Option lines, keyed by flag. The scan help lists the flags the scan reads. */
const OPTION_HELP = {
  out: ["--out <dir>", "directory for the JSON files (default: .imgtune/scan)"],
  noCache: ["--no-cache", "do not read or write the result cache in .imgtune/cache (the numbers are computed again)"],
  noResources: ["--no-resources", "skip the resource phase: no capture of the non-image responses, so none of the resource findings (compression, favicons, fonts, SVG, Lottie, 3D, audio, loading, JavaScript and CSS)"],
  checks: [
    "--checks <list>",
    "turn on the opt-in checks: audio (measure the audio re-encode and lazy load), vector (trace flat images to SVG, see --svg-budget), or all. A comma list, e.g. audio,vector. Off by default; an unknown name is an error",
  ],
  resourceTime: ["--resource-time <s>", "time limit of the heavy resource work (3D, fonts, SVG, audio, lottie re-encodes), in seconds, 0 to 3600 (default 60); items over it are reported as not measured"],
  gpuEncode: [
    "--gpu-encode",
    "EXPERIMENTAL: encode the videos and animated images on the GPU (NVENC, CUDA VMAF); off by default (CPU encodes). Bytes are scaled to a CPU encode (÷1.4)",
  ],
  root: [
    "--root <dir>",
    "folder project source files are read from (default: the nearest folder above the cwd that holds the file, else the nearest with a package.json or .git)",
  ],
  scanRoot: [
    "--root <dir>",
    "the project folder, for naming JS modules from its .next build (a build with .next/BUILD_ID); source files are read from it too",
  ],
  aggressive: ["--aggressive", "also report a delta 4 column (never used for the claim)"],
  viewports: ["--viewports <names>", "comma-separated viewport names to measure (default: all six)"],
  survey: [
    "--survey",
    "fast site-wide pass: viewports iphone-15 and desktop, no quality estimate, 4 pages at once, 3 s network-idle cap. Exact savings only, labelled as such; an explicit flag here overrides its part",
  ],
  pageConcurrency: ["--page-concurrency <N>", "scan up to N pages at once on one browser, 1 to 6 (default 1; --survey sets 4)"],
  idleTimeout: [
    "--idle-timeout <ms>",
    "cap on the wait for network idle after scroll, 0 to 600000 (default 10000; 0 skips the wait; --survey sets 3000)",
  ],
  sharedLoads: [
    "--shared-loads",
    "one page load per viewport class (mobile, desktop): the other viewports of the class resize the open page. Saves CPU but costs wall time (survey: 98.7 s shared against 69.1 s with a fresh load per viewport); the default loads each viewport fresh",
  ],
  noQuality: ["--no-quality", "skip the SSIMULACRA2 quality measurement"],
  markdown: ["--markdown <file>", "write a PR-comment Markdown summary: per page, its top groups and the method"],
  failOver: [
    "--fail-over <pct>",
    "exit 3 when a page's exact + est. share is above this percentage (default: never fail)",
  ],
  summaryJson: ["--summary-json <file>", "write one JSON file with every page's status and numbers"],
  harness: [
    "--harness",
    "the pages are harness routes (a temporary /__imgtune/<component> route, or Storybook): measured in isolation, rung measured-harness",
  ],
  ignoreRobots: [
    "--ignore-robots",
    "scan a page even when robots.txt disallows it (a warning is printed; the verdict is recorded in the JSON)",
  ],
  resume: ["--resume", "reuse the complete pages already in --out that were scanned with the same options"],
  maxPages: ["--max-pages <N>", "stop after N pages (scanned or resumed); run again with --resume to continue"],
  maxImages: ["--max-images <N>", "stop after the page that brings the images counted to N (checked between pages)"],
  mediaBudget: [
    "--media-budget <N>",
    "sample-encode at most N animated images and videos per run, heaviest first, 0 to 1000 (default 20); the rest keep their cheap hints",
  ],
  svgBudget: [
    "--svg-budget <N>",
    "with --checks vector: trace at most N flat images (logos, icons, flat illustrations) to SVG and check them, heaviest first, 0 to 1000 (default 50; 0 traces none)",
  ],
  mediaTime: ["--media-time <s>", "time limit of the media encodes, in seconds, 1 to 3600 (default 600)"],
  videoBar: ["--video-bar <n>", "minimum VMAF of a video or animated encode, 0 to 100 (default 93)"],
  videoStillBar: ["--video-still-bar <n>", "minimum SSIMULACRA2 of the still-frame guard, 0 to 100 (default 65)"],
  maxVideoWidths: ["--max-video-widths <n>", "the most widths each video is served at, 1 to 3 (default 2)"],
  maxQualities: [
    "--max-qualities <N>",
    "the most values next.config's images.qualities may list, 1 to 4 (default 2): next/image qualities are clustered, each mapped up",
  ],
  urlsFrom: [
    "--urls-from <file|sitemap-url>",
    "scan the URLs of a text file (one per line, # comments), a local sitemap.xml, or a remote sitemap (same domain only)",
  ],
  routeMap: [
    "--route-map <file>",
    "route rules for the --sample-per-pattern grouping: JSON, or lines of \"pattern => type\" (see the docs)",
  ],
  samplePerPattern: [
    "--sample-per-pattern <N>",
    "with --urls-from: at most N URLs per route type (/p/*, /c/*: see the docs), spread over the type",
  ],
  blockThirdParty: [
    "--block-third-party",
    "abort the requests to other sites (scripts, fetch and xhr, iframes, media, websockets, beacons). Off by default. Blocking can drop images a page loads through its own API on another host; use it on public sites only when page loads are slow",
  ],
  allowHost: [
    "--allow-host <h1,h2>",
    "with --block-third-party: keep the requests to these exact host names (e.g. an image carousel's script)",
  ],
  storageState: [
    "--storage-state <file>",
    "a Playwright storage state (logged-in session) for every context. It holds session cookies: never commit it",
  ],
  recheck: [
    "--recheck <scan.json>",
    "rescan only the images of an earlier scan that have a fix hint, at the viewports where they rendered, and print before and after",
  ],
  ids: ["--ids <a,b,c>", "with --recheck: only these image ids (from the scan JSON's images[].id)"],
  gpu: [
    "--gpu",
    "score with the GPU scorer (imgtune-ssimu2-gpu, see the docs); opt-in. Falls back to the CPU with a warning",
  ],
  gpuDevice: [
    "--gpu-device <n[,n]>",
    "the GPU to score on, by CUDA index (implies --gpu; default 0; see the GPU notes). A comma list (0,1) gives each GPU its own encode workers with --gpu-encode; the first scores",
  ],
  locateOnly: [
    "--locate-only",
    "read the source of the flagged images from a dev page (React owner data) or a built page with source maps (prod-sourcemap); not a measurement (needs --from)",
  ],
  from: ["--from <scan.json>", "with --locate-only: the measured scan of the same page (its flagged images are located)"],
  locateOut: [
    "--locate-out <file>",
    "with --locate-only: where the joined copy is written (default: the measured file's name with .located.json)",
  ],
  sizesOnly: [
    "--sizes-only",
    "with --recheck: judge the sizes choice only (no bytes decoded, nothing scored), on the dev page",
  ],
  failOnBroken: [
    "--fail-on-broken",
    "exit 4 when a page is broken (a document error, a failed stylesheet, or no images where the survey had some); each broken page gives the reason and the fix",
  ],
  url: ["--url <dev page>", "with --recheck --sizes-only: the dev page to check (default: the page the scan file was located on)"],
} as const;

type OptionKey = keyof typeof OPTION_HELP;

const HELP_FLAG: [string, string] = ["-h, --help", "show this help"];

/** Usage text for one command: the synopsis, a description, and the options it reads. */
function commandHelp(synopsis: string, description: string[], options: OptionKey[]): string {
  const rows = [...options.map((key) => OPTION_HELP[key]), HELP_FLAG];
  const width = Math.max(...rows.map(([flag]) => flag.length)) + 2;
  const lines = rows.map(([flag, text]) => `  ${flag.padEnd(width)}${text}`);
  return `Usage: ${synopsis}\n\n${description.join("\n")}\n\nOptions:\n${lines.join("\n")}\n`;
}

const SCAN_HELP = commandHelp(
  "imgtune scan <url> [<url> ...] [options]",
  [
    "Measure live pages by URL, with no source, config or dev server. Writes one JSON file per page to --out.",
    "With --recheck <scan.json> [--ids a,b,c]: rescans only the named images of an earlier scan, at the viewports where they",
    "rendered, and prints before and after. Exits 1 when an image became undersized or bytes rose without a sharpness fix.",
    "The split flow: measure on a built server (scan), locate the flagged images on dev (scan <dev-url> --locate-only --from",
    "<scan.json>), check each edit batch's sizes on dev (scan --recheck <located.json> --sizes-only --ids a,b), measure again.",
    "Needs Chromium for Playwright: npx playwright install chromium.",
  ],
  [
    "out",
    "scanRoot",
    "noCache",
    "noResources",
    "checks",
    "resourceTime",
    "gpuEncode",
    "aggressive",
    "viewports",
    "survey",
    "noQuality",
    "markdown",
    "failOver",
    "summaryJson",
    "ignoreRobots",
    "harness",
    "resume",
    "maxPages",
    "maxImages",
    "mediaBudget",
    "svgBudget",
    "mediaTime",
    "videoBar",
    "videoStillBar",
    "maxVideoWidths",
    "maxQualities",
    "pageConcurrency",
    "idleTimeout",
    "sharedLoads",
    "urlsFrom",
    "samplePerPattern",
    "routeMap",
    "storageState",
    "blockThirdParty",
    "allowHost",
    "recheck",
    "ids",
    "gpu",
    "gpuDevice",
    "locateOnly",
    "from",
    "locateOut",
    "sizesOnly",
    "url",
    "failOnBroken",
  ],
);

const CHECK_HELP = `Usage: imgtune check <origin | sitemap-url | page-url> | --urls-from <file|sitemap-url> [options]

The production check, in a browser only (no source, no dev server). Survey the URLs (a site's sitemap, or the sitemap of an
origin, or one page, or a list): two viewports, exact savings only, at most --sample-per-pattern URLs per route type (default ${DEFAULT_CHECK_SAMPLE}). Then full-scan the
heaviest page of each route type (six viewports, the quality estimate), heaviest types first, up to --deep. Writes the
check directory: survey/ and deep/ (one JSON per page), urls.txt, run.json (the manifest: imgtune summary reads it) and
report.md (the Markdown report: summary numbers, ranked fixes, heavy pages, sharpness, route types, what was not measured).

Route types group URLs by template: the locale (ae-en, sa_AR) and the device variant (desktop, mobile) are stripped, and
product slugs, ids and listing families collapse to *. --route-map overrides the grouping. Third-party requests are allowed
unless --block-third-party is given. Survey: at most 4 pages at once, 3 s network-idle cap.

Options:
  --urls-from <file|sitemap-url>  a URL list, a local sitemap.xml, or a remote sitemap (instead of the positional URL)
  --sample-per-pattern <N>        the survey measures at most N URLs per route type (default ${DEFAULT_CHECK_SAMPLE})
  --deep <N>                      route types to full-scan, one page each (default ${DEFAULT_DEEP})
  --route-map <file>              route rules, JSON or lines of "pattern => type" (see the docs)
  --out <dir>                     the check directory (default ${DEFAULT_CHECK_DIR}/<timestamp>)
  --qualities <list>              the framework's allowed qualities, e.g. 75,85,100: targets are snapped up to them
  --gpu, --gpu-device <n>         score the deep pages with the GPU scorer (see the GPU notes; not the survey)
  --gpu-encode                    EXPERIMENTAL: encode the deep pages' videos and animated images on the GPU (see scan --help)
  --page-concurrency <N>          pages at once in the deep phase (default 1)
  --idle-timeout <ms>             cap on the network-idle wait in the deep phase (default 10000)
  --checks <list>                 opt-in checks: audio, vector, or all (comma list; off by default)
  --svg-budget <N>                with --checks vector: trace at most N flat images of the deep pages to SVG (default 50; 0 traces none)
  --block-third-party             abort the requests to other sites (off by default; can drop images a page loads from its API)
  --allow-host <h1,h2>            with --block-third-party: keep the requests to these hosts
  --no-cache                      do not read or write the result cache
  --no-resources                  skip the resource phase (compression, favicons, fonts, SVG, Lottie, 3D, audio, loading, JavaScript and CSS findings; no capture of the other responses)
  --resource-time <s>             time limit of the heavy resource work (3D, fonts, SVG, audio, Lottie re-encodes), in seconds, 0 to 3600 (default 60)
  --ignore-robots                 scan pages robots.txt disallows (owned or authorised sites only)
  --storage-state <file>          a logged-in session (holds cookies: never commit it)
  --since <ref>                   diff check (beta): scan only the pages a change since <ref> can affect (the working tree's edits too, unless CI=true)
  --changed-files <file|->        diff check (beta): the change as a unified diff or a path list, from a file or "-" (instead of --since)
  --base-scan <dir>               diff check (beta): an earlier check or audit folder, the base of the comparison
  --index <file|auto>             diff check (beta): the dev-server index the pick reads (default auto: the base commit's, or its nearest ancestor's); a bare --index on a full run writes .imgtune/index/<commit>.json
  --base-url <url>                diff check: scan the same pages on this base origin, for the base
  --max-pages <N>                 diff check: the most pages picked (1 to 500, default 30)
  --fail-on-added <KB>            diff check: exit 3 when the added and grew KB per view, summed over the pages, are over this
  --fail-over <pct>               exit 3 when a deep page's exact + est. share is above this percentage (default: never)
  --markdown <file>               write the PR-comment Markdown summary of the run (the diff's, or the report's)
  --diff-ignore <glob,...>        diff check: more paths to ignore, on top of the defaults (tests, stories, docs, CI, lockfiles)
  --keep-drift                    diff check: count the drift-prone resource changes (dev-server, third-party, font, group) too
  -h, --help                      show this help
`;

const AUDIT_HELP = `Usage: imgtune audit --app <dir> --prod <origin> [--dev <origin>] [options]

The deep mode for your own Next.js app. It reads the app's route files (app/ or src/app/, and pages/ or src/pages/) and
next.config.{js,mjs,ts} (images.qualities), measures the production origin the way "imgtune check" does (survey, then the
heaviest page of each route type), and with --dev locates those pages' images in the sources through the dev server. The
report (report.md) gives the file:line of every located fix and the route file of every route type.

Before the survey, the production home is loaded: if its stylesheets do not load (a CSS host this machine cannot reach),
the audit stops and prints the likely cause. For a Next.js build, set the CDN variable empty for BOTH next build and next start.

Routes: [param] is *, [...slug] and [[...slug]] are **; route groups (name), parallel slots (@slot), intercepting routes
((.)name) and private folders (_name) are not routes. URLs come from --urls-from, else the sitemap of --prod, else a crawl of
its home page (two links deep, at most 500 pages). The static routes are always added.

Options:
  --app <dir>                     the Next.js app's root (the folder with app/ or pages/ and next.config) (required)
  --prod <origin>                 the production origin that is measured (required)
  --dev <origin>                  the dev server origin: the deep pages are located there, with --app as the source root
  --urls-from <file|sitemap-url>  a URL list, a local sitemap.xml, or a remote sitemap (instead of the sitemap or crawl of --prod)
  --max-locales <N>               the values of a dynamic first segment (such as [store]) the crawl expands, at least 1 (default ${DEFAULT_MAX_LOCALES})
  --sample-per-pattern <N>        the survey measures at most N URLs per route type (default ${DEFAULT_CHECK_SAMPLE})
  --deep <N>                      route types to full-scan, one page each (default ${DEFAULT_DEEP})
  --route-map <file>              route rules for the URLs no route file matches (see the docs)
  --qualities <list>              the allowed qualities (default: images.qualities of next.config, else Next's [75])
  --out <dir>                     the audit directory (default ${DEFAULT_AUDIT_DIR}/<timestamp>)
  --gpu, --gpu-device <n>         score the deep pages with the GPU scorer (see the GPU notes; not the survey)
  --gpu-encode                    EXPERIMENTAL: encode the deep pages' videos and animated images on the GPU (see scan --help)
  --page-concurrency <N>          pages at once in the deep phase (default 1)
  --idle-timeout <ms>             cap on the network-idle wait in the deep phase (default 10000)
  --checks <list>                 opt-in checks: audio, vector, or all (comma list; off by default)
  --svg-budget <N>                with --checks vector: trace at most N flat images of the deep pages to SVG (default 50; 0 traces none)
  --block-third-party             abort the requests to other sites (off by default; can drop images a page loads from its API)
  --allow-host <h1,h2>            with --block-third-party: keep the requests to these hosts
  --no-cache                      do not read or write the result cache
  --no-resources                  skip the resource phase (compression, favicons, fonts, SVG, Lottie, 3D, audio, loading, JavaScript and CSS findings; no capture of the other responses)
  --resource-time <s>             time limit of the heavy resource work (3D, fonts, SVG, audio, Lottie re-encodes), in seconds, 0 to 3600 (default 60)
  --ignore-robots                 scan pages robots.txt disallows (owned or authorised sites only)
  --storage-state <file>          a logged-in session (holds cookies: never commit it)
  --since <ref>                   diff check (beta): scan only the pages a change since <ref> can affect (the working tree's edits too, unless CI=true)
  --changed-files <file|->        diff check (beta): the change as a unified diff or a path list, from a file or "-" (instead of --since)
  --base-scan <dir>               diff check (beta): an earlier check or audit folder, the base of the comparison
  --index <file|auto>             diff check (beta): the dev-server index the pick reads (default auto: the base commit's, or its nearest ancestor's); a bare --index on a full run writes .imgtune/index/<commit>.json
  --base-url <url>                diff check: scan the same pages on this base origin, for the base
  --max-pages <N>                 diff check: the most pages picked (1 to 500, default 30)
  --fail-on-added <KB>            diff check: exit 3 when the added and grew KB per view, summed over the pages, are over this
  --fail-over <pct>               exit 3 when a deep page's exact + est. share is above this percentage (default: never)
  --markdown <file>               write the PR-comment Markdown summary of the run (the diff's, or the report's)
  --diff-ignore <glob,...>        diff check: more paths to ignore, on top of the defaults (tests, stories, docs, CI, lockfiles)
  --keep-drift                    diff check: count the drift-prone resource changes (dev-server, third-party, font, group) too
  -h, --help                      show this help
`;

const INDEX_HELP = `${INDEX_USAGE}

Scans the pages on a dev server (next dev, astro dev, vite) with all six viewports and no quality search, and writes
.imgtune/index/<commit>.json (HEAD of the repository) with each page's owner files, chunk files and asset files, and the
inverted map of files to pages. A production build has no owner source: its index has the chunk and asset files only.
The index's own files stay out of the app: the result cache and the asset digests go to cache/ in the index folder (the folder
of --out-index, else .imgtune/index/ under the working directory).

Options:
  --out-index <file>              where the index is written (default .imgtune/index/<commit>.json)
  --max-pages <N>                 the most pages scanned (default ${DEFAULT_INDEX_MAX_PAGES}), one per route type first
  --route-map <file>              route rules for the route types (see the docs)
  --out <dir>                     the per-page scan files (default .imgtune/index/scan/<timestamp>)
  --storage-state <file>          a logged-in session for every page (never commit it)
  --ignore-robots                 scan a page even when robots.txt disallows it
  --no-cache                      do not read the result cache
  -h, --help                      show this help
`;

const PAGES_HELP = `Usage: imgtune pages <origin | sitemap-url | page-url> | --urls-from <file|sitemap-url> (--since <ref> | --changed-files <file|->) [options]

The pages a change can affect, printed with the reason of each: the pages the change reaches through the imports, the
routes it maps to, the public/ assets it loads. Also printed: the site-wide files (with a base, their pages are a sample of the list),
the changed files that map to no page, and the pages over --max-pages. Nothing is scanned. Exit 0.

Options:
  --since <ref>                   the change since <ref> (the working tree's edits too, unless CI=true)
  --changed-files <file|->        the change as a unified diff or a path list, from a file or "-"
  --urls-from <file|sitemap-url>  the URL list (a list line may carry "url  # why": the reason is "agent: why")
  --base-scan <dir>               an earlier check or audit folder: its assets name the pages that load them
  --max-pages <N>                 the most pages picked (1 to 500, default 30)
  --diff-ignore <glob,...>        more paths to ignore, on top of the defaults
  --format text|json              text (default), or the JSON object pages, siteWide, unmapped, capped
  -h, --help                      show this help
`;

const RUN_HELP = `Usage: imgtune run <url> [<url> ...] | --urls-from <file|sitemap-url> [options]

The whole agent flow in one command. Survey every URL (two viewports, exact savings only), group the URLs into route types,
full-scan the heaviest page of each type (heaviest types first, up to --deep), optionally locate them on a dev server
(--dev), group the fix hints by call site, and write the run directory. Then it prints the one-screen summary.

The run directory (default ${DEFAULT_RUN_DIR}/<timestamp>) holds survey/ (one JSON per page), deep/, located/ (with --dev),
hints.json and run.json: the manifest, with every file and every command the run executed, so one step can be re-run.
The run stops before the deep phase when more than half of the survey pages are broken (exit 4) or none was measured (exit 1).

Options:
  --urls-from <file|sitemap-url>  a URL list, a local sitemap.xml, or a remote sitemap (same domain)
  --sample-per-pattern <N>        with --urls-from: at most N URLs per route type in the survey
  --deep <N>                      route types to full-scan, one page each (default ${DEFAULT_DEEP}), heaviest types first
  --route-map <file>              route rules, JSON or lines of "pattern => type" (see the docs)
  --block-third-party             abort the requests to other sites (off by default)
  --allow-host <h1,h2>            with --block-third-party: keep the requests to these hosts
  --out <dir>                     the run directory (default ${DEFAULT_RUN_DIR}/<timestamp>)
  --dev <origin>                  locate the deep pages at the same paths on this dev server (a running dev server)
  --qualities <list>              the framework's allowed qualities, e.g. 75,85,100 (passed to hints)
  --gpu, --gpu-device <n>         score the deep pages with the GPU scorer (see the GPU notes; not the survey)
  --gpu-encode                    EXPERIMENTAL: encode the deep pages' videos and animated images on the GPU (see scan --help)
  --page-concurrency <N>          pages at once in the survey (default 4) and in the deep phase (default 1)
  --idle-timeout <ms>             cap on the network-idle wait (default 3000 in the survey, 10000 in the deep phase)
  --checks <list>                 opt-in checks: audio, vector, or all (comma list; off by default)
  --svg-budget <N>                with --checks vector: trace at most N flat images of the deep pages to SVG (default 50; 0 traces none)
  --no-cache                      do not read or write the result cache
  --no-resources                  skip the resource phase (compression, favicons, fonts, SVG, Lottie, 3D, audio, loading, JavaScript and CSS findings; no capture of the other responses)
  --resource-time <s>             time limit of the heavy resource work (3D, fonts, SVG, audio, Lottie re-encodes), in seconds, 0 to 3600 (default 60)
  --resource-sample <N>           survey pages per route type that capture resources (JavaScript, CSS, fonts, favicons...), spread over the
                                  type, 0 to 1000 (default ${DEFAULT_RESOURCE_SAMPLE}); the deep pages always capture them. Unsampled survey pages say so
  --no-recheck                    do not measure the outlier pages a second time; a page whose image weight changes between two loads is then not marked
  --root <dir>                    the source folder for --dev (a monorepo sub-folder); with --dev or --root, the JS modules are named from its .next build
  --storage-state <file>          a logged-in session (holds cookies: never commit it)
  --ignore-robots                 scan pages robots.txt disallows (owned or authorised sites only)
  -h, --help                      show this help
`;

const SUMMARY_HELP = `Usage: imgtune summary <run dir | scan.json ...> [options]

Prints the one-screen summary of a run directory (its run.json, survey/, deep/, located/ and hints.json), or of scan files
(a folder of scan files works too). At most 40 lines: the site totals, the worst patterns, the deep pages, the top call
sites by saving per view (file:line, or not located and why), the warnings and the next commands.

Options:
  --qualities <list>  with scan files: the framework's allowed qualities (passed to hints)
  -h, --help          show this help
`;

const HINTS_HELP = `Usage: imgtune hints <scan.json> [<scan.json> ...] [options]
       imgtune hints --diff <check or audit run dir>

With --diff: the added, grew and touched hints of a diff check (written by check or audit with --since or --changed-files), for an
agent to apply. The other findings and the untouched count are in the run's run.json.

Prints a compact batch of the per-image fix hints of one or more scanned pages, sorted by the bytes a fix saves. Each hint
names the image, its component and file:line when they resolved, the sizes and quality to use, and the two byte numbers.
Hints of the same call site are grouped across pages; --flat lists each image instead.

Options:
  --page <text>       only pages whose URL contains the text
  --component <name>  only images whose component or file contains the text
  --limit <N>         hints to print (default 10)
  --offset <N>        skip the first N hints (for the next batch)
  --min-kb <N>        only hints that save at least N KB per view
  --top <N>           the N call sites that save the most per view, one line each (no batch, no offset)
  --flat              one hint per image, not grouped by call site
  --qualities <list>  the quality values the framework allows, e.g. 75,85,100 (targets are snapped up to one of them)
  --max-qualities <N>  the most values for next.config's images.qualities, 1 to 4 (default 2); clusters the next/image
                      targets of all the files given into one list (--qualities turns this off)
  --format <text|json>  text (default) or JSON
  -h, --help          show this help
`;

const IMAGE_HELP = `Usage: imgtune image <file|url|glob> [<file|url|glob> ...] [options]

Measures image files without a page: the bytes now, the lowest quality per format (avif, webp, jpeg) that keeps the file's
SSIMULACRA2 bar, and, with --width, the bytes at the width the image is needed at (width x dpr). The bar is measured
against the file itself: 90 (visually lossless) unless --min-score sets another. Files are read, never written, unless
--write names a folder for optimised copies (existing names are never overwritten).
Evidence is "file-mode". Globs: ** walks folders (node_modules and dot folders are skipped).

Media: an animated GIF, animated WebP or APNG gets the candidates of animated AVIF, animated WebP and AV1 MP4 at --width
(the file's own width by default), each the lowest-bytes quality that meets the video bars. A video (MP4, MOV, WebM) is
described; with --reference <original> a candidate is checked against the original: VMAF and the still-frame guard, one
verdict line "VMAF <v> (bar <b>) still p10 <s> (bar <sb>): pass|fail", exit 0 on pass and 1 on fail. Media is local files
only. The encodes need ffmpeg on PATH; without it the sizes are still measured.

Options:
  --width <css px>      the CSS width the image is shown at (the width is then the user's, not the file's); for media, the width
                        compared or searched at (the candidate's own width with --reference)
  --dpr <list>          device pixel ratios for --width (default 1,2)
  --formats <list>      avif, webp, jpeg (default all three)
  --min-score <n>       the SSIMULACRA2 bar, above 0 and at most 100 (default 90)
  --write <dir>         write optimised copies (best format, at the largest needed width) into this folder
  --reference <file>    compare one media candidate with this original (local file): the verdict line and the exit code
  --video-bar <n>       the minimum VMAF of a media encode or check, 0 to 100 (default 93)
  --video-still-bar <n> the still-frame guard's bar, 0 to 100 (default 65), lowered for a source whose own best encode scores low
  --format <text|json>  text (default) or JSON (--json is the same)
  --gpu                 score with the GPU scorer (opt-in; falls back to the CPU with a warning)
  --gpu-device <n>      the GPU to score on, by CUDA index (implies --gpu; default 0). A comma list is accepted: the first GPU
                        scores. CUDA numbers the GPUs fastest first
                        unless CUDA_DEVICE_ORDER=PCI_BUS_ID; with CUDA_VISIBLE_DEVICES set, n indexes the devices it lists.
                        The scorer prints the name of the GPU it opened: check it.
  --gpu-encode          EXPERIMENTAL: encode the videos and animated images on the GPU (NVENC, CUDA VMAF), off by default
  --no-cache            do not read or write the result cache in .imgtune/cache
  -h, --help            show this help
`;

const COMPARE_HELP = `Usage: imgtune compare <before.json> <after.json> [options]

Compares two scans of the same page, image by image: images are paired by their srcset URL pattern and alt (in document
order), so the numbers are built against built and drift does not move bytes onto the wrong image. Prints, per view, the
bytes of the paired images before and after, the bytes saved and the bytes added for sharpness (two numbers, never netted),
then the page total (which includes data drift) and the images in one scan only (listed, not counted).

Options:
  --format <text|json>  text (default) or JSON (every paired change and unpaired image)
  --limit <N>           largest changes and unpaired images to print in text (default 10)
  -h, --help            show this help
`;

const REPORT_HELP = `Usage: imgtune report [options]

Builds a Markdown run report from the agent's ledger (.imgtune/ledger.jsonl, one JSON line per usage: id, file, rung, fix,
status, verified, and reason for a reverted, failed, skipped or unmatched usage). With --compare, the bytes come from the JSON
of imgtune compare --format json. Ledger values are data: they are printed as code spans, never as Markdown.

Options:
  --ledger <file>       the ledger (default .imgtune/ledger.jsonl)
  --compare <file>      the JSON of imgtune compare --format json (the bytes section)
  --out <file>          write the Markdown to this file instead of printing it
  -h, --help            show this help
`;

const USAGE = `Usage: imgtune <command> [options]

imgtune measures page weight on live pages (images, video, hidden downloads, fonts, compression, loading, JavaScript and CSS, 3D, audio, Lottie, SVG) and prints the fix for each. The diff check (check or audit with --since or --changed-files, and pages) reports what a pull request adds.

Commands:
  scan      measure live pages by URL, with no source, config or dev server (writes JSON to --out)
  hints     print a batch of the per-image fix hints of a scan file
  image     measure image files or URLs without a page (--width, --dpr, --formats, --write)
  compare   the per-image before and after of two scans of one page (saved and sharpness bytes)
  report    a Markdown run report from the ledger (and the compare JSON)
  index     (beta) the dev-server index of a site: each page's owner files, chunk files and assets, for the diff check (--index)
  pages     (beta) the pages a change can affect (--since or --changed-files), with the reason of each; nothing is scanned
  check     the production check: survey, heaviest page per route type, deep scan, a Markdown report (browser only)
  audit     the deep mode for a Next.js app: check, plus the route files, the qualities and --dev locate of the sources
  run       the whole flow: survey, heaviest pages, deep scan, locate (--dev), hints, one run directory and summary
  summary   the one-screen summary of a run directory or of scan files

Run "imgtune audit --help", "imgtune check --help", "imgtune run --help", "imgtune summary --help", "imgtune scan --help", "imgtune hints --help", "imgtune image --help", "imgtune compare --help", "imgtune report --help", "imgtune index --help" or "imgtune pages --help" for the options of each command.

Options:
  --version           print the version
  -h, --help          show this help
`;

/** Shell exit codes of a run stopped by a signal: 128 + the signal number. */
const SIGNAL_EXIT: Record<"SIGINT" | "SIGTERM", number> = { SIGINT: 130, SIGTERM: 143 };
/** The most a first signal waits for the run to clean up (media scratch, ffmpeg children) before the process exits. */
const CLEANUP_MS = 2000;

/** Aborted on the first SIGINT or SIGTERM: the media phase and the image command stop, ffmpeg children are killed and their
 * scratch folders removed (the abort is seen in their `finally` blocks). The process then exits within CLEANUP_MS with the
 * signal's exit code, so a Ctrl-C or a supervisor's SIGTERM always ends the run. A second signal exits at once.
 */
const interrupt = new AbortController();
let interrupts = 0;
/** The first signal received, which sets the exit code of an interrupted run. */
let received: "SIGINT" | "SIGTERM" | undefined;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    interrupts++;
    received ??= signal;
    if (interrupts > 1) process.exit(SIGNAL_EXIT[signal]);
    interrupt.abort();
    setTimeout(() => process.exit(SIGNAL_EXIT[signal]), CLEANUP_MS);
  });
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes("--version")) {
    process.stdout.write(`${IMGTUNE_VERSION}\n`);
    return;
  }
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    if (argv[0] === "hints") process.stdout.write(HINTS_HELP);
    else if (argv[0] === "image") process.stdout.write(IMAGE_HELP);
    else if (argv[0] === "compare") process.stdout.write(COMPARE_HELP);
    else if (argv[0] === "report") process.stdout.write(REPORT_HELP);
    else if (argv[0] === "run") process.stdout.write(RUN_HELP);
    else if (argv[0] === "check") process.stdout.write(CHECK_HELP);
    else if (argv[0] === "audit") process.stdout.write(AUDIT_HELP);
    else if (argv[0] === "pages") process.stdout.write(PAGES_HELP);
    else if (argv[0] === "index") process.stdout.write(INDEX_HELP);
    else if (argv[0] === "summary") process.stdout.write(SUMMARY_HELP);
    else process.stdout.write(argv.includes("scan") ? SCAN_HELP : USAGE);
    return;
  }

  if (argv.includes("--allow-third-party")) progress(ALLOW_THIRD_PARTY_NOTE);
  const svgBudgetNote = svgBudgetNoteOf(argv);
  if (svgBudgetNote !== undefined) progress(svgBudgetNote);

  if (argv[0] === "check") {
    const outcome = await checkCommand(argv.slice(1), process.cwd(), progress);
    process.stdout.write(outcome.output);
    process.exitCode = outcome.exitCode;
    return;
  }

  if (argv[0] === "audit") {
    const outcome = await auditCommand(argv.slice(1), process.cwd(), progress);
    process.stdout.write(outcome.output);
    process.exitCode = outcome.exitCode;
    return;
  }

  if (argv[0] === "hints" && argv.includes("--diff")) {
    const outcome = await hintsDiffCommand(argv.slice(1).filter((a) => a !== "--diff"), process.cwd());
    process.stdout.write(outcome.output);
    process.exitCode = outcome.exitCode;
    return;
  }

  if (argv[0] === "index") {
    const outcome = await indexCommand(argv.slice(1), process.cwd(), progress);
    process.stdout.write(outcome.output);
    process.exitCode = outcome.exitCode;
    return;
  }

  if (argv[0] === "pages") {
    const outcome = await pagesCommand(argv.slice(1), process.cwd(), progress);
    process.stdout.write(outcome.output);
    process.exitCode = outcome.exitCode;
    return;
  }

  if (argv[0] === "scan" && argv.includes("--locate-only")) {
    const outcome = await locateCommand(argv.slice(1), process.cwd(), progress);
    process.stdout.write(outcome.output);
    process.exitCode = outcome.exitCode;
    return;
  }

  if (argv[0] === "scan" && argv.includes("--recheck") && argv.includes("--sizes-only")) {
    const outcome = await sizesRecheck(argv.slice(1), process.cwd(), progress);
    process.stdout.write(outcome.output);
    process.exitCode = outcome.exitCode;
    return;
  }

  if (argv[0] === "scan" && argv.includes("--recheck")) {
    const outcome = await recheckScan(argv.slice(1), process.cwd(), progress);
    process.stdout.write(outcome.output);
    process.exitCode = outcome.exitCode;
    return;
  }

  if (argv[0] === "image") {
    const outcome = await imageCommand(argv.slice(1), process.cwd(), undefined, undefined, interrupt.signal);
    process.stdout.write(outcome.output);
    process.exitCode = received !== undefined ? SIGNAL_EXIT[received] : outcome.exitCode;
    return;
  }

  if (argv[0] === "hints") {
    const hints = await hintsCommand(argv.slice(1), process.cwd());
    process.stdout.write(hints.output);
    process.exitCode = hints.exitCode;
    return;
  }

  if (argv[0] === "run") {
    const outcome = await runCommand(argv.slice(1), process.cwd(), progress);
    process.stdout.write(outcome.output);
    process.exitCode = outcome.exitCode;
    return;
  }

  if (argv[0] === "summary") {
    const outcome = await summaryCommand(argv.slice(1), process.cwd());
    process.stdout.write(outcome.output);
    process.exitCode = outcome.exitCode;
    return;
  }

  if (argv[0] === "report") {
    const outcome = await reportCommand(argv.slice(1), process.cwd());
    process.stdout.write(outcome.output);
    process.exitCode = outcome.exitCode;
    return;
  }

  if (argv[0] === "compare") {
    const outcome = await compareCommand(argv.slice(1), process.cwd());
    process.stdout.write(outcome.output);
    process.exitCode = outcome.exitCode;
    return;
  }

  if (argv[0] !== "scan") {
    console.error(`imgtune: Unknown command "${argv[0]}": expected scan, check, audit, pages, index, run, summary, hints, image, compare or report`);
    process.exitCode = 2;
    return;
  }
  const outcome = await scanCommand(argv.slice(1), process.cwd(), progress, interrupt.signal);
  process.stdout.write(outcome.output);
  process.exitCode = received !== undefined ? SIGNAL_EXIT[received] : outcome.exitCode;
}

main().catch((err: unknown) => {
  if (err instanceof ChromiumMissingError) {
    console.error(err.message);
    process.exitCode = 2;
    return;
  }
  if (err instanceof UsageError) {
    console.error(`imgtune: ${err.message}`);
    process.exitCode = 2;
    return;
  }
  console.error(`imgtune: ${(err as Error).message}`);
  if (process.env.IMGTUNE_DEBUG === "1" && err instanceof Error && err.stack) {
    console.error(err.stack);
  }
  process.exitCode = 1;
});
