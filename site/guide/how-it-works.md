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
  +-- the same recorded load also feeds the other checks:
  |     loaded but not shown                src/remote.ts, src/theme-pair.ts
  |       four reads: 1 s apart, after a scroll, and one in the dark scheme
  |     loading                             src/loading.ts
  |       LCP image lazy or found late, video and unused preloads, embeds
  |     resource analyzers                  src/resources/
  |       compression, fonts, SVG, Lottie, 3D models, audio, favicons
  |       heavy work: 60 s per run
  |     JavaScript and CSS coverage         src/js/
  |       unused bytes per file and module, duplicates, polyfills, unminified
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
  |
  v
After all pages, once per run. The results go back into the JSON file of each page.
  1. media phase                            src/media-phase.ts
       2 s clips of video and GIFs, ffmpeg (AV1, H.264, WebP)
       VMAF + SSIMULACRA2 guard
  2. vector phase                           src/vector-phase.ts
       flat images traced to SVG, SSIMULACRA2 at half size
       opt-in: --checks vector
  3. JavaScript and CSS                     src/js/run-level.ts
       compares the pages: code that did not run, code loaded everywhere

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

## The other checks

Images are one part of a page's weight. The same loads feed twelve more checks. None of them adds a page load. They read
what the six loads already recorded: the responses, the DOM, the page's timing and Chromium's code coverage. Their findings
go into their own sections of the report and never change the image numbers.

The checks run at three moments:

- **During each load**: the hidden-copy reads and the coverage capture.
- **When a page is analysed**: the loading checks and the seven resource analyzers in `src/resources/` (compression, favicons,
  fonts, Lottie, SVG, 3D models and audio).
- **After all pages**: the media phase, then the vector phase, then the JavaScript and CSS pass that compares pages.

### What the resource checks share

`src/resources/capture.ts` turns each non-image response into a resource record. The record holds the URL, the status, the
content type, the `Content-Encoding` and the size the browser counted on the wire. Each analyzer has a cheap filter (`wants`). The scan keeps a
response body only when one analyzer wants it, and never a body over 20 MB. If the wire size is under half of the decoded
body, the scan treats the response as compressed, because Playwright does not always report the `Content-Encoding` header.

After the scroll, one `page.evaluate` reads the page context (`readPageContext`):

- the rendered text and the fonts it uses
- the `@font-face` rules and the icon links
- the audio, Lottie and 3D elements with their boxes
- the preload links
- the resource timing and the load event time

`src/resources/phase.ts` runs the analyzers once per viewport of a page and merges the findings by id. Two rules keep the
numbers honest:

- **One saving per file.** An SVG can have an SVGO finding and also sit in a compression group. The phase then takes the
  file's share out of the group, so the bytes count once (`oneSavingPerFile`).
- **Labels.** A file on another registrable domain is `third-party (ask the vendor)`. An SVG, Lottie or favicon saving under
  5 KB is a `lead`, and it sorts after the larger savings.

Some steps are heavy:

- the brotli-11 sizes
- the SVGO run and its render
- the WOFF2 and subset encodes
- the Lottie and texture re-encodes
- the meshopt pass
- the audio sample encodes
- the minify check

Each heavy step asks `heavyValue` in `src/resources/cache.ts` for its value. The key holds a digest of the content. So the
run computes a file once, even when six viewports and fifty pages load it. The result cache keeps the value for the next run.

The same function holds the time budget: `--resource-time` (default 60 seconds per run). When the budget is spent, the run
does not compute a value that it does not know yet. The file keeps its cheap finding, marked as an estimate or as not
measured.

`--no-resources` turns off the capture, these analyzers, the loading checks and the JavaScript and CSS checks.
[Resources](./resources) has the flags and the labels.

### Loaded but not shown

Source: `readView` and `markThemeAtStep` in `src/remote.ts`, `src/measure.ts`, `src/theme-pair.ts`.

**What it reads.** For each `<img>`, `<video>` and CSS background that the browser loaded, `readView` checks if the
element is shown at this viewport. The reasons for "not shown" are these:

