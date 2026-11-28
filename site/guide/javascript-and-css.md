# JavaScript and CSS

imgtune measures the scripts and stylesheets a page loads and does not run. It reports the bytes a visitor downloads for code
the scan never used, names the source module the bytes came from when the build ships a source map, and gives the fix. It
does not measure time spent running code (main-thread time, TBT or execution cost): Lighthouse and the performance guide
cover that.

## What is checked

- **Unused code per file.** Chromium's coverage of each script and stylesheet, across every viewport and the scroll pass. A
  byte counts as used if any viewport used it. A file with 30% or more unused is reported, with the saving at its compressed
  size.
- **Did not run during load.** A source module (a file of your project, or a package in `node_modules`) that is loaded on every page of a
  route type and whose code runs on none of them. It needs a source map in the build; in a dev server they are always there.
  The fix is to import it with `dynamic()` or `import()` where it is used.
- **Duplicates.** A package at two versions on one page, or the same module in two chunks. The saving is every copy but the
  largest.
- **Legacy polyfills.** core-js, regenerator-runtime, `@babel/polyfill`, whatwg-fetch, promise-polyfill, Next's
  `polyfills-*.js` chunk, and polyfill.io or cdnjs polyfill files. The hint is to raise the browserslist target: a modern
  browser does not need them.
- **Unminified files.** A JavaScript or CSS file of at least 5 KB that a minifier would shrink by at least 20%. The saving is
  an estimate (see below).
- **Framework runtime.** A file whose unused bytes are all framework code (React, Next.js, Astro, Svelte, Vue, Nuxt or a bundler
  runtime) is labelled "framework runtime: not counted". It saves nothing and is left out of the totals.
- **Third-party scripts by vendor.** The bytes per view of each vendor, the pages it loads on, and its used share. Named vendors
  include Google Tag Manager, Google Analytics, Meta Pixel, Hotjar, Intercom, HubSpot, Segment, X widgets, YouTube, Vimeo,
  Google Maps, Stripe, reCAPTCHA, Cloudflare Insights, TikTok and LinkedIn. The fix is to load the vendor on interaction, or
  only on the pages that use it. Third-party findings are labelled "ask the vendor".
- **Loaded everywhere, used on almost none.** A file or vendor that every scanned page loads, with under 5% of it used on each.
  The fix is to remove it or load it only where it is used.

## Reading the numbers

- **Bytes are transfer bytes.** The unused share of a file is applied to what the page downloaded, so a file served
  compressed is counted at its compressed size.
- **Coverage is a lower bound on use.** Code that runs only after an interaction (a menu, a form, a modal) looks unused. So a
  module is called "did not run during load" only when no page of its route type runs it, after the scroll pass, and the finding says
  "loaded on page load and not run during the scan; check whether it is needed before interaction". A boundary byte of a
  neighbouring line does not count as code that runs: a module with at most 1% of its bytes used still counts as did not run during load.
- **The unminified saving is an estimate.** imgtune removes comments and collapses whitespace to measure a minified size. A real
  minifier also renames and drops code, so the real saving is larger. The finding is labelled "(est.)". A JavaScript line says it is calibrated. A CSS line gives the strip share, because CSS is not calibrated.
- **Source maps.** Without a source map, a finding is per file ("no source map: attribution per file only"). Module names need
  the map. A third-party script gets no source map: its findings are per vendor.

## Where each finding points

- A file finding names the file, with the percentage of it that the page uses. The fix is to split it or lazy-load the part
  that is not used.
- A module that did not run during load names its module and package, and in an `audit` or `check` run with a project root (`--root`, or a folder
  with `package.json` or `.git` above the scan) it gets the `file:line` of its first static import. Scan and run do not
  locate imports.
- Duplicates and polyfills name the package, its versions, or the polyfill, with the fix line.

## Prefetched code, module names and mixed chunks

**Prefetched route code.** Next.js and similar frameworks download the code for linked pages after the first render, at low priority.
The page never runs that code. imgtune marks a JavaScript file as prefetched when the markup does not name it, the page ran at most
2% of it on every view, and the file was requested after the page's load event. A prefetched file has no saving. It is listed apart,
with the total. The fix says prefetching is normal. Turn it off only for links people rarely click. In Next.js, use `<Link prefetch={false}>`.

**Code loaded during page load.** A file that the page's own scripts request before the load event, and that the page never runs, is
a waste finding with its saving. The fix says to find what imports it and load it only when it is shown. Without the request times
or the load time (an old scan or a light read), a file is marked as prefetched, and with no requested data at all no file is marked.

**Module names without a source map.** Many sites ship no source maps, so a chunk shows only a hash file name. Run `audit` or `check` on
your own app with a project root. If the root holds a Next.js build in `.next`, imgtune reads the client manifests in
`.next/server/app`. It then names the project files and packages each chunk holds, up to eight. imgtune reads the manifests as text.
It never runs them. A chunk with a source map keeps the names from its source map.

**Mixed chunks.** A chunk that the markup loads up front can hold code that almost every route uses and code that only a few routes
use. If the pages barely use the chunk, every page downloads both. imgtune flags such a chunk. The route counts come from the client
manifests, so imgtune sees only modules that a manifest lists ("use client" files that a server component imports). A plain module
that a client component imports has no manifest entry, so imgtune cannot name it or flag it. The fix names both modules and says to
import the rarely used one only where it is used. The bundler can then split the chunk. The saving stays the unused bytes.

## Flags and options

- `--no-resources` turns this check off with the other resource checks.
- `--resource-time` bounds the heavy work (attribution and the minify check) across the run, as for the other resource checks.
- On browsers other than Chromium the coverage is not available, so the check is skipped.

## Limits

- Coverage runs on Chromium only.
- The render-blocking CSS check (unused CSS at first paint, with the "inline the critical CSS" hint) is not in 0.4.
- A page's coverage covers the viewports and the scroll pass of the scan. Code behind a login or a flow the scan does not walk
  shows as unused.
- Coverage is read in the same page loads as the rest of the scan: there are no extra navigations.

See [Resources](/guide/resources) for the labels and the totals, and [Output JSON](/reference/output-json) for the fields.
