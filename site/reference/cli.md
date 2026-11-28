---
description: "Every npx imgtune command and flag, including scan --recheck, with their defaults."
---

# CLI commands and flags

```sh
npx imgtune <command> [options]
npx imgtune --help
npx imgtune <command> --help
npx imgtune --version
```

ImgTune needs Node.js 20.9 or later and Chromium for Playwright (`npx playwright install chromium`). When Chromium is missing,
ImgTune prints that command and exits with status 2. `image` and `hints` need no browser.

The CLI prints the savings as `exact`, `exact + est.` and `sharpness`. The `exact + est.` figure is the estimated saving, the one
number the site reports. [How it measures](/guide/how-it-measures) explains how it is built.

## Commands

| command | what it does |
| --- | --- |
| `check` | the production check, in a browser only: survey the URLs of a site (or a list), full-scan the heaviest page of each route type, and write `report.md` and a run directory. No source needed |
| `run` | the whole flow in one command: survey every URL, full-scan the heaviest page of each route type, locate them on a dev server (`--dev`), group the fix hints by call site, write a run directory with a manifest, and print a one-screen summary |
| `summary` | the one-screen summary of a run directory or of scan files (at most 40 lines) |
| `scan` | measure live pages by URL on a built server (no source needed). Writes one JSON file per page. With `--locate-only`, reads the source of the flagged images from a dev page. With `--recheck`, rechecks fixed images (`--sizes-only` on dev, in seconds) |
| `hints` | print a batch of the per-image fix hints of one or more scan files (one per page) |
| `image` | measure image files or URLs without a page: the bytes, the lowest quality per format, and the bytes at a width |
| `compare` | the per-image before and after of two scans of one page: saved and added-for-sharpness bytes, paired by URL pattern and alt |
| `report` | a Markdown run report from the agent's ledger, with the compare JSON for the bytes |
| `index` | the dev-server index of a site: each page's owner files, chunk files and assets, written to `.imgtune/index/<commit>.json` for the diff check. Run it against a dev server |
| `pages` | the pages a change can affect (`--since` or `--changed-files`), each with its reason, the site-wide files, the unmapped files and the capped pages. Nothing is scanned |
| `audit` | the deep mode for a Next.js app: the route files and `next.config`, the production check, and with `--dev` the `file:line` of each fix |

## check

```sh
npx imgtune check <origin | sitemap-url | page-url> [options]
npx imgtune check --urls-from <file|sitemap-url> [options]
```

The production check. It needs a browser and the URLs, and no source, dev server or config. It runs, in order:

1. **survey**: every URL of the list, or at most `--sample-per-pattern N` per route type (default 3). Two viewports, exact savings
   only, no estimate, at most 4 pages at once. A bare origin reads its `/sitemap.xml`, and falls back to the home page
   when there is none. No third-party request is blocked unless `--block-third-party` is given.
2. **deep**: the heaviest page of each route type (see "Route types"), full-scanned on six viewports with the quality
   estimate, heaviest types first, up to `--deep <N>` (default 20). The types the cap leaves out are named in the report.
   A deep page the browser could not load is retried once: the next-heaviest measured page of its route type is scanned in
   its place, and the report names both. The failed page still counts as failed.
   `--gpu`, `--gpu-device`, `--gpu-encode`, `--page-concurrency`, `--idle-timeout`, `--qualities`, `--no-cache`, `--no-resources`, `--resource-time`, `--checks`, `--svg-budget`, `--ignore-robots`,
   `--storage-state`, `--block-third-party` and `--allow-host` apply here.
3. **report**: `report.md`, built from the two phases.

The check directory (`--out`, default `.imgtune/check/<timestamp>`) holds `survey/`, `deep/`, `urls.txt`, `run.json` (the
manifest: `imgtune summary` reads it, and each phase counts its ok, broken and failed pages) and `report.md`. The report has these sections, in order: the header (the site, the
counts, the time per phase); the summary numbers (survey and deep, with the estimate marked ≈ and the sharpness as its own
number, never netted); the ranked fixes (merged across the deep pages, with the sizes and quality change, the saving per
view and the pages); the heavy pages whose saving is under 2%; the images that would get bigger for sharpness; a row per
route type from the survey; the pages that were broken or not measured, and the images still loading at settle; and a "how
to read" list built from the run.

`--qualities <list>` snaps each quality target up to an allowed value, and a snapped target's quality saving counts as 0.
`check` does not change the scan's numbers: the survey and deep pages are the same scans `scan` writes.

## Diff checks (0.4.0)

`check` and `audit` take a change and scan only the pages it can affect:

- `--since <ref>`: the change since `ref` (`merge-base(ref, HEAD)` to `HEAD`, and the working tree's edits unless `CI=true`).
- `--changed-files <file|->`: the change as a unified diff or a path list, from a file or standard input. It is the CI form,
  for a checkout without history. `--since` and `--changed-files` cannot be used together.
- `--base-scan <dir>`: an earlier `check` or `audit` folder. A base made by another imgtune version, or whose pages were scanned
  with other settings, is refused with the reason.
- `--base-url <url>`: scan the same pages on this origin, for the base.
- `--max-pages <N>`: the most pages picked (1 to 500, default 30). The pages over it are listed as capped.
- `--fail-on-added <KB>`: exit 3 when the added and grew bytes per view, summed over the pages, are over this value.
- `--fail-over <pct>`: exit 3 when a deep page's `exact + est.` share is above this percentage, as in `scan`. The survey is not
  gated. It combines with `--fail-on-added`, and either gate exits 3 on a run that otherwise succeeded.
- `--diff-ignore <glob,...>`: more paths to ignore, on top of the defaults (tests, stories, docs outside routes, `.github/`,
  `*.d.ts`, nested lockfiles).
- `--keep-drift`: count the drift-prone resource changes (third-party, dev-server, font and group findings) as added, grew or
  fixed. By default they are untouched unless the PR touches their file. The pr-diff guide explains the reasons.
- `--index <file|auto>`: the dev-server index the pick reads (default `auto`). `auto` takes the index of the base commit (the
  merge-base of the ref and HEAD), or of its nearest ancestor that has one, at most 50 commits back, and adds the files changed
  between that ancestor and the base to the change. A file names one index. `--changed-files` has no base commit, so `auto` logs
  "no index" there: pass `--index <file>`. The log says which index was used, and it names each page with no owners and no
  chunk maps, once.
- A bare `--index` on a full run (no `--since` or `--changed-files`) writes `.imgtune/index/<commit>.json` from the deep pages.
  Its value is taken only when it is `auto` or a `.json` file, so a URL after a bare `--index` is still the target.

Without a base, the report has the touched and untouched findings only. A site-wide change (the root lockfile, `package.json`,
a framework config, a root layout, middleware, global CSS, or a file in 90% of the indexed pages) diffs a sample of the list
when there is a base. The sample is the URLs the sampled check would scan, capped at `--max-pages`. Without a base, the run
uses the sampled check over the whole list and does no per-page diff.

The file list is `git ls-files` of the repo; the diff check needs a git repository.

## index

`imgtune index <origin | sitemap-url | page-url> | --urls-from <file|sitemap-url> [--out-index <file>] [--max-pages N] [--out dir] [--route-map file] [--storage-state file] [--ignore-robots] [--no-cache]`

Scans the pages on a dev server with all six viewports, no quality search and no encodes, and writes the index of the
repository at its HEAD commit: `.imgtune/index/<commit>.json` (or `--out-index`). Each page has its owner files (the project
files of the components that render its elements), its chunk files (the project sources of the scripts and styles it loaded),
and its asset files (the repository files whose bytes it loaded, by sha256). The file also has `files`, the inverted map of a
file to the pages that load it. The repository must be a git repository. `--max-pages` (default 50) spreads the pages over the
route types, one per type first. Run it against `next dev`, `astro dev`, `vite` and the like: a production build has no owner
source, so its index has the chunk and asset files only. The index is read by `check --since … --index auto` and `audit`.

## pages

`imgtune pages <origin | sitemap-url | page-url> | --urls-from <file|sitemap-url> (--since <ref> | --changed-files <file|->) [--base-scan dir] [--max-pages N] [--diff-ignore glob,...] [--format text|json]`

Prints the pick of a diff check: the pages with their reasons, the site-wide files, the unmapped files and the capped pages.
Nothing is scanned, and the exit code is 0. A URL list line may carry a reason after `#` (`https://shop.example/pricing  # new
hero`): the reason is `agent: new hero`, and a URL with no comment gets `agent`.

## audit

```sh
npx imgtune audit --app <dir> --prod <origin> [--dev <origin>] [--urls-from <file|sitemap-url>] [--max-locales N] [options]
```

The deep mode for your own Next.js app. It needs the app's source and the production build served (see below). It runs, in order:

1. **source**: the route files under `app/`, `src/app/`, `pages/` and `src/pages/`. `[param]` is `*`, `[...x]` and `[[...x]]` are
   `**`; route groups `(name)` are dropped; parallel slots `@slot`, intercepting routes `(.)name` and private folders `_name`
   are not routes; `route.ts` handlers, `api/`, `_app`, `_document`, `_error`, `404` and `500` are not pages. The allowed
   qualities are read from `next.config.{js,mjs,ts}` (`images.qualities`, a static read: the config is not run). When there
   is no list, Next 16's default `[75]` is assumed and the report says so. `--qualities` overrides.
2. **preflight**: the home page of `--prod` is loaded. If its stylesheets do not load, the audit stops (exit 4) and prints the
   likely cause: the CSS comes from a CDN host this machine cannot reach. Build and start the app with the CDN variable
   empty for both `next build` and `next start`.
3. **urls**: the site is crawled from its home page and from the app's seeds, two links deep, at most 500 pages (a plain
   fetch, no browser). The seeds are the app's static routes, and each route under a dynamic first segment (`/[store]/about-us`)
   once for each of that segment's values. The values come from the home page: the segment its `/` redirects to comes first,
   then the other first segments of its links and its `hreflang` alternates, most frequent first. `--max-locales N` caps them
   (3 by default). The crawl takes the groups of first segments in turn, so one locale cannot use up the page budget. A
   link or a redirect is followed only on the exact origin of `--prod` (a redirect to a sibling subdomain is refused). The
   sitemap of `--prod` adds its URLs (at most 5000). When `--prod` is local and the sitemap or an alternate names another host,
   those URLs are read on `--prod` instead (path and query kept), and the audit says how many; the other host is never fetched.
   `--urls-from` replaces all of this: the list is the URL set, with no seeds added. Each URL takes the route file of its most
   specific matching route (the route file is shown per type in the report).