- `display`: `display: none` on the element or an ancestor
- `visibility`: `visibility: hidden`
- `opacity`: `opacity: 0` on the element or an ancestor
- `zero-size`: a box with no width or no height
- `clipped`: a box outside its `overflow: hidden` ancestor

**How it decides.** One read cannot tell a hidden copy from a carousel slide that waits for its turn. So a copy is hidden
only when four reads agree:

1. The snapshot, after the scan's scroll. An element that the scroll pass saw visible at any step is shown, and the check
   stops there.
2. A second read 1 second later, with no scroll. During that second a `MutationObserver` watches the `style`, `class`,
   `hidden`, `open` and `aria-hidden` attributes. A change means a toggle, and the copy counts as shown. The change can be
   on the element, on its descendants or on one of its three nearest ancestors.
3. A read after a scroll to the element. The scan brings each candidate to the centre of the window and reads it after two
   animation frames. It scrolls the window only, so a carousel track does not move.
4. A last read 800 ms after the scroll pass, so a fade that the scroll started has finished.

If one read shows the element, or the reason changes between reads, the copy is shown. This covers an auto-advancing
carousel, a crossfade and a fade-in on scroll.

The scan then looks for colour-scheme copies. When a viewport has a hidden image, the scan emulates the dark colour scheme on
the same open page and reads the DOM again. An image that the dark read shows, and that a second light read hides again, is
a theme copy. An image hidden by opacity is never a theme copy. A pair that a class switches (`dark:` and `light:` variants)
is found from its class names in `src/theme-pair.ts`, because an emulated media query cannot flip a class.

**The number.** The bytes are the bytes the browser fetched for the hidden copy, per view. They are reported apart from
the savings. A hidden file is not a saving of the image itself. A class-switched theme copy is
informational and stays out of the totals.

**Limits.** The stability pass covers images and videos: the first 60 candidates per viewport, videos first. A candidate past the cap keeps its
snapshot reason, and the JSON counts it in `revealCapped`. A video that is hidden at a viewport gets no encode and no width
for that viewport. See [Loaded but not shown](./hidden-images) for the fix of each case.

### Loading

Source: `src/loading.ts`, `src/lcp.ts`, `src/embeds.ts`.

These checks ask when a file loads. `loadingFindingsOf` is a pure function. Its inputs are the LCP of each fresh load, the
observed elements, the page context, the resource timing and the served HTML of the document with its `Link` header. It
runs these checks in this order:

- **The LCP image is lazy.** The LCP element is an `<img>` with `loading="lazy"`. The fix removes the attribute and adds
  `fetchpriority="high"`. If the element is one of a repeated list, the finding counts how many items of the list are in the
  first viewport.
- **The LCP image has no priority and is found late.** The image has no `fetchpriority="high"` and no preload. The check
  reads the preloads from the served HTML and the `Link` header too, because the DOM after the scroll may not hold them.
  The image is "found late" in three cases:
  - It is a CSS background.
  - A script inserts it. The check says so when the response HTML holds neither its path, nor its decoded path, nor its file
    name.
  - Its request starts after the first two stylesheets and scripts finished, by the page's own resource timing.

  An `<img>` gets `fetchpriority="high"`. A background or a script-inserted image gets a preload tag.
- **A video preload.** A `<video>` whose `preload` is `auto`, `metadata` or absent, and that fetched 500 KB or more at a
  viewport, or that has no poster. Autoplay videos are left out, because their file is already in the video claim. If the
  read spans the whole file, the browser may have cut an open-ended range short. The check then claims no bytes.
- **An unused preload.** A `<link rel="preload">` for a font, image, script or stylesheet that nothing uses at a viewport
  that fetched it. "Used" depends on the kind:
  - A font is used when a face mapped to the file loaded, or when rendered text uses one of its weights.
  - An image is used when an image or a background paints it.
  - A script or stylesheet is used when the markup or the page requests it.

  A preload that only some viewports use gets a `media` condition. The check reads `min-width` and `max-width` in px and
  takes every other condition as a match. It does not judge a `modulepreload`, or a preload that a script added at runtime.
  A preload that answers 4xx or 5xx is a dead link, with its own finding.
