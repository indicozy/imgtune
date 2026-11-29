---
description: "How ImgTune works inside: the path from a URL to a fix hint, with the browser, the encoders, the SSIMULACRA2 gate, the format choice and the caches."
---

# How it works

This page follows one URL through ImgTune, from the command line to a fix hint. It names the source files, so you can check
each step in the code. [How it measures](./how-it-measures) explains what the numbers mean. This page explains where they
come from.

ImgTune audits. It never edits your source and it never serves an image. Each hint says what to change, and your agent or you
make the change.

## The path in one picture

<PipelineDiagram />

::: details Text version

```text
imgtune scan <url>                          src/cli.ts, src/remote.ts
  |
  v
robots.txt check ----- disallowed ---------> status "robots"
  |
  v
headless Chromium, six viewports            src/browser.ts, src/config.ts
  load, read the LCP, scroll, wait
  record every response
  |
  +-- challenge page ----------------------> status "blocked" (no retry)
  +-- ends on another site ----------------> status "redirected"
  |
  v
image inventory                             src/remote.ts, src/candidates.ts
  rendered width x DPR = needed pixels
  srcset candidates, the right candidate
  |
  v
loader and original                         src/loaders.ts
  |
  v
re-encodes (sharp) and quality search       src/encode.ts, src/search.ts
  gated by SSIMULACRA2 (CPU or GPU)         src/metric.ts, src/gpu.ts
  |
  v
savings, groups, records, hints             src/images.ts, src/hints.ts
  |
  v
one JSON file per page                      .imgtune/scan/

After all pages: the vector, JavaScript and CSS, and media phases.
Later, on a dev server: file:line for each image (src/locate-only.ts).
```

:::

## The command and the browser

`src/cli.ts` reads the command. `scan` is the core, and `runScan` in `src/remote.ts` drives it. `check`, `run` and `audit`
plan which pages to scan and then make the same scans.

`src/browser.ts` starts one headless Chromium through Playwright, with one extra flag, `--disable-gpu`. A run uses one
browser. Each page and viewport gets a fresh browser context, so no browser cache carries over from one load to the next. The
scan blocks service workers, because a service worker could answer requests that the scan never sees.