4. **survey** and **deep**: as `check`, with the same options (the heaviest page of each route type, `--deep`, `--sample-per-pattern`).
5. **locate** (with `--dev`): each deep page is located at the same path on the dev server, with `--app` as the source root.
   The fixes are then grouped by file:line (the call site).
6. **report**: `report.md`, the same sections as `check`, with the file:line of every located fix and the route file of every
   route type. The directory is `.imgtune/audit/<timestamp>` unless `--out` is given.

Build and serve the app first. For Next.js: `NEXT_PUBLIC_CDN_URL= npx next build && NEXT_PUBLIC_CDN_URL= npx next start`. If the
prod server serves the same `.next` folder that `next dev` writes, run the dev server from a copy of the app without `.next`
and pass that copy as `--app`.

## Route types

A route type is the template a page is an instance of. The grouping reads the whole URL set (`src/routes.ts`). In an audit,
the first segment of a URL that the app takes as a dynamic segment (`[store]`) is a dimension, whatever its shape, and so is
a `desktop` or `mobile` variant after it; `--route-map` patterns then match the path after those segments. The report's route
type table names the route file(s) each type renders from.

- The locale (`en`, `ae-en`, `sa_AR`) is the first segment when the set has at least two such first segments. It is a
  dimension, not part of the type, so one template is one type across locales. A locale followed by `desktop` or `mobile`
  strips that variant too (another dimension).
- Each segment of the path is a variable (collapsed to `*`) when it is an id (digits, a UUID, a long hash), a product or
  item slug (digits with a hyphen, or three hyphens), a `.html` leaf whose parent has at least four `.html` leaves (`*.html`,
  a listing family), or a single-page child of a parent that has at least four children, most of them single pages.
  Otherwise it is a route word and stays.
- A version segment right after the first segment (`15`, `v15`, `v2.3`, `15.x`) is a dimension, like the locale. It is stripped
  only when the same first segment also has unversioned pages with something under them, so `/docs/15/app/x` and
  `/docs/app/x` are one type. A version with nothing under it (`/docs/15`) is not stripped, and `latest` is not a version:
  a site that versions its docs as `latest` keeps those pages as their own types.
- Query strings keep their parameter names and lose their values (`/search?q=*`); tracking parameters (`utm_*`, `fbclid`,
  `gclid`, `msclkid`) are dropped.
- `--route-map <file>` names the URLs that match a pattern. A file has lines of `pattern => type` (`#` comments) or a JSON
  object of pattern to type. A pattern is a path: `*` is one segment, `*.html` one segment ending in `.html`, `**` the rest
  (last only), and `?name=*` requires the query parameter. The first matching rule wins, and the matched URLs take its type.

A store with products, listings and locales groups by its templates: products are one type (`/*`), listing families are
`/*.html`, `/sunglasses/*.html` and so on. A CMS page or a root page with no siblings of its shape stays its own type, so a
site with many such pages has many types: a route map merges them. The survey prints the number of types it found.

## run

```sh
npx imgtune run <url> [<url> ...] [options]
npx imgtune run --urls-from <file|sitemap-url> [--sample-per-pattern <N>] [options]
```

One command for the agent flow. It runs, in order:

1. **survey**: every URL (`scan --survey`: two viewports, exact savings only, no estimate). Resources (JavaScript, CSS, fonts, favicons, compression) are captured on a sample. The sample is up to `--resource-sample <N>` pages per route type (default 3), spread across the type: first, middle and last. The other survey pages are surveyed without resources. Their record says so (`options.resources: false`). `--resource-sample 0` captures no resources in the survey. The deep pages always have them. The summary's survey line gives the count, for example `resources on 45 of 299 pages (3 per route type)`.
2. **recheck**: the outlier pages are measured again, with the same survey options and no cache. A page is an outlier if either of these is true:
   - its image bytes per view are more than twice the median of its route type (the type needs at least three measured pages), or
   - one image is at least half of the page's image bytes and at least 500 KB.

   At most 20 pages are re-checked, largest first. If the two loads' image bytes differ by more than 20% of the larger value, the page is marked `variesBetweenLoads`, in its survey JSON and in `run.json`. The mark gives both loads' bytes and up to five images that load in one load only. The page keeps the first load's numbers. The summary leaves marked pages out of the site mean and the route-type ranking, and names them. If no page is an outlier, this step is skipped. `--no-recheck` turns it off.
3. **heaviest pages**: one per route type, ranked by image KB per view (exact KB only as the tie-break), route types
   ordered by their total KB per view. `--deep <N>` (default 20) types are chosen; the summary names the types left out.
   Broken pages are not ranked.
