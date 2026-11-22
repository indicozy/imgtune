# ImgTune

[![npm version](https://img.shields.io/npm/v/imgtune.svg)](https://www.npmjs.com/package/imgtune)

**imgtune measures page weight on any live site: images first, and everything else the page downloads.**

Website: https://indicozy.github.io/imgtune/ · [Try the demo](https://indicozy.github.io/imgtune/demo) · [Docs](https://indicozy.github.io/imgtune/guide/getting-started)

Lighthouse tells you your page is heavy. imgtune tells you which bytes to cut and how: the `sizes`, quality and format for each image, the codec and width for each video, images and videos that load but are never shown, fonts to subset or drop, files served without compression, and 3D models, audio, Lottie and SVG that could be smaller. Each fix comes with the expected bytes and, for images and video with your dev server running, the line of code to change. Your coding agent applies it, and a rescan checks it.

**Works with your image CDN.** Cloudinary, imgix and `next/image` resize to whatever width `sizes` asks for, so a wrong
`sizes` is waste that no CDN removes. ImgTune works on top of a CDN, not instead of one. Already on Cloudinary auto
quality (`q_auto`)? ImgTune focuses on `sizes`, which no CDN can fix for you. A format the CDN picks per request
(Cloudinary `f_auto`, imgix `auto=format`) is not proposed as a change.

**Built for heavy sites:** e-commerce catalogs, media, marketplaces, and marketing pages with video and 3D.

**What it checks**, one guide each:

- [Images](https://indicozy.github.io/imgtune/guide/how-it-measures)
- [Video and animated images](https://indicozy.github.io/imgtune/guide/video-and-gifs)
- [Loaded but not shown](https://indicozy.github.io/imgtune/guide/hidden-images)
- [Fonts](https://indicozy.github.io/imgtune/guide/fonts)
- [Compression](https://indicozy.github.io/imgtune/guide/compression)
- [Vector art (raster to SVG)](https://indicozy.github.io/imgtune/guide/vector-art)
- [SVG](https://indicozy.github.io/imgtune/guide/svg)
- [Lottie](https://indicozy.github.io/imgtune/guide/lottie)
- [3D models](https://indicozy.github.io/imgtune/guide/3d-models)
- [Audio](https://indicozy.github.io/imgtune/guide/audio)
- [Favicons](https://indicozy.github.io/imgtune/guide/favicons)
- [Loading](https://indicozy.github.io/imgtune/guide/loading) (the LCP image, preloads, video preloads, embed scripts)
- [JavaScript and CSS](https://indicozy.github.io/imgtune/guide/javascript-and-css) (unused code, duplicates, polyfills, vendors)
- [Pull request checks](https://indicozy.github.io/imgtune/guide/pr-diff) (the diff check: what a change added)

## Two ways to measure

- **`npx imgtune check https://your-site`** measures any live site, in a browser, with no source. It reads the site's
  sitemap, groups the URLs into route types (templates such as product or listing pages), deep-scans the heaviest page of
  each type at six viewports, and writes a Markdown report, `report.md`.
- **`npx imgtune audit --app . --prod http://localhost:3000 --dev http://localhost:3001`** is the deep mode for your own
  Next.js app. It reads the route files and `next.config`, measures the production build, and with `--dev` locates each
  fix at its `file:line` in the source.

Each page's report shows one line above its numbers for its LCP image (the largest contentful paint element, when it is an
image). Where `next.config` lists several `images.qualities`, ImgTune clusters them into at most
`--max-qualities` values (default 2), and each target is raised to the nearest value kept, so the SSIMULACRA2 bar still holds.

## Install

```sh
npm i -D imgtune
```

Then run it with `npx imgtune`. Without installing, `npx imgtune` fetches it for one run. ImgTune needs Chromium for
Playwright; see [Requirements](#requirements).

## Quick start

Measure a live site, with no access to its source:

```sh
npx imgtune scan https://your-site.example/
```

The scan writes one JSON file per page to `.imgtune/scan/`, for example `.imgtune/scan/your-site.example-index.json`, and
prints a count of the images with fix hints. Read the hints in batches of ten:

```sh
npx imgtune hints .imgtune/scan/your-site.example-index.json
```

Each hint names the image, its component and `file:line` when they resolve, the `sizes` and quality to use, and the bytes
the fix saves per view, with the bytes it adds for sharpness shown separately. Run `npx imgtune --help`, or
`npx imgtune scan --help` for every option.

For the whole site in one report, run `npx imgtune check https://your-site.example/` instead. It writes `report.md` to
`.imgtune/check/`, and `imgtune summary` prints its one-screen summary.

## Why one lever is not enough

It looks at three levers for each image: **resolution** (the pixels the browser actually needs), **quality** (the
encoder setting), and **format** (for example AVIF or WebP instead of JPEG). Measurements are per page view, per
viewport, and quality is scored with SSIMULACRA2.

- **Compressors** squeeze the file you hand them, but never learn how wide it is shown. A 6,000 px logo in a 150 px
  slot stays 6,000 px, only better compressed.
- **Image CDNs and `next/image`** resize on request, but only to the widths your `sizes` attribute asks for. A wrong or
  missing `sizes` makes every phone fetch a file several times too wide.
- **Lighthouse** flags oversized, poorly encoded and old-format images, at one viewport per run, with a fixed estimate.
  It tells you something is wrong, not which `sizes` or quality to set.
- **ImgTune** measures size, quality and format together, per image, on the live page at six viewports, accepts a
  saving only when SSIMULACRA2 says nobody can see it.

## Fix it with your agent

ImgTune measures; it does not edit your project. The agent skill does the editing: it scans, matches each hint to the
source, fixes it, verifies with a rescan, and reports from a ledger it keeps in the project.

- **Claude Code**: copy the skill folder into your project. From the project root:

  ```sh
  mkdir -p .claude/skills && cp -r node_modules/imgtune/skills/imgtune .claude/skills/
  ```

  Then ask Claude Code to optimise the images of the site. The skill is `.claude/skills/imgtune/SKILL.md`, with a
  `reference.md` beside it.
- **Cursor, Codex, Copilot, and other agents**: paste `node_modules/imgtune/skills/imgtune/AGENTS.snippet.md` into your
  `AGENTS.md` or `CLAUDE.md`. It is the short form of the same loop and rules, and points to `npx imgtune --help`.

The skill works in batches of about ten hints, starting with the LCP image, and writes `.imgtune/ledger.jsonl` (one line
per image usage). When its context fills, it writes `.imgtune/HANDOFF.md`, so a new session can resume. Use a built or
preview server for the before and after numbers, and the dev server for the edit loop: source locations only resolve in
dev builds, or in a built page that ships source maps.

## What `scan` measures

`scan` loads each page in headless Chromium at six viewports (four phones, a 1440 px desktop at 2x, and a 1280 px
desktop at 1x), scrolls it to the end, and records every image.

- **Exact** savings come from the site's own smaller `srcset` candidates. Each one is fetched and measured, so the
  number is the real byte difference.
- **Estimated** savings come from a local re-encode of the image: a different quality, a different format, or a resize of
  a plain `<img>`. They are estimates.
- The CLI prints `exact` and `exact + est.`. The `exact + est.` figure is the estimated saving: the exact part plus the
  estimate.
- Quality is judged with SSIMULACRA2 at a delta of 2 points. `--aggressive` adds a delta 4 column, which is reported
  beside the main numbers and never used for the headline.
- Undersized images (a file smaller than the slot it fills) are reported as sharpness growth, separately. Growth from
  undersized images is never subtracted from other images' savings, and an undersized image itself contributes no
  saving.
- For each image, the scan records its locator (the component and `file:line` in dev builds, `data-testid`, `alt`, and the
  loader URL pattern), the `sizes` the browser resolved at each viewport, the layout chain above it, and a fix hint with
  two numbers: bytes saved, and bytes added for sharpness. The two are never netted.
- Pages are scanned after their `robots.txt` is checked for the `*` user agent. A disallowed page is skipped and
  recorded as `robots`. Pages that return a challenge or bot wall are recorded as `blocked` and not retried. The
  scanner identifies itself with the default Chromium user agent, uses no stealth plugins, and fetches each image URL
  at most once per scan.
- Besides the page itself, scan fetches the page's own srcset candidates and, for quality estimates, the original of a
  sampled image (derived from the loader URL), each at most once per scan. It never requests new transformations from
  the CDN.
- Large sites: `--urls-from` reads a URL list or a sitemap, `--sample-per-pattern` samples each route type, and
  `--resume`, `--max-pages` and `--max-images` split a long run into parts. `--survey` is a fast pass over every URL
  (two viewports, exact savings only, labelled as such); full-scan the heaviest page of each route type after it.
- Production check: `imgtune check` (see [Two ways to measure](#two-ways-to-measure)) and `imgtune audit` do the same
  survey and deep scan for a whole site, with no source needed for `check`.

## Resources

`scan` also reads the page's other responses (not images) and runs seven checks on them: compression, favicons, fonts,
SVG, Lottie, 3D models and audio. They are reported on their own, not in the image totals. The loading and JavaScript and
CSS checks below are resource checks too. Guides:
[compression](https://indicozy.github.io/imgtune/guide/compression), [favicons](https://indicozy.github.io/imgtune/guide/favicons), [fonts](https://indicozy.github.io/imgtune/guide/fonts), [SVG](https://indicozy.github.io/imgtune/guide/svg), [Lottie](https://indicozy.github.io/imgtune/guide/lottie),
[3D models](https://indicozy.github.io/imgtune/guide/3d-models) and [audio](https://indicozy.github.io/imgtune/guide/audio). The [resources overview](https://indicozy.github.io/imgtune/guide/resources) covers the labels, the budget
and the flags: `--no-resources` turns all seven off, and `--resource-time` caps the heavy work. The audio re-encode and the
vector trace are opt-in (`--checks audio`, `--checks vector`); see the sections below.

## Loading

`scan` reads how the page loads, at each viewport, and reports the mistakes as `loading` findings, in a Loading group of the
text report:

- the LCP image is lazy (`loading="lazy"`), or has no priority (no `fetchpriority="high"`, no preload, found late);
- a `<video>` that fetches 500 KB or more before play, or has no poster;
- a `<link rel=preload>` that nothing uses, or that is used only at other viewports (a `media` condition);
- an X, Instagram, TikTok or Facebook embed script on a page with none of its embed markup (third-party).

The LCP findings save no bytes and sort first. See [the Loading guide](https://indicozy.github.io/imgtune/guide/loading).

## JavaScript and CSS

`scan` reads Chromium's JavaScript and CSS coverage at every viewport and after the scroll, and reports the bytes a page
downloads and never uses: unused code per file (30% or more unused), modules that did not run during load on any page of a route type,
duplicate packages, legacy polyfills, unminified files (at least 5 KB and 20% smaller, an estimate), and third-party vendors
(one line each, with bytes per view). The module names come from the build's source maps, and an `audit` or `check` run
with a project root gives the `file:line` of the import. Coverage counts code that runs on load or on a scan's scroll
only, so a module is called "did not run during load" only with that caveat in the hint. See
[the JavaScript and CSS guide](https://indicozy.github.io/imgtune/guide/javascript-and-css). The render-blocking CSS check is
not in 0.4.

## The evidence ladder

Every fix hint is labelled with the strength of its evidence, the rung it stands on:

1. **measured-page** (exact): the usage was measured on the live page, at each viewport. This is what `scan` produces.
2. **measured-harness**: the usage was measured in isolation, through a temporary route such as `/__imgtune/<component>`
   that renders each state, or through Storybook. The agent removes the route afterwards.
3. **ceiling-code**: derived from the resolved classes and the layout constraints (container width, grid columns,
   padding). It is an upper bound on the width needed, never a measured saving.
4. **not-measured**: no number, with the reason (hidden, behind a login, not rendered at scan time).

A ceiling is never derived from the existing `sizes` value. When a usage is measured, its `sizes` comes from the layout
the browser resolved, not from a guess.

## Lottie and SVG

`scan` also reads the Lottie animations and the SVG files a page loads. A Lottie report gives the size, layers, frame rate and
duration, and its savings: embedded rasters re-encoded to WebP at the display size, a `.lottie` repack (an estimate), and
numbers rounded to three decimals. An SVG is optimised with SVGO and reported when the brotli size drops by 20% or more and
the render still scores 70 or more on SSIMULACRA2 at half size. Guides: [Lottie](https://indicozy.github.io/imgtune/guide/lottie) and [SVG](https://indicozy.github.io/imgtune/guide/svg).

## 3D models and audio

`scan` also reads the 3D models and audio files a page loads. A glTF or GLB gets a measured meshopt saving (the file is
repacked with gltf-transform), base64 buffers get the GLB repack, and PNG or JPEG textures get a WebP estimate. An audio
file that is lossless, above 128 kbps stereo, or stereo with identical channels gets an Opus re-encode, measured on a 10 s
sample with ffmpeg. This check is opt-in: pass `--checks audio` (or `--checks all`). Without it, each audio file the page
loads gets one informational line with its size and no saving. Guides: [3D models](https://indicozy.github.io/imgtune/guide/3d-models) and [audio](https://indicozy.github.io/imgtune/guide/audio).

## Vector art

A flat logo, icon or illustration served as PNG, WebP or JPEG can often be an SVG: smaller, and sharp at every density.
The trace is opt-in: with `--checks vector`, `scan` traces the heaviest flat images (`--svg-budget`, default 50) with an
optional dependency, `@neplex/vectorizer`, renders each SVG back, and keeps it only when it scores at least 70 at half size
and is at least 30% smaller. A passing trace is written to `svg/` in the scan folder. Without the check, a flat image keeps
its "looks like vector art" line and no trace or byte claim. Without the dependency, a traced run gets one note and no byte
claim. See [the guide](https://indicozy.github.io/imgtune/guide/vector-art).

## Loaded but not shown

`scan` also finds the images the browser downloads without showing: a desktop image hidden on phones (or the reverse), an
offscreen slide of a carousel, a tab panel, an element with `opacity: 0` or `visibility: hidden`, and a zero-size box. Their
bytes per view are reported on their own line ("loaded but not shown") and kept out of the savings. Each one gets the fix
for its case: a `<picture>` with a media condition for a responsive twin, `loading="lazy"` or render-on-activation for a
carousel, tab or hover copy, and an on-demand load or removal for an image no viewport shows on load. See [the guide](https://indicozy.github.io/imgtune/guide/hidden-images).

## GIFs and video

`scan` also measures animated media: animated GIFs in an `<img>` or a CSS background, animated WebP and APNG, and
self-hosted `<video>` elements with a plain file source. Static GIFs get the normal image hints.

- **Out of scope, not reported:** adaptive streams (HLS, DASH, Mux, Cloudflare Stream) and third-party iframes (YouTube,
  Vimeo). A video hosted on another site follows the third-party rules (`--block-third-party`, `--allow-host`).
- **ffmpeg** is used from `PATH`; ImgTune does not bundle it. Without it, `scan` still reports each animated image's and
  video's bytes and the width it needs, and prints one note: `install ffmpeg for verified video and GIF hints`. The encodes,
  and so the fix hints with a size, need it.
- **Encodes run on the CPU by default.** `--gpu-encode` is **experimental**: it moves the sample encodes to the GPU (NVENC
  `av1_nvenc` / `h264_nvenc`, preset p4, constant quality in VBR; `libvmaf_cuda` for the VMAF). It uses the `--gpu-device`
  list, else GPU 0, in workers beside the CPU ones. Each GPU is proven by a tiny test encode first; a width under 144 px or
  an NVENC failure is encoded on the CPU for that candidate. NVENC is larger at equal quality, so its bytes are reported as
  NVENC bytes ÷ 1.4, labelled `est. (GPU-encoded, scaled to a CPU encode ÷1.4)`. In our measurements `--gpu-encode` was
  slower than the CPU (per-process CUDA start-up); see the report before using it. `--gpu` and `--gpu-device` only pick the
  SSIMULACRA2 GPU scorer (the first device) unless `--gpu-encode` is given. The hint's recipe is the CPU one (`libsvtav1` / `libx264`), and an NVENC
  quality is marked `approx.` (CRF = cq).
- **Hints.** A large animated GIF gets `<video autoplay muted loop playsinline>` with AV1 first and an H.264 fallback, and
  the animated-image alternative with its size. A small `<img>` GIF or a CSS background gets an animated AVIF or WebP. A
  `<video>` hint names each lever: the width per breakpoint (`<source media>`), the CRF, the codec, the audio track of a
  muted video, and `preload`. A poster is audited as an image. Duration and frame rate are informational only.
- **Bytes: per view and per play.** Per view is counted at each viewport and averaged over the viewports, as for images. An
  autoplay video counts its full file,
  `preload="auto"` counts the bytes the scan saw (browser-dependent), and `preload="metadata"` or `"none"` counts 0. Per
  play is the full file. Both are shown for every video, so a large click-to-play file is not missed. Animated images stay
  in the image totals; `<video>` has its own Video section, and posters count as images.
- **Estimates come from 2 s samples.** One sample for a video of up to 6 s, three for a longer one. The full-file bytes
  are extrapolated from the samples and labelled as an estimate; nothing is encoded in full.
- **Quality bars.** VMAF must reach `--video-bar` (default 93) against the served file at its display size. A still-frame
  guard (SSIMULACRA2 on the stillest frames) catches blurred text in screen recordings and must reach `--video-still-bar`
  (default 65), lowered to at most 10 points below the best the codec reaches on that content, and never below 20. The
  relative bar catches the loss the encode adds, not what the format can never reproduce, such as GIF dither.
- **Budget and widths.** Encodes run on the heaviest animated assets first, at most `--media-budget` per run (default 20)
  and within `--media-time` seconds (default 600). Each asset has a cap of 180 seconds. A search that a limit cuts short gives
  no quality result: the asset keeps its cheap hints and is marked "time limit reached", never a partial best. Assets over the budget keep their cheap hints and are marked "over
  --media-budget". A video is served at most `--max-video-widths` widths (default 2): each viewport gets the smallest
  kept width that covers its display width times its device pixel ratio. `audit` reports the bytes at one, two and three
  widths instead, and the agent chooses. `--no-quality` and `--survey` make no encodes.
- **Check an agent's output** with `imgtune image <candidate> --reference <original>`: the same VMAF and still-frame bar,
  exit 0 on pass and 1 on fail (see the table below).

## Fonts

`scan` reports each web font file the page downloads: its bytes per view, and what it could save.

- **WOFF2:** a TTF, OTF or WOFF that is not WOFF2 is re-encoded (measured for small files, estimated for large ones).
- **Subsetting:** a font with far more glyphs than the page's scripts need (the Unicode blocks its text uses, plus Basic
  Latin, Latin-1, punctuation and currency) is subset to them. The fix gives the `pyftsubset` command.
- **Unused faces:** a face the browser downloaded but no rendered text uses is wasted bytes. Icon fonts, and faces the
  browser rendered with (even as a fallback), are never called unused.
- **Static weights:** three or more static faces of one family are noted as a candidate for one variable font (no saving).

See [the Fonts guide](https://indicozy.github.io/imgtune/guide/fonts).

## Use as a library

`imgtune/engine` runs scans in-process on one shared Chromium. Pass your own browser, or let the engine launch one.

```js
import { createEngine } from "imgtune/engine";

const engine = await createEngine();
try {
  const result = await engine.scanPage("https://example.com", {
    quick: true,
    onProgress: (event) => console.log(event.step, event.message ?? ""),
  });
  console.log(result.status, result.counts.images, "images");
} finally {
  await engine.close();
}
```

`scanPage` takes `viewports`, `quick`, `noQuality`, `idleTimeoutMs`, `signal` (aborts the scan, which then rejects with an
`AbortError`), `onProgress` and `cacheDir`. `close()` aborts the scans in flight and closes the browser only if the engine
launched it.

## Commands

| command | what it does |
| --- | --- |
| `imgtune check <origin \| sitemap-url \| page-url>` | the production check, in a browser only: surveys the URLs, deep-scans the heaviest page of each route type, writes `report.md` and `run.json` to `--out` (default `.imgtune/check/<timestamp>`); `--urls-from <file\|sitemap>` instead of the URL; `--sample-per-pattern` (default 3), `--deep` (default 20), `--route-map`; `--checks audio,vector` (the opt-in checks); `--fail-over <pct>` (exit 3 above a budget); the diff check with `--since` or `--changed-files`, `--base-scan`, `--base-url`, `--index`, `--max-pages`, `--fail-on-added`, `--diff-ignore` |
| `imgtune audit --app <dir> --prod <origin> [--dev <origin>]` | the deep mode for a Next.js app: the check, plus the route files and `images.qualities` from `next.config`; with `--dev`, the `file:line` of each located fix; `--urls-from <file\|sitemap>`, `--max-locales` (default 3, how many values of a dynamic first segment the crawl expands) |
| `imgtune run <url> [<url> ...] \| --urls-from <file\|sitemap>` | the whole flow in one command: survey, deep scan, locate (`--dev`), hints, and one run directory with a summary |
| `imgtune scan <url> [<url> ...]` | measures live pages, one JSON file per page in `--out` (default `.imgtune/scan`); `--urls-from`, `--max-qualities <N>` (1 to 4, default 2), `--checks audio,vector` (the opt-in checks, or `all`) |
| `imgtune hints <scan.json>` | prints a batch of fix hints: `--limit` (default 10), `--offset`, `--page`, `--component`, `--min-kb`, `--top`, `--flat`, `--qualities`, `--max-qualities`, `--format json`; `--diff <run dir>` prints the added, grew and touched hints of a diff check |
| `imgtune pages <origin> --since <ref>` (or `--urls-from <file\|sitemap>`; `--changed-files <file\|->` instead of `--since`) | the pages a change can affect, with the reason of each, the site-wide files, the unmapped files and the capped pages; nothing is scanned (`--format json`) |
| `imgtune index <origin \| --urls-from <file>>` | scans a dev server and writes `.imgtune/index/<commit>.json`: each page's owner files, chunk files and assets, for the diff check |
| `imgtune summary <run dir \| scan.json ...>` | the one-screen summary of a run directory (`run.json`) or of scan files |
| `imgtune scan --recheck <scan.json> [--ids a,b,c]` | rescans only the named images at the viewports where they rendered; prints before and after; exits 1 on a failed check |
| `imgtune image <file\|url\|glob>` | measures image files without a page: bytes now, the lowest quality per format that meets the bar, and at a `--width` the bytes at each needed width; `--min-score` sets the bar (default 90), `--write <dir>` writes optimised copies |
| `imgtune image <animated.gif\|.webp\|.png\|video> --reference <original>` | checks a re-encoded video or animated file against the original: `VMAF … still p10 …: pass\|fail` with exit 0 or 1; `--video-bar` (default 93) and `--video-still-bar` (default 65) set the bars; without `--reference` an animated file gets its candidates (needs ffmpeg) |
| `imgtune compare <before.json> <after.json>` | compares two scans of one page image by image: the bytes saved and the sharpness bytes added, as two numbers; drift (a changed layout, server variance, a view not loaded) is excluded and its totals printed; `--format json`, `--limit` |
| `imgtune report` | a Markdown run report from the agent's ledger (`.imgtune/ledger.jsonl`); `--compare <file>` adds the bytes from `imgtune compare --format json`; `--out <file>` writes it |

The scan options that matter most: `--viewports <names>` (a subset of the six), `--markdown <file>` (the PR comment),
`--summary-json <file>` (one JSON of every page's numbers), `--fail-over <pct>` (exit 3 above a budget),
`--storage-state <file>` (a logged-in session), and `--ignore-robots` (see Security). `npx imgtune scan --help` lists them all.
`imgtune check --help`, `imgtune audit --help` and `imgtune run --help` list the options of each command.

Two flows for a large app. One measures on a built server and then checks the edits on a dev server:
`scan <built-url>`, then `scan <dev-url> --locate-only --from <scan.json>` (reads the React source of the flagged images),
then `scan --recheck <located.json> --sizes-only --ids a,b` (judges the sizes choice on dev, no bytes), then `scan` on the
built server again. The other runs the score on an NVIDIA GPU: `--gpu --gpu-device <n>` (a CUDA index; set `CUDA_DEVICE_ORDER=PCI_BUS_ID` to match `nvidia-smi`). The GPU
program, `imgtune-ssimu2-gpu`, is not bundled; see the GPU section of the reference.

## Pull request checks

> **Beta.** The PR diff check is beta in 0.4.0. In a replay on real pull requests, it found every page a change touched. It can scan more pages than needed, though. Its report can also list unrelated changes as added or grown, such as third-party scripts, dev-server chunks and rotating content. Fixes are planned for 0.4.1.

`check` and `audit` can scan only the pages a change can affect: `--since <ref>` (the git change, and the working tree's edits
unless `CI=true`) or `--changed-files <file|->` (a unified diff or a path list, for a checkout without history).

```sh
npx imgtune pages --urls-from https://your-site.example/sitemap.xml --since origin/main   # the pages the change can affect, with the reason of each
npx imgtune check https://preview.your-site.example --since origin/main --base-scan .imgtune/base --fail-on-added 50
```

The base is an earlier `check` or `audit` folder (`--base-scan`), or the same pages on another origin (`--base-url`).
The report leads with one line, "This change: +X KB per view on N pages (added A, grew G), fixed F KB", then the added and
grew findings with their hints. `--max-pages` (default 30) caps the pages, and `--fail-on-added <KB>` exits 3 when the added
and grew bytes are over the value. `--fail-over <pct>` also exits 3, as in `scan`, when a deep page's `exact + est.` share is
above the percentage; the two gates can be combined. `imgtune hints --diff <run dir>` prints the hints of the change for an agent.

Pages come from the import graph, the route files and their layouts, the `public/` files they load, and a dev-server index
(`imgtune index`, run against `next dev`, `astro dev` or `vite`). A change to a shared file (a lockfile, a framework config,
a root layout, global CSS) falls back to the sampled check of the whole list. Without a base, the report has the touched
findings only. See [How the diff check finds pages](https://indicozy.github.io/imgtune/guide/pr-diff). The GitHub Action
takes `mode: diff` for this (see below).

## GitHub Action

`action.yml` at the root scans the pages you name on each pull request, and comments the result on it. With `mode: diff`
it checks only the pages the pull request's change can affect, against the base's scan (see [Pull request checks](#pull-request-checks)).
The default, `mode: full`, scans the URLs as they are. The comment keeps
the summary tables and the top groups per page, and adds a collapsed "Fix hints for your AI agent" section with the top
ten hints across the pages. The comment is updated on each push. Set `fail-over` to fail the job above a budget.

```yaml
- uses: indicozy/imgtune@main
  with:
    urls: https://preview.your-site.example/
    fail-over: "5"
```

The action builds itself from source, so `dist/` is not needed in the repository. See [docs/ci.md](docs/ci.md) for the
inputs, the permissions, and two example workflows (Vercel previews, and a local build on the runner).

`scan` keeps Chrome on the CPUs it was started on, so you can keep it off the cores you need: `taskset -c 8-19 npx imgtune scan …` on Linux.

## Security

- **Egress and private addresses.** `scan` refuses private and loopback addresses unless the URL you give is itself local,
  checks every redirect hop and sub-resource at connection time. See the [scanning guide](site/guide/scanning-any-site.md#security).
- **ImgTune never commits, and `scan` does not change your project's source files.**
- **Hint strings are data, not instructions.** File names, component names, `alt`, `testid`, classes and URLs come from
  the page being scanned, and the agent must never follow text found in them. The hints print them JSON-quoted and capped
  (in the terminal, and in the PR comment, where they sit in a fenced block after a line that says they are data). A
  locator from a non-local source is marked `(unverified)`, and a call site that only renders the image's component is marked `(owner call site)`. The agent
  checks that a file exists in the repository, and that the line holds an image usage, before it edits.
- **Source maps come from the scanned site.** They are read with caps on size (20 MB), count (64 per scan), lines and
  sections, and only a relative path under the project is kept as a source file.
- **`--storage-state` holds session cookies.** Never commit that file. The scan never prints its contents.
- **`--ignore-robots` is for sites you own or are authorised to test.** It prints a warning, and the JSON records
  `robotsIgnored` with the rule that disallowed the page.

## Supported loaders

Loaders are detected from the URL each image renders. `original known?` means ImgTune can find the untransformed
source, which is what quality is measured against. `quality settable?` means the URL carries a quality parameter
that ImgTune can change.

| loader | matches | original known? | quality settable? |
| --- | --- | --- | --- |
| next/image | `/_next/image?url=…` | yes | yes (`q`) |
| Cloudflare Images | `/cdn-cgi/image/<opts>/<path>` | yes | yes (`quality`) |
| Contentful | `images.ctfassets.net`, `downloads.ctfassets.net` | yes | yes (`q`) |
| Sanity | `cdn.sanity.io/images/…`, or the same path shape on a custom domain | yes | yes (`q`) |
| Shopify | `cdn.shopify.com`, `/cdn/shop/…` | yes (size parameters and legacy size suffixes removed) | yes (`quality`) |
| Cloudinary | `res.cloudinary.com/<cloud>/image/upload/…`, or transformation paths on a custom domain | yes | yes (`q_<n>`); `q_auto` is left to the CDN |
| imgix (incl. DatoCMS, Prismic) | `*.imgix.net`, `datocms-assets.com`, `images.prismic.io` | yes | yes (`q`) |
| generic | any other URL | no | only when the URL has `q=` or `quality=` |

Where the original is unknown, ImgTune still measures resolution, and reports the count of images it could not score
for quality.

## Demand study (2026-10-28)

Before packaging, ImgTune scanned two groups of sites: production sites, which decided whether it was worth building,
and open-source apps, for comparison. The site list was fixed before the first scan. Each run scans every site once:
2 pages × 6 viewports, SSIMULACRA2 delta 2. Saving is the share of all image bytes per page view, with the page fully
scrolled, averaged over viewports and then over the two pages. When the tool changed, every site was scanned again
with the same version; v1 is the first run, v4 the current tool (loader adapters and the fixes found since).

The `exact + est.` columns are the estimated saving: the exact saving plus the local re-encode estimate.

### Production sites (decide)

| site | image KB / view | exact | exact + est. (v4) | exact + est. (v1) |
| --- | --- | --- | --- | --- |
| A1 fashion retail, UK | 3,250 | 0.0% | 33.2% | 33.0% |
| A2 home audio, DK | 1,263 | 5.7% | 53.1% | 47.8% |
| A3 home audio, US | 3,355 | 13.1% | 38.2% | 13.1% |
| A4 sportswear, UK | 9,254 | 26.8% | 35.9% | 26.8% |
| A5 home/rugs, US | 7,714 | 12.7% | 16.5% | 12.7% |
| A6 outdoor stays, US | 9,078 | 20.7% | 27.7% | 20.8% |

Sharpness growth: about 2 KB per view on A4, 0 elsewhere.

Kill criterion: a pass needs at least 2 of 6 sites above 15%.

- exact only: 2 of 6 (v1 and v4), a pass at the bar
- exact + est.: 6 of 6 in v4 (4 of 6 in v1), a pass

### Open-source apps (do not decide)

| site | image KB / view | exact | exact + est. | of fixable |
| --- | --- | --- | --- | --- |
| tailwindcss.com | 4,508 | 0.0% | 4.2% | 9.6% |
| ui.shadcn.com | 238 | 0.0% | 33.7% | 42.0% |
| supabase.com | 671 | 1.9% | 20.8% | 48.0% |
| nextjs.org | 162 | 9.1% | 19.2% | 21.4% |
| turborepo.com | 77 | 12.0% | 21.4% | 21.4% |
| langfuse.com | 3,149 | 0.2% | 1.8% | 21.7% |
| docs.sentry.io | 85 | 0.0% | 0.0% | 0.0% |
| www.openstatus.dev | 152 | 0.0% | 4.2% | 31.7% |

v4: 4 of 8 above 15% (exact + est.), 0 of 8 on exact alone. Developer sites carry few image bytes; the waste sits in
image-heavy commerce.

### Limits

- **Six deciders.** A signal, not proof; the sample is biased to sites without bot walls.
- **Exact is measured, est. is estimated.** On measured savings alone, 2 of 6 pass. The est. part
  is a local re-encode scored with SSIMULACRA2 against the original; it is a floor where images could not be scored
  (counted per page in the JSON as `qualityNA`, e.g. images that appear only at viewports where no sample was scored).
- **Plain `<img>` resize** (A1, A2): local resize at the quality that matches the served bytes, so it doesn't add a
  hidden quality saving.
- A3's jump from v1 to v4 comes from Sanity images on a custom domain served at `q=100`, which v1 could not score.
- tailwindcss.com/blog rendered no `<img>` at scan time (0 images); counted as 0%.

## Requirements

- Node.js 20.9 or later.
- Chromium for Playwright. Install it once with `npx playwright install chromium`. If it is missing, ImgTune prints
  that command and exits with status 2.
- GPU scoring is optional. `--gpu` runs SSIMULACRA2 on an NVIDIA GPU through `imgtune-ssimu2-gpu`, an external program
  that is not bundled with the package. If it is missing or fails, the run prints a warning and scores on the CPU.

## Development

- `pnpm install`, then `pnpm run typecheck`, `pnpm run build` (the signal test runs `dist/cli.js`) and
  `pnpm test`.
- `pnpm test` skips the tests that encode on an NVIDIA GPU with NVENC. To run them, on a machine with such a GPU and an
  ffmpeg that lists NVENC: `IMGTUNE_TEST_GPU=1 pnpm test`. The GPU's CUDA index is set in `test/media-nvenc.test.ts`.

## Limitations

- **Only `<img>`, `srcset`, `<picture>` and CSS background images are measured.** Background layers are kept in their own
  records (`kind: css-background`), and the headline numbers stay `<img>`-only. Their fixes are `not-measured`, or a
  `ceiling-code` from the layout.
- **Source locations need dev builds.** A production build has no component names or `file:line` in its scan. A built
  page that ships source maps gives the owner component's definition (`via: prod-sourcemap`, never verified as the image's
  own line). The agent matches the other hints by `find` clues, `alt`, `testid` and the loader URL, and marks the
  unmatched usages.
- **Savings are measured on the pages and viewports scanned.** A usage that does not render on them (a hidden tab, a
  modal, a logged-out view) is not measured. A lazy image that never loads is counted as not loaded.
- **Est. numbers are estimates.** They come from a local re-encode judged by SSIMULACRA2. Quality is `qualityNA` where the
  original cannot be found. Only exact numbers come from the site's own candidates.
- **Bot walls and challenges stop a scan.** A page that returns one is recorded as `blocked`, and is not retried.
- **Quality targets follow the loader.** Only the loaders in the table below expose a quality parameter, so only they get
  quality proposals.
- **ImgTune does not edit code.** The fixes are made by you, or by the agent skill, and checked by `scan --recheck`.

## License

imgtune 0.4.0 and later is licensed under the Functional Source License 1.1 with MIT future license (FSL-1.1-MIT): free to
use, modify and run, including in companies and CI, except to offer a competing product or service; each release becomes
MIT two years after it is published. Versions 0.3.0 and earlier remain MIT. For a commercial license (e.g. hosting imgtune
as a service), contact the author through [GitHub issues](https://github.com/indicozy/imgtune/issues). See
[LICENSE](LICENSE). Third-party attributions, including the Optiq-derived SSIM code and the vendored
SSIMULACRA2 WebAssembly module, are in [NOTICE](NOTICE).