Every request of the browser goes through a local proxy (`src/egress-proxy.ts`). The proxy checks the address of each
connection, redirect hops included, and refuses private and cloud-metadata addresses. [Scanning any
site](./scanning-any-site#security) has the rules.

## robots.txt and bot walls

Before a page loads, `checkRobots` fetches the site's `robots.txt` and reads the group of the `*` user agent. The longest
rule that matches the path decides. On a tie, `Allow` wins. A site with no `robots.txt` allows everything. A disallowed page
gets the status `robots`, and the browser does not load it.

`--ignore-robots` loads the page anyway, prints a warning and records the rule in the JSON. The scan skips the check for a
local URL such as `localhost`.

ImgTune uses no stealth plugin. The browser is a plain Playwright Chromium with the one launch flag above. The four phone
viewports send an iPhone or a Pixel user agent, so the site serves its mobile page. The two desktop viewports send Chromium's
own user agent.

After the load, `isChallenge` decides whether the answer is a bot wall. A page is a challenge when one of these holds:

- The document answers with HTTP 403, 429 or 503.
- The response has a challenge header: `cf-mitigated: challenge`, or `x-amzn-waf-action` with `challenge` or `captcha`.
- The page has no image, and its HTML has a challenge marker such as `captcha`, `cf-chl` or `just a moment`.

Such a page gets the status `blocked`, with the viewport and the HTTP status in its `error` field. ImgTune does not try it
again and does not try to get past the wall. So a site fails when its bot protection answers a headless Chromium with a
challenge on the first visit. ImgTune keeps no list of such sites. The status of each page tells you.

A page that ends on another site, or on a URL that robots.txt disallows, gets the status `redirected`. The scan measures
nothing for it.

## Load, scroll and capture

`src/config.ts` lists the six viewports:

| name | CSS size | DPR |
| --- | --- | --- |
| `iphone-se` | 375 x 667 | 2 |
| `iphone-15` | 390 x 844 | 3 |
| `pixel-7` | 412 x 915 | 2.625 |
| `iphone-15-pro-max` | 430 x 932 | 3 |
| `desktop` | 1440 x 900 | 2 |
| `desktop-1280` | 1280 x 800 | 1 |

By default each viewport is a fresh page load, and three viewports of a page load at the same time. For each load, the scan
does these steps in order:

1. It waits for the `load` event, for at most 30 seconds, and continues either way.
2. It reads the LCP element before any scroll, so a lazy image cannot take its place.
3. `settlePage` in `src/measure.ts` scrolls the page to the bottom and back, so lazy images start to load.
4. It waits for the network to go idle (at most `--idle-timeout`, default 10 seconds), then for every image to complete.
5. `readView` reads the DOM. Elements that look hidden get more reads (see below).

If the page navigates during these steps, the scan reads it again, at most three more times.

During the load, the scan records every response. It keeps the body of each image, keyed by URL. For a video, the scan takes
the browser's count of the bytes and never reads the body, because a video can be too big to buffer. Every other response
(scripts, stylesheets, fonts, JSON) becomes a resource record, and its body is read only when a check needs it.

## The image inventory

For each `<img>` at each viewport, `readView` records the following:

- `currentSrc`, the file the browser chose.
- The rendered width and height in CSS pixels.
- The `srcset` and `sizes` attributes, and the `<source>` elements of a `<picture>`.
- The class list and the chain of layout ancestors.
- Whether the element is hidden, and why.
- A locator for the source step: the React owner trace when the page has one, a test id, the `alt` text and a DOM path.

`baseline` in `src/remote.ts` then turns each element into a measurement. The image needs `ceil(rendered width x DPR)` device
pixels. For a `srcset` image, the largest candidate the site offers caps the need.

The scan leaves some elements out, each with a reason:

- an image that renders under 16 px
- a `data:` URI
- an SVG
- a file that did not load
- a tracking pixel (an element of 2 x 2 px or less)

An element that shares its file with another element adds no bytes, so the scan counts the file once. CSS background images
get their own records and stay out of the headline numbers.

## Resolution: the right candidate

For an image with width descriptors in its `srcset`, `rightCandidate` in `src/candidates.ts` picks the smallest candidate at
or above the need. If the browser loaded that file at this viewport, the scan reuses its bytes. Otherwise it fetches the file
once (`src/fetch.ts`) with the same `Accept` header that Chromium sends for images, so the server answers in the format a
browser would get. The difference between the served file and the right candidate is the **exact** saving. Both files are
real bytes from the site.

The sharpness check uses the same data. A served file is undersized when it has less than 0.9 times the needed pixels and the
site offers a larger candidate. The scan then reads the candidate that covers the need, and reports the extra bytes as
sharpness growth. An undersized image contributes no saving.

A plain `<img>` has no candidates. If its file is more than 1.1 times wider than the variant it needs, the scan resizes the
file locally in its own format. It takes the smaller size as an estimate. A PNG stays lossless.

For a lossy file, the scan first finds the quality at which a local encode at full size matches the served bytes, by
bisection with seven probes. A file over 2 megapixels gets five probes only, and the report marks its number with `≈`. The
hint proposes at most three variant widths, each rounded up to 10 px.

## The loader and the original

`src/loaders.ts` matches the image URL against a set of adapters: next/image, Cloudflare Images, Contentful, Sanity, Shopify,
Cloudinary, imgix and a generic one. An adapter answers three questions:

- Which URL is the untransformed original?
- Which quality does the URL ask for?
- Does the CDN choose the format on each request?

When the URL names no quality, the scan uses the loader's documented default. When there is no default, it assumes 75 and
marks the value as assumed. [Image loaders and CDNs](./loaders-and-cdns) has the table.

The scan fetches the original of a sampled image once per run. It never asks a CDN for a new transformation. Every re-encode
below runs on your machine.

## Re-encodes and the quality search

The quality search runs only for a `srcset` image whose original is known. It works on the right candidate, the file the page
would get after the resolution fix. `estimateQuality` in `src/remote.ts` does it. The encoder is sharp (libvips), in
`src/encode.ts`. The steps are:

1. **Reference.** The scan resizes the original to the width of the right candidate with a lanczos3 kernel. It takes every
   score against this reference, at the width the page shows the image at.
2. **The bar.** The scorer compares the right candidate with the reference. The bar is that score minus 2 points, and never
   under 70. So a re-encode must look as good as the file the site serves at that width today, within 2 points.
3. **An AVIF or WebP candidate** keeps its format. A server's encoder and the local one give different bytes at the same
   quality number. So the scan first finds the local quality whose bytes match the candidate, and keeps the offset. Then
   `bisectQuality` in `src/search.ts` bisects downward from that quality for the lowest one that passes the bar. It stops
   when the window is 5 quality steps wide. It never goes below quality 25 for AVIF or 40 for WebP, and it never raises the
   quality.

   The saving is the ratio of the local bytes at the two qualities, applied to the candidate's bytes. The hint's target
   quality is the local result plus the offset.
4. **A JPEG or PNG candidate** has no local twin. The scan searches for the smallest AVIF that meets the bar, and it starts
   at quality 90. The saving is the AVIF bytes against the candidate's bytes, and the hint proposes the format change.

The search of step 3 runs at encoder effort 2 for an AVIF, because effort 4 is slow. Step 4 runs at effort 4 throughout. The
scan then confirms the answer at effort 4, from the two qualities that decided it. If the confirmation fails twice, the whole
search runs again at effort 4, so the reported number is always an effort-4 number.

## The SSIMULACRA2 gate

`src/metric.ts` scores each pair of images. The default scorer is a WebAssembly build of SSIMULACRA2. It ships in
`vendor/ssimulacra2`, its source is in `native/ssimulacra2-wasm`, and it runs inside the Node process. The scorer flattens
transparent pixels on white first. It scores each pair of images once per process.

`--gpu` moves the scoring to a CUDA program, `imgtune-ssimu2-gpu`, built from `native/ssimulacra2-gpu`. Only the scoring
moves, and the encodes stay on the CPU. If the program is missing, fails its self-test or fails during the run, the CPU
scores instead, and the JSON records it. The [CLI reference](/reference/cli#gpu-scoring-gpu) has the setup.

A re-encode that does not pass the gate is never counted. [How it measures](./how-it-measures#quality-ssimulacra2) has the
`relaxed` and `strict` settings.

## Format choice and the fallback

The rule is in `src/images.ts`, and it is short:

- A still JPEG, PNG or single-frame GIF with a saving gets the format hint `avif`.
- A served AVIF or WebP keeps its format. Only its quality can change.
- The format hint does not always carry bytes. When the saving of a JPEG or PNG is a resize only, no AVIF was encoded for it.
  The `avif` hint is then advice, and the bytes are booked as the resize.
- WebP is not proposed as a target for a still image. It appears only for animated images, as an alternative to animated
  AVIF.

`scan` has no flag that changes the target format.

If you cannot ship AVIF, the other parts of each hint still hold. The `sizes` and resolution parts do not depend on the
format, and they are the exact part of the saving. The quality target of an image already served as AVIF or WebP does not
depend on it either. Only the format saving of a JPEG or PNG needs AVIF. For a repository file, `imgtune image --formats
webp,jpeg` gives the lowest passing quality in the formats you can ship. See [Repo images and file mode](./repo-images).

ImgTune does not serve the image, so it does not serve the fallback. Whoever serves the image picks the file for each
browser. The hint names that mechanism by its case:

- **next/image.** The hint says the format comes from `images.formats` in `next.config` (`avif`, `webp`). There is no file to
  make. The optimizer picks the format for each request from the formats in that list and the browser's `Accept` header.
- **A CDN that picks the format per request** (Cloudinary `f_auto`, imgix `auto=format`). The CDN already sends WebP or AVIF
  to a browser that takes it. ImgTune proposes no format change for such a URL and sets its format saving to zero. The hint
  says `format handled by <loader> (f_auto)`.
- **A CDN URL with an explicit format.** The hint names the parameter to change, for example `fm=avif` or Cloudinary's
  `f_avif`. There is no file to make.
- **Astro.** The hint gives `formats={["avif", "webp"]}` for `<Image>` or `<Picture>`.
- **A plain file.** The hint gives a sharp command for the new file. The agent skill then wraps it in a `<picture>` with a
  `<source type="image/avif">` and keeps the `<img>` in the original format as the fallback.

## The savings maths

`netSavings` in `src/remote.ts` holds the arithmetic for one image at one viewport:

```text
exact = served bytes - right candidate bytes
total = served bytes - right candidate bytes x quality ratio
est   = total - exact
```

No value goes below zero, and `total` is never more than the served bytes. An undersized image gets zero for all three. The
page's figure is the mean over the viewports of each viewport's share. [How it
measures](./how-it-measures#the-estimated-saving) explains how to read `exact` and `exact + est.`.

## Groups and `sizes`

`groupKey` builds a key for each image from three things:

- its `sizes` value
- its class list, in sorted order
- its rendered width at the reference viewport, rounded to 10 px

Images of one component usually share a key, so one layout is one line in the report.

The suggested `sizes` comes from the widths the image rendered at over the viewports (`src/sizes.ts`). The scan checks a
proposal against every measured viewport. If the proposal would make the browser pick an undersized file at one of them, the
scan leaves it out.

## From an image to `file:line`

A production page does not say which component rendered an image. So the source step is separate, in `src/locate-only.ts`:

```sh
npx imgtune scan <dev-url> --locate-only --from .imgtune/scan/<page>.json
```

It loads the same page on your dev server at one viewport (`iphone-15` by default). It reads no image bytes and it encodes
nothing. For each flagged image it reads React's development data: the owner components and the file and line of the JSX.
`src/locate-join.ts` then joins the dev images to the measured ones.

A production build that ships source maps works too. The scan asks the browser's debugger where each owner component is
defined and maps that position through the source map (`src/locate.ts`). This gives the component's definition, not the line
of the image. Source maps are untrusted input, so the scan reads them with caps: 20 MB each and 64 per scan.

The report lists an image that does not join, with the reason. ImgTune guesses no location. A hint with no file keeps its
search clues: the `alt` text, the test id and the loader URL.

## The other checks on the same load

The other checks add no page loads. They read what the six loads already recorded.

- **Loaded but not shown.** A hidden candidate is read twice, 1 second apart, and again after a scroll, so a carousel or a
  fade does not count. The page is also read in the dark colour scheme to find theme copies. See [Loaded but not
  shown](./hidden-images).
- **Resources.** The resource records feed the analyzers in `src/resources/`: compression, favicons, fonts, SVG, Lottie, 3D
  models and audio. The loading checks read the same records. The audio encodes are opt-in (`--checks audio`). See
  [Resources](./resources).
- **JavaScript and CSS.** The scan collects Chromium's coverage during the load. It builds the findings once over all pages,
  because some of them compare pages.
- **Video and animated images.** The media phase (`src/media-phase.ts`) runs after all pages. It encodes 2-second sample
  clips with the ffmpeg on your `PATH` and checks them with VMAF and a still-frame SSIMULACRA2 guard. See [Video and animated
  images](./video-and-gifs).
- **Vector art.** A flat still image can be traced to SVG. The trace is opt-in (`--checks vector`) and runs once per run, in
  `src/vector-phase.ts`. See [Vector art](./vector-art).

## What is sampled or capped

ImgTune puts speed before accuracy. A number that comes from a sample is labelled as an estimate.

| step | limit |
| --- | --- |
| quality search | at most 8 images per group, at the reference viewport (`iphone-15`). The rest of the group takes the median ratio |
| small files | a file under 2 KB gets no quality search |
| large files | over 2 megapixels, the resize match is approximate (`≈`) |
| hidden candidates | the first 60 per viewport are read again after a scroll |
| video and animated encodes | the 20 heaviest per run (`--media-budget`), on 2-second clips |
| vector traces | the 50 heaviest flat images (`--svg-budget`) |
| heavy resource work | 60 seconds per run (`--resource-time`) |
| a survey (`--survey`) | two viewports and no re-encodes |

## Output and caches

`scan` writes one JSON file per page into `--out` (default `.imgtune/scan`). It writes a page as soon as the image analysis
of the page is done, and again when the media phase ends. `hints` and `report` read these files.

Three things keep a run from doing the same work twice:

- **Jobs are shared across pages.** A run first measures every page and collects the estimates each page asks for. It then
  runs each unique job once and fills in the pages. The run encodes a logo on fifty pages once.
- **Each URL is fetched once per run.** This covers `srcset` candidates and originals.
- **A result cache on disk.** `.imgtune/cache` keeps the bytes and scores of local encodes (`src/result-cache.ts`). A key
  holds the content hash of the original, the width, the scorer, the encoder version and the ImgTune version. So a new
  version of any of them gives new entries. The cache holds at most 500 MB, and the oldest entries go first. `--no-cache`
  turns it off, and the numbers are the same either way.

A measured page is also staged on disk (`.staged` in the out folder) until it is complete. After an interrupted run,
`--resume` reads a staged page from there and does not load it again.

## What it does not do

- It does not edit your code, your config or your images. `imgtune image --write` writes copies into a folder you name.
- It does not serve images or pick a format for a browser. Your framework or CDN does that.
- It does not use stealth, and it does not retry or get past a bot wall. A challenged page is `blocked`.
- It does not scan a page that robots.txt disallows, unless you pass `--ignore-robots`.
- It does not ask a CDN for new transformations. Re-encodes are local.
- It does not count a re-encode that fails the SSIMULACRA2 gate.
- It does not measure an image behind a click, or one that renders at no viewport.
- It does not propose a format change where the CDN picks the format per request.
- It does not guess a source location.

## Read next

- [How it measures](./how-it-measures): the levers, the quality settings and how to read the numbers.
- [Scanning any site](./scanning-any-site): the flags, the site-wide commands and the security rules.
- [Image loaders and CDNs](./loaders-and-cdns): which loaders give an original and a quality.
- [Fix it with your agent](./fix-with-your-agent): the loop that applies the hints and checks them.
- [Loaded but not shown](./hidden-images) and [Video and animated images](./video-and-gifs).
- [Limitations and FAQ](./limitations-and-faq).