4. **deep**: a full scan of those pages (six viewports, exact and est.). `--gpu`, `--gpu-device`, `--gpu-encode`,
   `--page-concurrency`, `--idle-timeout`, `--no-cache`, `--no-resources`, `--resource-time`, `--checks`, `--svg-budget`, `--root`, `--storage-state`, `--ignore-robots`, `--block-third-party`
   and `--allow-host` pass through.
5. **locate** (with `--dev <origin>`): each deep page at the same path on the dev server (`scan --locate-only`).
6. **hints**: the fix hints of the deep pages (or of their located copies), grouped by call site, as `hints.json`.


Options: `--out <dir>` (default `.imgtune/run/<timestamp>`), `--qualities <list>` (passed to hints), `--deep <N>`,
`--dev <origin>`, `--route-map <file>`, `--resource-sample <N>` (0 to 1000, default 3; `--no-resources` turns every resource
capture off), `--no-recheck`. Run `imgtune run --help` for all of them.

Route-level JavaScript findings from the survey rest on the sampled pages only. Each finding says so in its title: `(based on 3 of 40 pages of this type)` for a route type, or `(based on 3 sampled of 299 pages)` for the whole site.

`check` and `run` share the survey, the route types and the deep selection. `run` is kept because it does what `check` does
not: it locates the deep pages on a dev server (`--dev`), groups the fix hints by call site, and writes `hints.json`.

The run directory has a stable layout: `urls.txt`, `survey/`, `deep/`, `located/` (with `--dev`), `hints.json` and
`run.json`. The manifest names every file, the phase timings, every broken page with its reason and fix, and every command
the run executed (relative to the working directory), so one step can be re-run by hand.

The printed summary is the same text `imgtune summary <run dir>` prints. It is at most 40 lines: the survey totals, the worst
route types, the deep pages (KB per view, exact, exact + est., sharpness), the top 10 call sites by KB per view saved with
their `file:line` (or `not located` and why), the warnings and the next commands.

Fail fast: when more than half of the survey pages are broken, or none was measured, `run` stops before the deep phase,
prints the reason and the likely fix, and exits 4 (1 when no page was measured). Exit 0 otherwise.

## summary

```sh
npx imgtune summary <run dir>
npx imgtune summary <scan.json> [<scan.json> ...] [--qualities <list>]
```

Prints the same one-screen summary from a run directory (its `run.json`, `survey/`, `deep/`, `located/`, `hints.json`), or
from scan files (a folder of scan files works too). It reads no other JSON.

## scan

```sh
npx imgtune scan <url> [<url> ...] [options]
npx imgtune scan --urls-from <file|sitemap-url> [options]
npx imgtune scan <dev-url> --locate-only --from <scan.json> [--viewports <name>] [--locate-out <file>]
npx imgtune scan --recheck <scan.json> [--ids a,b,c]
npx imgtune scan --recheck <located.json> --sizes-only [--ids a,b,c] [--url <dev-url>]
```

Measure live pages by URL. Writes one JSON file per page to `--out`.