- **An embed script with no embed.** The loader of X/Twitter, Instagram, TikTok or Facebook on a page with none of the
  vendor's embed markup and no visible iframe from its hosts.

**The numbers.** The two LCP findings save no bytes and sort first. A video preload saves the bytes it fetched on load,
averaged over the measured viewports. An unused preload saves its bytes averaged per view: a font that 2 of 6 viewports use
saves 4/6 of its bytes. An embed finding counts the loader's wire bytes plus the bytes of its iframes. When another finding
already claims the same file (the font's own finding, or the hidden-copy check), the preload finding stays with a saving of
0. See [Loading](./loading).

### Compression

Source: `src/resources/compression.ts`.

**What it reads.** Every response with a 2xx status, no `Content-Encoding` and at least 1 KB, when its content type is
text-like: `text/*`, JavaScript, JSON, XML, SVG, WASM, and TTF or OTF fonts.

**How it measures.** The analyzer compresses the body with Node's own brotli at quality 11. The saving is the body length
minus the brotli length, so it is a real encode. There are three shortcuts, and each one labels the number as an estimate:

- A body over 1 MB is encoded on its first 1 MB only, and the ratio is applied to the rest.
- When the resource budget is spent, a quick brotli at quality 4 takes the place of quality 11.
- When the scan kept no body, the analyzer assumes that brotli leaves 0.3 of the size.

**How it reports.** One server setting covers many files. So first-party findings are grouped per host and content type,
and third-party files are grouped per vendor. The fix line depends on the URL. A static file gets the nginx `brotli` or
`gzip` setting. A URL that looks like a server response (an HTML or JSON URL with no file extension, or a `_*.json` payload)
gets a second line about the response middleware, because a static-file setting does not reach it.

A page served by a dev server keeps no compression finding, because a dev server never compresses. See
[Compression](./compression).

### Fonts

Source: `src/resources/font.ts`, `src/resources/sfnt.ts`.

**What it reads.** The body of each font file. The page context adds the rendered text, the families, weights and styles
that the text uses, and the `document.fonts` faces with their status. The `@font-face` rules map each face to its file URL
and its `unicode-range`. `sfnt.ts` parses the font tables for the format, the code points and the variation axes. A WOFF or
WOFF2 body is unpacked to its sfnt form first.

**Three checks.**

1. **Not WOFF2.** The analyzer encodes the font to WOFF2 with `wawoff2` (brotli, in WebAssembly). It measures a font of up
   to 256 KB. A larger one gets 0.45 of its sfnt size, labelled as an estimate. A font over 12 MB gets no number.
2. **Subsetting.** The analyzer finds the Unicode blocks that the page's text uses. It always keeps Basic Latin, Latin-1
   Supplement, General Punctuation and Currency Symbols. If the font holds more code points than those blocks, `subset-font`
   (harfbuzz) cuts a subset and `wawoff2` encodes it. The cut is real for a font of up to 1 MB.

   For a larger font, the analyzer scales the WOFF2 size by the share of code points kept, as an estimate. The subset is by
   block and not by the exact text, because text changes.
3. **Unused faces.** A file is unused when every face mapped to it is unused. A face with the status `loaded` is used, even
   as a fallback. Any other face is unused when no rendered text uses its family, or its weight and style. A finding says
   "not used" only when the face is unused at every viewport that loads it.

**What it skips.** A font with more than half of its code points in the private-use area is an icon font. It gets the
WOFF2 check only. A file that the site already split with `unicode-range` is not subset again. A page with under 20
characters of text says too little about its scripts, so the subset and unused checks do not run.

**The number.** The bytes are the wire bytes of this page load. A cached copy that transferred nothing claims nothing. The
saving is the fetched size minus the better of the WOFF2 and subset sizes, and it must be at least 1 KB and 10% of the
file. Several static faces of one family give an informational line about a variable font, with no saving. See
[Fonts](./fonts).

### SVG files

Source: `src/resources/svg.ts`, `src/resources/brotli.ts`.

**What it reads.** Each SVG response from 2 KB to 5 MB. Inline `<svg>` elements are not responses, so they are not read.

**How it measures.**

1. SVGO optimises the text with its default preset in one pass, at `floatPrecision: 2`. Above 256 KB the `mergePaths` plugin
   is off, because it takes seconds there and gains about 1%.
2. Brotli sizes both versions: quality 11 up to 512 KB, and quality 9 above that, labelled as an estimate.
3. If the saving could reach 20%, sharp renders both versions at 512 px on the longer side. The two renders are scaled to
   256 px, and SSIMULACRA2 compares them. The optimised file must score 70 or more.

**The number.** The basis is what the server sends. For a compressed response, the saving is the difference of the two
brotli sizes. For an uncompressed response, it is the difference in raw bytes, and the compression finding keeps only the
rest of that file. A finding needs a saving of at least 20%.

An SVG that holds PNG, JPEG or WebP images as `data:` URIs gets a second line with their decoded size and a saving of 0.
The fix is to move each image into its own file. See [SVG files](./svg).

### Lottie animations

Source: `src/resources/lottie.ts`, `src/resources/zip.ts`.

**What it reads.** A JSON response that parses as a Lottie animation (it has `v` and a `layers` array), or a `.lottie`
archive, which `zip.ts` reads. The page context gives the display box of a `<lottie-player>`, a
`<dotlottie-player>` or an element with `data-animation-path`.

**Four measurements.**

- **Embedded rasters.** The analyzer decodes the `data:` images of the animation, the 8 largest only. sharp re-encodes each
  one to WebP at quality 80. The target width is the composition size times the display scale, never above the source width.
  A line is reported when the re-encode shrinks the image and also downscales it, or saves at least 1 KB and 10%. A WebP
  or AVIF source that keeps its size is not reported. Animated sources are skipped.
- **Precision.** Every number is rounded to three decimals and the JSON is minified. Both sizes are taken with brotli at
  quality 5, so the figure is an estimate. A quality-11 pass over a multi-megabyte JSON would cost seconds. The line needs
  1 KB and 5% of the body.
- **A `.lottie` repack.** An estimate of the same animation as a deflate zip with each raster as its own file, at 80 bytes
  of overhead per entry. It is reported only when it beats the brotli size of the JSON by 1 KB and 10%.
- **Stored entries.** In a `.lottie` file, a JSON entry kept without deflate is reported. The images inside the archive get
  the same re-encode as the embedded ones.

All of these are `lead` findings when they are small. See [Lottie animations](./lottie).

### 3D models

Source: `src/resources/model.ts`.

**What it reads.** glTF and GLB files. The analyzer parses them itself: the JSON chunk, the BIN chunk, the buffer views
that the meshes read, the images of the textures and the extensions. USDZ, KTX2, Draco, OBJ, FBX, splat and PLY files are listed
with their bytes and no claim.

**How it measures.**

- **Geometry.** gltf-transform reads the file and writes it back as a GLB, which gives the repack size. It then runs its
  `meshopt` transform with the meshoptimizer encoder at level `medium` and writes the file again. Both sizes are real output
  sizes. Geometry over 12 MB is not run. A file that already uses `KHR_draco_mesh_compression` or `EXT_meshopt_compression`
  is reported and not measured again.
- **Base64 buffers.** A glTF with `data:` buffers carries the base64 overhead. The repack size shows how much a GLB removes.
- **Textures.** sharp re-encodes each PNG or JPEG texture to WebP at quality 80. A texture over 4 megapixels is encoded at
  2048 px on the long side and scaled up, as an estimate. The texture work stops after 4 seconds per page view. When the
  box of a `<model-viewer>` is known, a texture much larger than the box gets a resize line.
- **External buffers.** `.bin` files that the glTF names by URL are not in the file, so its geometry is not measured.

A saving is reported from 5 KB and 5% of the bytes per view. The four packages (`@gltf-transform/core`, `extensions`,
`functions` and `meshoptimizer`) are optional dependencies. Without them, the model is listed with its bytes and one note.
See [3D models](./3d-models).

### Audio

Source: `src/resources/audio.ts`, `src/ffmpeg.ts`.

The audio check is opt-in: `--checks audio`. Without it, each audio file gets one line with its size, and the scan reads no
body.

**What it reads.** `audio/*` responses and files with an audio extension (`mp3`, `wav`, `ogg`, `oga`, `m4a`, `aac`, `flac`,
`opus`). HLS and DASH segments are left out. The system `ffprobe` gives the codec, the bitrate, the channels and the length.

**How it decides.** A file gets a re-encode in three cases:

- It is lossless (WAV, FLAC or a lossless codec).
- It is lossy above 128 kbps in stereo or 64 kbps in mono.
- It is stereo and its two channels carry the same signal. The analyzer decodes the first 10 seconds at 16 kHz and compares the side
  signal with the mid signal. Under a ratio of 1e-4 (40 dB down), the file counts as mono.

**How it measures.** ffmpeg encodes the first 10 seconds with `libopus` at 96 kbps stereo or 64 kbps mono. It also encodes
them with AAC at 128 or 64 kbps, the fallback for older Safari. The sample's bytes are extrapolated to the whole length, so the saving is
an estimate. It is reported from 5 KB and 10% of the bytes per view. A probe may take 10 seconds and an encode 30 seconds.

A file that the page downloads on load (`autoplay` or `preload="auto"`) also gets the lazy-loading fix, and that saving is
the whole file. Without ffmpeg, the analyzer lists the bytes and claims nothing. See [Audio](./audio).

### Favicons

Source: `src/resources/favicon.ts`.

**What it reads.** The icons that the page declares with `<link rel="icon">` and `apple-touch-icon`. `/favicon.ico` is
checked only when the page links no favicon. A `mask-icon` is not measured. The browser may not load an icon during the
scan. The resource phase then fetches it, once per run, under the third-party policy and up to 1 MB.

**How it decides.** A favicon over 10 KB or an apple-touch-icon over 30 KB is flagged.

**How it measures.** sharp resizes the icon to the size the browser uses (32 px for a favicon, 180 px for an
apple-touch-icon) and writes a PNG at compression level 9. The saving is the size of that file against the served one. The
fix prints the same settings as a pinned `sharp-cli` command, so the printed size is the size you get.

- **ICO.** sharp cannot read an ICO, so the analyzer reads the directory itself. It takes the largest frame it can decode: a
  PNG frame, or an uncompressed BMP frame of 8, 24 or 32 bits. On equal area, the higher bit depth wins. A compressed or
  4-bit frame is reported as not measured.
- **SVG.** A vector favicon gets an SVGO run. An SVG that only wraps one bitmap, with no drawing element, is re-encoded as
  that bitmap.

A favicon is fetched once per site, so every number is "per first visit" and not per view. This check is cheap and does not
count against `--resource-time`. See [Favicons](./favicons).

### JavaScript and CSS

Source: `src/js/` (`capture.ts`, `coverage.ts`, `page-input.ts`, `attribute.ts`, `findings.ts`, `run-level.ts`).

**What it reads.** Before a page loads, `src/js/capture.ts` starts Chromium's JavaScript and CSS coverage. It reads the
coverage after the scroll pass of the last viewport. Coverage says which character ranges of each script and stylesheet ran
or matched. The scan keeps a file of 5 KB or more, and any polyfill or third-party script. On another browser the start
fails, and the check is skipped without an error.

**The per-page part** (`page-input.ts`) runs inside the resource budget:

1. **Merge.** `coverage.ts` merges the ranges over the viewports. A byte is used if any viewport used it.
2. **Size.** The unused share is applied to the file's transfer bytes: the largest wire size over the viewports. A file
   served uncompressed is sized at its gzip size. The compression finding already claims the rest, so the two lines never
   add up to more than the bytes served. An inline script or style takes its share of the document's transfer bytes.
3. **Attribution.** For a first-party file with a source map, `attribute.ts` maps the unused ranges to source modules: a
   project file, or a package with its version. A package name or version that does not look like a plain npm one is not
   trusted. A third-party script gets no source map, and its findings are per vendor.
4. **Minify.** `minify.ts` first applies a cheap filter: an average line under 100 characters, over 20% whitespace, or over
   2% block comments. It then removes comments and whitespace and measures the share that goes. This is the strip share. A
   file of at least 5 KB with a strip share of at least 20% is reported.

   For JavaScript the saved share is
   `min(0.60, 1.31 x strip share)`. The multiplier was fitted on 23 files minified with esbuild. CSS keeps the strip share.
   Both numbers are labelled `(est.)`.

**The findings** (`findings.ts`):

- **Unused code per file**: 30% or more of the file is unused. The saving is that share of the transfer bytes. A CSS or
  minify saving under 1 KB or under 5% of the file is dropped.
- **Framework runtime**: when the unused bytes are all framework code (React, Next.js, Astro, Svelte, Vue, Nuxt or a bundler
  runtime), the file is labelled and saves nothing.
- **Duplicates** (`duplicates.ts`): a package at two versions on one page, or one module in two chunks. The saving is every
  copy but the largest.
- **Polyfills** (`polyfills.ts`): known polyfill modules in a source map, and whole polyfill files. The scan's own browser
  runs every feature they fill.
- **Prefetched route code**: a JavaScript file that the served HTML does not name, that ran at most 2% on every view, and
  that was requested after the load event. It is listed apart and has no saving. The same file requested before the load
  event is a waste finding with its saving.
- **Vendors** (`vendors.ts`): third-party scripts grouped by registrable domain, with the bytes per view and the used share.

**The run-level part** (`run-level.ts`) runs once after all pages, because it compares them:

- **Did not run during load.** `src/routes.ts` groups the pages into route types. A module is flagged when every page of its
  route type loads it and at most 1% of its bytes run on each of them. The rule needs at least 2 pages of the type and
  coverage that includes the scroll pass.
- **Loaded everywhere, used on almost none.** A file or vendor that every scanned page loads, with under 5% used on each.
  It needs at least 2 pages.
- **Mixed chunks.** With a local Next.js build, `next-modules.ts` reads the client manifests in `.next/server/app` as text.
  The check looks at a chunk that at least 3 scanned pages load, and at least 80% of them. It flags the chunk when the
  chunk holds two kinds of module: one that 80% or more of the routes list, and one that 20% or fewer list.

A JavaScript or CSS line never claims bytes that a loading finding already holds, such as an embed loader or an unused
preload. On a dev server page the minify lines are dropped, and build code such as an HMR client is not judged. In `audit`
and `check` with a project root, `locate-imports.ts` adds the `file:line` of the first static import of a module that did
not run. See [JavaScript and CSS](./javascript-and-css).

### Video and animated images

Source: `src/animated.ts`, `src/video-analysis.ts`, `src/media-model.ts`, `src/media-phase.ts`, `src/media-encode.ts`,
`src/ffmpeg.ts`.

**Detection.** `src/animated.ts` reads the container structure of the image bytes the scan already has: the GIF blocks, the
WebP chunks and the APNG chunks. It decodes no pixel. So the scan can tell an animated file from a still one with no
decoder. A single-frame GIF stays in the image pipeline.

**The cheap levers** (`video-analysis.ts`, no ffmpeg). Each self-hosted `<video>` gets a record with these parts:

- **Bytes per view**, by the rules in `media-model.ts`. An autoplay video counts its full file. `preload="auto"` and the
  default count the bytes the scan saw, labelled browser-dependent. `metadata` and `none` count 0. A video that is not
  visible counts 0. The figure is taken at each viewport and averaged.
- **Bytes per play**: the full file. A Range probe (a `HEAD` and a `bytes=0-0` request) gives the length, 8 URLs at a time.
- **Widths.** Each viewport needs `ceil(box width x DPR)` pixels, snapped up to one of twelve buckets from 320 to 3840 and
  never above the source width. `clusterVideoWidths` then keeps at most `--max-video-widths` widths (default 2). A browser
  picks a `<source>` by CSS viewport width, so the function sorts the viewports by CSS width and tries every way to cut
  them into ranges. Each range gets its largest need. The cut with the smallest sum of widths wins.
- **The audio track of a muted video**, the `preload` value and the poster. A fetched poster joins the page's images and
  goes through the image pipeline.

**The media phase** (`media-phase.ts`) runs once, after every page is measured. It ranks the animated images and videos of
all pages by their per-view bytes, heaviest first, and encodes up to `--media-budget` of them (default 20). The rest keep
their cheap hints and are marked `over --media-budget`. A video that no viewport shows on load is not encoded.

For each asset the phase does these steps:

1. **Read.** A video on a server with Range support is sampled through the proxy by seeking. A server without Range gets
   one full download, up to 50 MB. A larger file is not read. An animated image is written to a work folder. ffmpeg cannot
   read an animated WebP, so `src/webp-animation.ts` decodes its frames in process. A frame over 40 megapixels is refused.
2. **Sample.** `sampleOffsets` picks 2-second clips. A file of up to 6 seconds gets one clip in the centre. A longer file
   gets three, around 1/6, 1/2 and 5/6 of its length. ffmpeg cuts each clip as lossless FFV1, so every candidate has the
   same reference.
3. **Jobs.** A video gets AV1 at each kept width, and H.264 at each width unless the served file is already H.264 at that
   width. An animated image gets animated AVIF and animated WebP, and AV1 too when it is an `<img>`.
4. **Search.** `media-encode.ts` bisects the quality of each job. AV1 and animated AVIF search CRF 20 to 55 in at most 5
   encodes, and start at CRF 40. H.264 searches CRF 18 to 35 in 4 encodes. Animated WebP searches quality 40 to 90 in 4
   encodes. The search keeps the lowest-bytes quality that passes both bars.

   The encoders are SVT-AV1 (`libsvtav1`, preset 10), or `libaom-av1` when the ffmpeg build has no SVT-AV1, then `libx264`
   at `veryfast` and `libwebp_anim`.
5. **Score.** `libvmaf` compares each encoded clip with the lossless clip at the display size and scores every second frame.
   The candidate needs VMAF 93 (`--video-bar`). The still-frame guard takes the two stillest frames of each clip and scores
   them with SSIMULACRA2. Their 10th percentile, which is the lowest score for up to ten frames, must reach the still bar.
6. **The still bar.** The requested bar is `--video-still-bar` (default 65). A codec cannot score above what it reaches at
   its best quality on this content. So the bar is lowered to that ceiling minus 10 when the ceiling is low, and never below
   20. For a GIF source, the guard frames of the reference and of the candidate get a light blur first (sigma 1). An encoder smooths the dither of a GIF, and
   that is not a loss the encode adds.
7. **Extrapolate.** The bytes of the passing clips are scaled to the full duration. No full-length encode confirms them,
   so every media figure is an estimate.

**The saving.** For a video, `attributeLevers` splits the saving into steps that sum exactly: the audio track first (its
bitrate times the length), then the resolution (the bytes scaled by the pixel ratio), then the re-encode. For an animated
image, the hint lists each candidate that passed with its bytes. A CSS background gets animated AVIF or WebP only.

**Limits.** ffmpeg runs at most 4 processes with 2 threads each. One asset may take 180 seconds, and the whole phase
`--media-time` (default 600 seconds). A failure never throws. It becomes the asset's `notEncoded` reason, such as
`time-limit` or `no-encoder`.

Each job is stored in the result cache. The key holds the asset's identity, the codec, the width, the bars, the scorer
and the versions. Without ffmpeg, every asset keeps its cheap part and the scan prints one note. `--survey`
and `--no-quality` encode nothing.

`--gpu-encode` is experimental and off by default. It encodes with NVENC and divides the bytes by 1.4 to match a CPU encode.
See [Video and animated images](./video-and-gifs).

### Vector art

Source: `src/vector-art.ts`, `src/vector-phase.ts`.

**The cheap check** runs for every still raster of at least 2 KB (PNG, WebP, JPEG, AVIF and static GIF). `flatnessOf`
decodes the image to 256 x 256 px with the nearest kernel and quantises each channel to 5 bits. The image is **flat** when
all four hold:

- The 16 most common colours cover at least 97% of the pixels.
- It has at most 300 colours.
- At most 12% of the neighbouring pixel pairs differ by a small step (1 to 8 levels). Soft shading is made of small steps.
- The image has at most 5 megapixels.

A flat file of 10 KB or more that is not traced gets a line with no byte claim: "looks like vector art".

**The trace** is opt-in: `--checks vector`. The vector phase runs once after all pages. It ranks the flat images of all
pages by bytes per view and traces up to `--svg-budget` of them (default 50), 4 at a time, each URL once:

1. The served bytes become a PNG of at most 1 megapixel, with a long side of at most 1024 px.
2. vtracer traces the PNG with the Poster preset, through `@neplex/vectorizer`. The trace runs in a worker thread, so the
   scan can stop it.
3. A light cleanup removes the whitespace between tags and rounds the path numbers to one decimal.
4. sharp renders the SVG back at the served size. Both images are halved with lanczos3, at most 1 megapixel, and compared
   with SSIMULACRA2 on white. The score is taken at half size because the antialiased edges of a raster are not ground
   truth.
5. The SVG is compressed with brotli at quality 11.

The SVG passes when the score is at least 70 and the brotli size is at least 30% under the served bytes. One image has
2 seconds for the trace and the check. A late result is dropped.

**The number.** The saving is the served bytes per view minus the SVG bytes, averaged over the viewports. An SVG weighs the
same at every pixel density. The record claims the larger of the SVG saving and the raster fix, and the raster fix stays in
the hint as the fallback. A passing SVG is written to `svg/` in the scan folder. The result cache keeps the numbers by
content hash, and not the SVG.

Without `@neplex/vectorizer` the scan prints one note. `--survey` and `--no-quality` trace nothing, because the trace needs
the scorer. See [Vector art](./vector-art).

## What is sampled or capped

ImgTune puts speed before accuracy. A number that comes from a sample is labelled as an estimate.

| step | limit |
| --- | --- |
| quality search | at most 8 images per group, at the reference viewport (`iphone-15`). The rest of the group takes the median ratio |
| small files | a file under 2 KB gets no quality search |
| large files | over 2 megapixels, the resize match is approximate (`≈`) |
| hidden candidates | the first 60 per viewport are read again after a scroll |
| video and animated encodes | the 20 heaviest per run (`--media-budget`), on 2-second clips |
| media time | 180 seconds per asset, 600 seconds per run (`--media-time`) |
| a video on a server with no Range support | read whole up to 50 MB, and not read above that |
| vector traces | the 50 heaviest flat images (`--svg-budget`), 2 seconds each, on an input of at most 1 megapixel |
| heavy resource work | 60 seconds per run (`--resource-time`) |
| resource bodies | a body over 20 MB is not kept |
| compression | a body over 1 MB is encoded on its first 1 MB |
| fonts | WOFF2 is measured up to 256 KB and a subset up to 1 MB. Larger fonts get an estimate |
| SVG | files from 2 KB to 5 MB. Brotli runs at quality 9 above 512 KB |
| Lottie | the 8 largest embedded rasters per animation |
| 3D models | geometry up to 12 MB. A texture over 4 megapixels is estimated from a 2048 px copy |
| audio | a 10-second sample per file |
| JavaScript and CSS coverage | files of 5 KB or more, plus polyfills and third-party scripts |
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
- [Loaded but not shown](./hidden-images), [Loading](./loading) and [Video and animated images](./video-and-gifs).
- [Resources](./resources): the labels and the budget. Each check has its page: [Compression](./compression),
  [Fonts](./fonts), [SVG files](./svg), [Lottie animations](./lottie), [3D models](./3d-models), [Audio](./audio) and
  [Favicons](./favicons).
- [JavaScript and CSS](./javascript-and-css) and [Vector art](./vector-art).
- [Limitations and FAQ](./limitations-and-faq).