| flag | meaning |
| --- | --- |
| `--out <dir>` | directory for the JSON files (default: `.imgtune/scan`) |
| `--aggressive` | also report a delta 4 column (never used for the claim) |
| `--viewports <names>` | comma-separated viewport names to measure (default: all six) |
| `--survey` | a fast site-wide pass: viewports `iphone-15` and `desktop`, no quality estimate, `--page-concurrency 4`, `--idle-timeout 3000`. Exact savings only, labelled in the output. An explicit flag overrides its part |
| `--page-concurrency <N>` | scan up to N pages at once on the shared browser, 1 to 6 (default 1). Results keep the input order |
| `--idle-timeout <ms>` | cap on the wait for network idle after scroll, 0 to 600000 (default 10000). `0` skips the wait |
| `--shared-loads` | one page load per viewport class (mobile, desktop) instead of one per viewport, each in its own browser context (the default). The other viewports of a class change the viewport and DPR of the open page (re-scrolled and settled, no reload). Saves CPU but costs wall time (survey: 98.7 s shared against 69.1 s fresh). The numbers are the same in the equivalence check; the mode is recorded in each page's options, so `--resume` and `compare` never mix the two silently |
| `--root <dir>` | the folder project source files are read from, for `--locate-only` and source checks. Default: the nearest folder above the cwd that holds the file, else the nearest with a `package.json` or `.git`. Unread sources are named in the output with the folder they were looked up in. With `scan --root`, and with `run` given `--dev` or `--root`, the JS modules of chunks with no source map are named from the folder's `.next` build (only when `.next/BUILD_ID` exists; a chunk whose file is not in `.next/static/chunks` is not named) |
| `--no-quality` | skip the SSIMULACRA2 quality measurement |
| `--markdown <file>` | write a PR-comment Markdown summary: per page, its top groups and the method |
| `--fail-over <pct>` | exit 3 when a page's estimated saving (its `exact + est.` share) is above this percentage (default: never fail) |
| `--fail-on-broken` | exit 4 when a page is broken: a document error, a failed stylesheet, or no images where the survey had some. Each broken page prints its reason and fix. Broken pages are left out of every total |
| `--summary-json <file>` | write one JSON file with every page's status and numbers |
| `--ignore-robots` | scan a page even when robots.txt disallows it (a warning is printed; the verdict is recorded in the JSON) |
| `--resume` | reuse the complete pages already in `--out` that were scanned with the same options. A page measured by an interrupted run (staged in `--out/.staged`) is not measured again: only its analysis runs |
| `--max-pages <N>` | stop after N pages (scanned or resumed); run again with `--resume` to continue |
| `--no-cache` | do not read or write `.imgtune/cache`. The cache keeps the local encode sizes and scores, so a rescan or a second run reuses them; the numbers are the same either way |
| `--resource-time <s>` | the heavy resource work of a run (3D, fonts, SVG, audio, Lottie re-encodes), in seconds, 0 to 3600 (default 60). A file over the budget keeps its cheap finding, marked estimate or not measured (see [Resources](/guide/resources)) |
| `--checks <list>` | turn on the opt-in checks: `audio` (the audio re-encode and the lazy-load fix), `vector` (trace flat images to SVG, see `--svg-budget`), or `all`. A comma list, case-insensitive (`audio,vector`). Off by default. An unknown or empty name is an error that lists the valid names. Accepted by `scan`, `check`, `audit` and `run`; the recorded options of a page include the checks, so `--resume` does not reuse a page scanned with other checks. Without `audio`, each audio file a page loads gets one informational line with its size |
| `--no-resources` | skip the resource phase: no capture of the non-image responses and none of the resource findings (compression, favicons, fonts, SVG, Lottie, 3D, audio; see [Resources](/guide/resources)). The page is recorded with `resources: false`, so `--resume` does not reuse it for a scan that has them |
| `--max-images <N>` | stop after the page that brings the images counted to N (checked between pages) |
| `--max-qualities <N>` | the most values for `images.qualities` in `next.config`, 1 to 4 (default 2): the site-level line of the output, the Markdown report and the PR comment |
| `--urls-from <file\|sitemap-url>` | scan the URLs of a text file (one per line, `#` comments), a local `sitemap.xml`, or a remote sitemap (same domain only) |
| `--sample-per-pattern <N>` | with `--urls-from`: at most N URLs per route type (see "Route types"), spread over the type |
| `--storage-state <file>` | a Playwright storage state (logged-in session) for every context. It holds session cookies: never commit it |
| `--block-third-party` | abort the requests to other sites (scripts, fetch and xhr, iframes, media, websockets, beacons, manifests). Off by default: every request loads. Images, stylesheets and fonts are never blocked. Blocking makes pages reach `load` and network idle sooner, but it can drop images a page loads through its own API on another host, so use it on public sites only when page loads are slow. `--allow-third-party` (the old flag) is accepted as a no-op with a deprecation note |
| `--allow-host <h1,h2>` | with `--block-third-party`: keep the requests to these exact host names (for example an image carousel's script). Refused without `--block-third-party` |
| `--recheck <scan.json>` | rescan only the images of an earlier scan that have a fix hint, at the viewports where they rendered, and print before and after. Repeat it for several pages: at most three browser contexts run at once over all of them |
| `--ids <a,b,c>` | with `--recheck`: only these image ids (from the scan JSON's `images[].id`; with several pages, each id is looked up in every page) |
| `--viewports <names>` | with `--recheck`: measure these viewports instead of the ones where the images rendered |
| `--locate-only` | read the React owner source of the flagged images (a saving or sharpness growth) from the dev page `<url>`, at one viewport. No image bytes are read, nothing is decoded or scored. Needs `--from` |
| `--from <scan.json>` | with `--locate-only`: the measured scan of the same page |
| `--locate-out <file>` | with `--locate-only`: where the joined copy is written (default: the measured file's name with `.located.json`) |
| `--sizes-only` | with `--recheck`: judge the browser's sizes choice on the dev page (the `sizes`, rendered width, DPR, the file chosen and its bytes) against the hint and the measured file. Nothing decoded, nothing scored |
| `--url <dev-url>` | with `--recheck --sizes-only`: the page to check (default: the dev page the file was located on) |
| `--gpu` | score SSIMULACRA2 on an NVIDIA GPU (opt-in). Needs the `imgtune-ssimu2-gpu` program; without it, a warning and the CPU. See [GPU scoring](#gpu-scoring-gpu) |
| `--gpu-device <n[,n]>` | the GPU to score on, by CUDA index (implies `--gpu`; default 0; see [GPU scoring](#gpu-scoring-gpu)). A comma list (`0,1`): the first GPU scores, and with `--gpu-encode` each listed GPU gets its own encode workers |
| `--gpu-encode` | **experimental**: encode the videos and animated images on the GPU (NVENC, CUDA VMAF) instead of the CPU. Off by default. Bytes are scaled to a CPU encode (÷1.4) and labelled as such. See [Animated media and video](#animated-media-and-video) |
| `--svg-budget <N>` | with `--checks vector`: trace at most N flat still images (logos, icons, flat illustrations) to SVG and check them, heaviest first, 0 to 1000 (default 50; 0 traces none). Skipped in `--survey` and with `--no-quality`. Without `--checks vector` it has no effect, and a one-line note says so. |
| `--media-budget <N>` | sample-encode at most N animated images and videos per run, heaviest first, 0 to 1000 (default 20); the rest keep their cheap hints, marked `over --media-budget` |
| `--media-time <s>` | time limit of the media encodes in seconds, 1 to 3600 (default 600) |
| `--video-bar <n>` | minimum VMAF of a video or animated encode, 0 to 100 (default 93), against the served file at its display size |
| `--video-still-bar <n>` | minimum SSIMULACRA2 of the still-frame guard, 0 to 100 (default 65), lowered to at most 10 points below the codec's best on that content, never below 20 |
| `--max-video-widths <n>` | the most widths each video is served at, 1 to 3 (default 2) |
| `-h, --help` | show this help |

`--locate-only` joins the flagged images of a measured scan to the dev page's elements. The URL pattern of an image is its whole
srcset (widths and qualities taken out, the page's origin taken out), so a built server and a dev server give the same key.
Within a viewport, elements with the same key and alt pair in document order, but only when the counts on both sides are
equal. A count that differs joins nothing, and the summary gives the reason. A key that is unique on both sides pairs with
any alt (`url-unique`). The output is the measured file with each joined record's `locator` (file, line, component,
verified) and `locate` set; the byte numbers are the built page's. A scan from before this version has no element order
(`domIndex`) and cannot be located: scan again.

`--recheck --sizes-only` reads the dev page at each viewport where the images rendered, in seconds. Per image it prints the
`sizes` attribute, the rendered CSS width, the DPR, the candidate the browser chose (its width and the bytes of its
response), whether it is undersized, the hint's target candidate and a verdict. It fails a choice that is undersized, that
is bigger than the hint's sizes need, or whose bytes rose without a sharpness fix on an image that was not undersized.
Plain images (no srcset) get `n/a`. It exits 1 on a failure and writes nothing.

`--recheck` (the full one) rescans the page at the URL the scan file recorded, so that server must be running. For each image it prints, per viewport, the rendered width, the served bytes and whether the image is undersized, before and
after, and the hint's `sizes` and bytes saved, with the predicted saving beside the measured one (the served bytes change).
It writes nothing. It exits 1 when an image became undersized or bytes rose without a sharpness fix.

An image is found again by its id, which is keyed on the page, the source file, and the image's order in the file, so an
edit that moves a line keeps it. The sizes check finds an image again by its join key and alt (see above). When the id is not found, the image is paired with the rescanned image that has the same
source file and the same URL pattern (the loader URL without its width and quality), and the output says so. `gone` means
neither matched: the output lists what was looked for. Before you conclude an image is gone, rescan the page as it was
before your edits and recheck the same ids: if they are found there, your edit removed or changed the image.

Exit status: 0 on success, 3 when a `--fail-over` budget was exceeded, 4 when a page is broken and `--fail-on-broken` is set,
2 when Chromium is missing, and 1 for other scan failures, a failed `--recheck` or `--sizes-only`, and a `--locate-only` that
located nothing. `run` uses the same codes: 4 when it stops on broken pages, 1 when no page was measured.

**The LCP line.** Each page prints, above its numbers, the image that is the largest contentful paint at each viewport:
`LCP image (iphone-15, desktop): components/Hero.tsx:42, 412 KB served, 288 KB fixable (exact 120 KB, est. 168 KB)`, or
`LCP is not an image (…)` when the largest paint is text or another element. The LCP is read before the page is scrolled, so
a lazy image that loads on scroll cannot take it. It is read on a fresh load of each viewport (the default); a viewport
that `--shared-loads` resizes has no LCP line.

## Animated media and video

`scan` also measures animated GIFs (in an `<img>` or a CSS background), animated WebP and APNG, and self-hosted `<video>`
elements with a plain file source. Adaptive streams (HLS, DASH, Mux, Cloudflare Stream) and third-party iframes (YouTube,
Vimeo) are not reported. Static GIFs get the normal image hints.

- **Bytes.** Per view counts what the first view fetches: an autoplay video its full file, `preload="auto"` the bytes the
  scan saw (browser-dependent), `preload="metadata"` or `"none"` 0. Per play is the full file, shown for every video.
- **Encodes** run on the heaviest animated assets first, up to `--media-budget` per run (default 20) and `--media-time`
  seconds (default 600). Each asset is encoded once per run and cached by URL and content hash. Each asset's search is capped at 180 seconds. A search that a time limit cuts short gives no quality result: the asset keeps its cheap hints. Estimates come from 2 s
  samples (one for a video of up to 6 s, three for a longer one); the full-file bytes are extrapolated and labelled.
- **Quality** is checked with VMAF (`--video-bar`, default 93) and a still-frame SSIMULACRA2 guard (`--video-still-bar`,
  default 65, lowered for a source whose own best encode scores low, never below 20).
- **Widths.** A video is served at most `--max-video-widths` widths (default 2). `audit` reports the bytes at one, two and
  three widths and leaves the choice to the agent.
- **ffmpeg** is taken from `PATH` and not bundled. Without it, the bytes and widths are still reported, with one note.
  `--survey` and `--no-quality` make no encodes.
- **Cache.** Cache version 4 (ImgTune 0.4.0). Entries from 0.3 and earlier are not reused.

See the README section "GIFs and video" for the reasoning behind these rules.

## hints

`imgtune hints --diff <check or audit run dir>` prints the added, grew and touched hints of a diff check, from its
`diff-hints.txt`.

```sh
npx imgtune hints <scan.json> [options]
```

Prints a compact batch of the per-image fix hints of one or more scanned pages, sorted by the bytes a fix saves. The
largest-contentful-paint (LCP) image comes first, whatever it saves, and its line starts with `LCP image (<viewports>):`.
Each hint names the image, its component and `file:line` when they resolved, the sizes and quality to use, and the two byte
numbers. A lazy image whose only fix is its sizes also gets `alternative: sizes="auto, <proposed>"` (Chrome, Edge and Firefox
150 or later; Safari falls back to the proposed value). The explicit value stays the fix. A CDN's auto quality (`q_auto`) is
reported as `quality handled by <loader> (q_auto)`, or as the explicit `q_<Q>` it would need, and a CDN that negotiates the
format (`f_auto`) gets no format change. The `images.qualities` line comes first when the site has next/image images.
A plain image with no `srcset` (a same-origin file, or a CDN host no adapter knows) gets `srcset: no srcset today; serve
variants at <widths>` with the `srcset="…"` and `sizes="…"` to add, and its saving is printed as `resize`, not `quality`.
Known loaders, and pages with Next.js detected, keep their own advice.

| flag | meaning |
| --- | --- |
| `--page <text>` | only pages whose URL contains the text |
| `--component <name>` | only images whose component or file contains the text |
| `--flat` | one entry per image instead of one per call site (`file:line`, across pages) |
| `--qualities <list>` | the framework's allowed qualities, e.g. `75,85,100`: each quality target is raised to the nearest allowed value (`q82 -> 85 (allowed: 75,85,100)`), and a quality saving the snap voids is `void after snap` |
| `--max-qualities <N>` | the most values `images.qualities` in `next.config` may list, 1 to 4 (default 2). The next/image targets of all the files given are clustered into at most N values, each target raised to the nearest one above it; the list is printed as one site-level line. `--qualities` turns this off |
| `--limit <N>` | call sites to print (default 10; images with `--flat`) |
| `--offset <N>` | skip the first N call sites (for the next batch) |
| `--min-kb <N>` | only hints that save at least N KB per view |
| `--top <N>` | the N call sites that save the most per view, one line each (no batch) |
| `--format <text\|json>` | `text` (default) or `json` |
| `-h, --help` | show this help |

By default the text groups the hints by call site: one entry per `file:line` (or component) across pages, with its image
count, its pages, each page's current and proposed sizes and rendered widths, the combined sizes, the quality and the ids.
The sizes of a call site are fitted to its measured widths: one formula (`one formula over N image(s)`), or, when the pages
need different widths, `shared component: pass sizes per caller` with each page's own formula. Proposals that would add
bytes are left out (the scan's `no saving` note; the count is printed). Each
entry's saving is split into sizes, resize and quality when the scan gave the split. With `--format json` the default output is an
object with `page`, `groups`, `images`, `offset`, `limit` and `callSites` (each with `key`, `file`, `line`, `component`,
`count`, `pages`, `saved`, `sizes`, `ids` and its `hints`; `lcp: true` when the call site holds the LCP image, absent otherwise). With `--flat`, it is `page`, `total`, `offset`, `limit` and
`hints`. Each hint has the fields `id`, `page`, `component`, `file`, `line`, `kind`, `verified`, `testid`, `alt`, `classes`,
`find`, `selector`, `sizes`, `srcset`, `rendered`, `width`, `quality`, `format`, `bytes`, `rung` and `notes`. The `bytes` field
has `saved` and `addedForSharpness` (both per page view), and `sizes`, `resize` and `quality` when the scan gave the split. See
[Output JSON fields](./output-json).

## compare

```
npx imgtune compare <before.json> <after.json> [--format text|json] [--limit N]
```

Pairs the images of two scans of one page by their srcset URL pattern and alt; where one key has several elements, by their
rendered widths, then in document order. Prints the paired images' bytes per view before and after, the saved bytes and
the bytes added for sharpness (two numbers, never netted), a warning for growth on images that were not undersized, the
drift that is excluded and not claimed (an image whose rendered width changed, the same file served with different bytes,
a view one scan did not load), the page total (labelled as including data drift), and the images in one scan only (listed,
not counted). Two scans of one build compare to 0 KB saved. `--format json` gives every change and the `excluded` totals.

## report

```
npx imgtune report [--ledger <file>] [--compare <compare.json>] [--out <file>]
```

Builds a Markdown report from `.imgtune/ledger.jsonl` (default) and the `compare --format json` file: totals by status,
the bytes, rungs, and tables of reverted (with reasons), failed, skipped, unmatched and extra usages. Ledger values are
data: they appear in code spans in pipe-free table cells. `--out` writes the file instead of printing it.

## image

```sh
npx imgtune image <file|url|glob> [<file|url|glob> ...] [options]
```

Measures image files without a page: the bytes now, the lowest quality per format (`avif`, `webp`, `jpeg`) that keeps the
file's SSIMULACRA2 bar, and, with `--width`, the bytes at the width the image is needed at (width x dpr). The bar is measured
against the file itself: 90 (visually lossless) unless `--min-score` sets another. Files are read, never written, unless
`--write` names a folder for optimised copies (existing names are never overwritten). Globs: `**` walks folders (`node_modules`
and dot folders are skipped). See [Repo images and file mode](/guide/repo-images).

| flag | meaning |
| --- | --- |
| `--width <css px>` | the CSS width the image is shown at (the width is then the user's, not the file's) |
| `--dpr <list>` | device pixel ratios for `--width` (default `1,2`) |
| `--formats <list>` | `avif`, `webp`, `jpeg` (default all three) |
| `--min-score <n>` | the SSIMULACRA2 bar, above 0 and at most 100 (default 90) |
| `--write <dir>` | write optimised copies (best format, at the largest needed width) into this folder |
| `--format <text\|json>` | `text` (default) or `json` |
| `--gpu` | score SSIMULACRA2 on an NVIDIA GPU (opt-in; see [GPU scoring](#gpu-scoring-gpu)) |
| `--gpu-device <n>` | the GPU to score on, by CUDA index (implies `--gpu`; default 0; see [GPU scoring](#gpu-scoring-gpu)). A comma list is accepted: its first GPU is used |
| `--gpu-encode` | **experimental**: encode the media on the GPU (the `--gpu-device` GPU, else 0), as in `scan` |
| `--reference <file>` | check one media candidate against this original (a local file): one verdict line, `VMAF <v> (bar <b>) still p10 <s> (bar <sb>): pass\|fail` |
| `--video-bar <n>` | the minimum VMAF of a media encode or check, 0 to 100 (default 93) |
| `--video-still-bar <n>` | the still-frame guard's bar, 0 to 100 (default 65), lowered for a source whose own best encode scores low |
| `--no-cache` | do not read or write `.imgtune/cache` (see `scan --no-cache`) |
| `-h, --help` | show this help |

Media: an animated GIF, animated WebP or APNG gets the candidates of animated AVIF, animated WebP and AV1 MP4 at `--width`
(the file's own width by default). A video (MP4, MOV, WebM) is described; with `--reference` it is checked against the original.
The encodes need ffmpeg on `PATH`; without it the sizes are still measured. Media is local files only.

Exit status: 0 when every file was measured (with `--reference`: when the verdict passes), 1 when one failed or the verdict fails.

## GPU scoring (`--gpu`)

Opt-in, for `scan`, `scan --recheck` and `image`. Only SSIMULACRA2 scoring moves to the GPU. Encoding stays on the CPU unless
`--gpu-encode` asks for the GPU (media only).

- **The program.** `imgtune-ssimu2-gpu` is built from `native/ssimulacra2-gpu/imgtune-ssimu2-gpu.cpp` against libvship
  from [Vship](https://codeberg.org/Line-fr/Vship), which is not bundled. Put the binary on `PATH`, or set
  `IMGTUNE_GPU_SCORER` to its path. Check a device by hand with
  `CUDA_DEVICE_ORDER=PCI_BUS_ID CUDA_VISIBLE_DEVICES=1 imgtune-ssimu2-gpu --check --device 0`.
- **The device.** `--gpu-device <n>` is a CUDA index. CUDA numbers the GPUs fastest first unless the environment sets
  `CUDA_DEVICE_ORDER=PCI_BUS_ID`, so to match `nvidia-smi` set that too. A user's `CUDA_VISIBLE_DEVICES` is kept, and the
  index is within the devices it lists. Without `--gpu-device`, device 0 is used. A comma list (`--gpu-device 0,1`) makes
  the first GPU the scorer and gives each listed GPU its own encode workers when `--gpu-encode` is set. The scorer prints the device it opened
  (name and index) before the first score: check the name. The scan JSON records `deviceOrder` and `visibleDevices`.
- **Fallback.** A missing program, or one that fails its self-test, prints `--gpu: ...` and the run scores on the CPU. A
  failure during the run prints the same warning, and the scores from then on are the CPU's. Nothing hard-fails.
- **What it says.** The output starts with `scored on GPU; may differ slightly from CPU (device <n>: <name>)`. Each page
  of the scan JSON records its `scorer`, and the summary JSON records the run's. `scan --recheck` warns when its scorer
  differs from the scan's.
- **How much it helps.** Scoring is the only stage it speeds up. On a Next.js docs site (RTX 4060, 6 viewports) scoring fell from
  19 s to 1 s, and a timed scan from 110 s to 89 s on a loaded machine (1.14x to 1.24x over three pairs). Encoding, page
  loads and settling are unchanged, so a page with little scoring gains little.
- **How much it changes.** On the re-encode pairs of that site the GPU score is within 1.2 points of the CPU score (mean
  +0.4). The quality targets and the per-image records of that scan were identical. A score near the bar can
  still flip a target: `image` chose a different JPEG quality for one test image. Compare before and after scans only
  when both used the same scorer.

## Global

| flag | meaning |
| --- | --- |
| `--version` | print the version |
| `-h, --help` | show the usage |
