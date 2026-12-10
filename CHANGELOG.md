# Changelog

## Unreleased

- A quality re-encode that gains under 5% of the served bytes per view, or under 2 KB per view, is no longer claimed. The file is marked `keep as is: already well compressed`, and its sizes and resize savings stay.
- A JPEG or PNG whose measured AVIF gain is under 5% keeps its format and gets the same keep line. The AVIF advice is dropped.
- The page summary counts the kept images: `N image(s) already well compressed, kept as is`.
- A JPEG or PNG hint with an AVIF target names the AVIF quality on the format line and on the make-it line, as in `format jpeg -> avif at quality N`. Estimates cached before this version are measured again once. Their hints get the target then.

## 0.4.2 (2026-11-30)

- The README, the agent skill and the package keywords describe imgtune as a page weight audit. Images are one check among many. No code changes.

## 0.4.1 (2026-11-29)

- The diff check no longer counts drift-prone resource changes (third-party, dev-server, font and JS/CSS group findings) as added, grew or fixed unless the PR touches their file. It reports how many it ignored. `--keep-drift` turns this off.
- A site-wide change (a shared layout, `package.json`, global CSS) diffs a sample of the URL list when there is a base. The sample is the URLs the sampled check would scan, capped at `--max-pages`. Before, such a PR was never compared with the base.
- `run` captures resources (JavaScript, CSS, fonts, favicons) in the survey on a sample of each route type. It does not capture them on every page. `--resource-sample <N>` sets the sample size (default 3, 0 for none). The deep pages keep their resources. A survey page without resources says so. The summary's survey line gives the number of pages that had them.
- `run` measures the outlier pages a second time. If a page's image bytes differ by more than 20% between the two loads, the page is marked `variesBetweenLoads` in its survey JSON and in `run.json`. Marked pages are left out of the site mean and the route-type ranking. `--no-recheck` turns the second measurement off.
- Route code that the framework prefetches is labelled "prefetched route code". It is not counted as a saving. The text and Markdown output list these files in their own group, with the total. A file the page's own scripts load during page load, but never run, is a normal waste finding with its saving. A file requested after the load event is prefetched.
- A chunk without a source map gets its module names from a local Next.js build (`.next`). This needs the project folder: `scan --root <dir>`, `run --dev` or `run --root`, and `audit` or `check` with a project root. A chunk is named only when the build has that chunk file.
- A chunk that the markup loads up front can hold code that almost every route uses and code that only a few routes use. When the pages barely use such a chunk, imgtune flags it as "bundles A with B". The route counts come from the client-reference manifests of the Next.js build, so this check needs the project folder.
- The run summary still lists call sites with LCP images first. An LCP row is marked, and the list title says so when a shown row is an LCP image. Rows that save 0.0 KB are left out when another row saves. If no row saves, one line says "call sites: no saving found".
- Without `--dev`, no call site is located, so rows no longer repeat "not located: no source found". One line under the block says to re-run with `--dev` to find the file and line of each call site.
- The vector line prints only when an image was traced to a smaller SVG.
- The videos block leaves out a page whose video KB per view, KB per play and saveable are all 0.
- `hints --format json` call sites carry `lcp: true` when the call site holds the LCP image. The key is absent otherwise.
- If the images give fewer than two deep pages, `run` and `check` also deep-scan the route type that has no images and the most pages. The JS check then has two pages to compare. The deep-pick line says which type was picked for the JS check.
- The prefetch and preload checks resolve the URLs in the served HTML against its `<base href>` and the final URL after redirects. Before, they used the requested URL. Script preloads in the Link header of the response count as served scripts.
- Before, a page that kept navigating after load failed after four reads that a navigation cut off. Now imgtune waits until the navigations stop for 1.5 s and then takes one more quick read before it gives up.

## 0.4.0 (2026-11-16)

- A colour-scheme copy (an image hidden in the light scheme and shown in the dark one by the system setting) is loaded and kept as a record with
  its bytes, not skipped. Its hint says it is shown only in the other colour scheme and, for a system-setting copy, how to serve both through
  `<picture media="(prefers-color-scheme: dark)">`; the hint never says "remove". A system copy counts in the hidden totals; a class-toggle copy
  (dark:/light: classes) is kept as informational and left out of the totals.

- The colour-scheme check needs a second light read: a hidden element shown in the dark read and hidden again in the light read is a copy. An
  element shown in the second light read too was a timing state (a crossfade or carousel slide that moved between reads): it is flagged
  unstable ("not verified") rather than read as a colour-scheme copy (a hero crossfade, its poster copies).

- A srcset image whose candidate file cannot be read (not fetched, or a replay miss) keeps a local resize estimate to the candidate's width, marked
  approx and booked as a resize, not a quality claim. Before, its saving was a silent zero with no note (seen in 16 cases, for example <picture> sources). The record notes why.

- A vector (SVG) background layer keeps its file: the record names the file's src and its bytes, skipped as a vector. It had an empty src and no
  bytes. The record id now follows the URL, so the layer's id changes with it.

- A clipped element that loading="lazy" does not defer is "render on demand", not "lazy". A slide or marquee logo in a transform track inside an overflow:hidden box (not a scroll container) saved 0 bytes with
  loading="lazy". The scan now records the box that clips the element; an element already loading="lazy" that still loaded is render on demand
  too. Lazy stays for what lazy defers: below the vertical band, or past the horizontal band of a scroll container. The text names a carousel
  only when the clipping box is one. A video gets its own render-on-demand line. Scan JSON from before this change keeps its actions.

- The page's loaded-but-not-shown total is the sum of its items' bytes. A file is downloaded once per viewport, so the
  bytes are attributed per viewport to the first item that hides the file there; a repeated item says "the same file as <id>".

- A CSS finding of an inline <style> block carries its own key (<page>#inline-style-<n>) and the title says "inline <style> n", not the
  page's last path segment. An external stylesheet keeps its URL.

- The Astro densities advice names the width attribute as the base when it differs from the rendered CSS size: densities are relative to
  width. Set width to the rendered size, then densities={[1, 2, 3]}.

- A URL that already carries the proposed width and format is applied: no resize is listed or counted.

- The SVG compression row names the optimised file it counts, and its expected line is computed from that size. The
  two SVG rows still add up: 34,673 (the svg line) + 14,961 (the optimised file's brotli) = 54,407 - 4,773.

- The resize line names dpr only when the URL has a dpr parameter.

- A font with no file name in its URL (a third-party kit) is named by its @font-face family, not "font font".

- The summary.md resource line carries its saving with the basis and the estimate label: "saves 3 KB/view (est.)".

- Every favicon fix names the command that writes its file, from the source as the page serves it: a PNG, JPEG or WebP is a pinned
  `npx sharp-cli@6.1.0` resize; an ICO is exported by magick at its own size (PNG32) and resized by sharp-cli; an SVG that wraps a bitmap
  is extracted by a node one-liner and resized; a vector SVG names svgo (with its measured size) and a 32 px PNG. The estimate runs the same
  settings in process (PNG compression 9, cover), so the printed size is the file the command writes.

- A below-need hint says how to get more pixels without a larger rendered size: Astro `<Image>`/`<Picture>` adds `densities` and keeps
  `width`; next/image pass a larger `sizes` or let the loader pick from `deviceSizes`, keeping `width` and `height`; a plain `<img>` adds 2x and
  3x srcset files and keeps the `width` attribute. Before, "raise the requested width" changed the rendered size on Astro.

- A sizes proposal is printed for a listing card that also has a resize width. Before, the width suppressed the "sizes X -> Y" line, so the
  readable hints dropped a change that hints.json carried.

- Growth of a below-need image is the bytes of a wider real file the page offers, and nothing else. The growth candidate is the smallest
  candidate covering the wanted width, or the largest when none does; its measured bytes are counted when it is wider than the file
  served. Below need with no wider real file, a larger variant is an estimate, counted (labelled est.) only when the hint proposes a concrete
  larger file: the source is larger than the file served, or the source is unknown and the URL takes a width on request. When the source
  is the limit, or the URL cannot be resized, the estimate is shown in the hint ("would add about X, est., not counted") and not summed. Before, that estimate was counted: one site's 15 rows predicted 527 KB against
  43 KB measured, and the page sharpness read 347 and 233 KiB where the real figures were 12 and 30 KiB.
- A diff check of an app in a monorepo sub-folder (docs/, apps/web) picks its pages. The dev-server index names the app's
  files relative to the app, while git names changed files relative to the repository, so every changed file was "unmapped (no
  page)" and 0 pages were picked (one real PR: 0 pages, now 9). The index records its app folder (`root`), an index
  written before that is mapped by the folder its names fit, and the changed files, routes, import graph and public/ assets are
  compared in the repository's paths. `--changed-files` takes a list or a diff with repository paths or app-relative paths. A
  changed file outside the app folder that reaches no page is listed as "outside the app folder". `--index auto` also looks at the
  repository top when run from the app folder, and the other way round.

- A response with no Content-Encoding whose wire size is unknown (zero or cached) is "unknown", so an SVG from it is saved on the brotli basis, not the raw one.

- A font row with no saving says "not judged" when its use could not be judged, and "used" only when it was.

- In a diff check, a resource row with no saving claims no bytes: a new one is not "added" at its full size, and it cannot grow.

- A CSS minify line says it is the strip share (CSS is not calibrated). Only the JavaScript line says "calibrated".

- A page that links only an apple-touch or mask icon still has /favicon.ico fetched and measured, as browsers fetch it. A mask icon is never fetched.

- An SVG favicon is a bitmap wrapper only when it has one embedded image and no drawing element. A vector logo with a small texture is not re-encoded as the texture.

- An SVG's render is checked when either basis (raw or brotli) passes the saving bar, so an uncompressed SVG with a large raw saving is no longer dropped silently.

- The minify and SVG-measure caches are keyed by a formula version, so a verdict stored under an older formula is not read back.

- A dev-server page no longer loses its unused-JavaScript saving to a minify share it never reports: the minify claim is made only when its line is emitted.

- A Safari mask-icon is not a favicon (it is not measured), and an SVG favicon's saving that is sent compressed is labelled brotli.

- Fonts. Every fetched font file is a row:
  a used file with no saving is listed with 0 saved (before it was left out, and a row missing from a scan reads as a removed file).
  A file is used if any face mapped to its URL is used, so one variable file that serves several weights is not "not used" on
  the strength of one weight. A face the browser loaded at a view uses the file there, so a preload is not moved to other viewports
  for a file the stylesheet also fetches at them. A family name from a broken name table (a control byte, no letter or digit) is no
  family.

- A third-party file's minify line asks the vendor. Its title already said "third-party (ask the vendor)",
  but the action was "enable minification for X", a change to this repo. It now reads "ask the vendor to serve X minified (a third-party
  file: no change in this repo)". The file was checked: the Sandpack bundle is an unminified development build (comments and
  indentation, 24% strip), so the finding stands.

- Favicons measure the icon the page links. The fixed
  /favicon.ico is measured only when the page links no favicon. A linked icon under the bar is a row with no saving, so the after scan
  shows the new file (it was missing, and a removed file reads as -100%). The ICO export writes the frame at the size the estimate
  assumes (`magick ... -resize 32x32`, it wrote 48 px). An SVG that only wraps a bitmap is re-encoded as that bitmap, with no SVGO hint.

- An SVG's saving follows what the server sends. A file sent uncompressed (no content-encoding) saves
  its raw bytes: a dropdown SVG on one site is 54 KB raw and the optimised file 20 KB, so the finding now predicts 34.7 KB, not the 10.3 KB
  brotli figure that the after scan measured as 34.7 KB. A compressed response keeps the brotli basis. The uncompressed file stays in
  the compression group at its optimised size (raw after minus brotli after), so the SVG line and that compression share add up to
  raw before minus brotli after, with no byte counted twice.

- Resource totals are site-wide on the image totals' basis. The site line was the
  sum of every page's rows, so a file that each page loads was counted once per page ("saves ~6 KB/view" for a 3 KB chunk on two
  pages). It is now the mean over the pages of each page's per-view total, a page with no finding counting 0, as the image
  totals are the mean over pages. A favicon stays once per site, and each listed finding appears once.

- Minify estimate calibrated on held-out files. The saving was the share that comments
  and whitespace take, about a fifth of what a minifier saved on the measured bundles. A JavaScript file's saved share is now
  min(60%, 1.31 x strip share), fitted on 23 held-out files outside the calibration set that the report gate would report, on
  brotli-compressed transfer (the basis it is applied to). Median error 12% per file, 80th percentile 40%. Out of sample, two of the bundles are under-predicted by about 30%, so a real app bundle can save more than the estimate. Read it as an estimate, roughly
  +-12% typically and 30 to 40% off for a bundle like those. CSS keeps the strip share. The minify line takes its share of the whole
  transfer, and the unused line takes its share of the rest, so the two add up to at most the file. The report gate reads the raw
  strip share, so no new file is reported.
- A sizes hint's file:line is the file that writes the sizes attribute. The text search matched the image's URL first, which in one project is the page that passes the image into a component, so the hero and content sizes hints named `about.astro` and
  `index.astro`. When the sizes value occurs on exactly one source line, that line is the location. A value
  written on more than one line, or too short to name one (`100vw`), falls back to the URL as before.
- The width a URL-parameter make-it names (`w=`) is the largest need over the viewports, not the reference viewport's. A URL with a
  height (`h=`, for a crop) gets its height scaled in proportion, so the crop keeps its ratio.

- The lazy band is measured on both axes. A clipped element is inside it only when it is within the band of the viewport
  vertically and of its nearest scroll or clip box horizontally (Chrome 121+ applies the lazy threshold to horizontal scroll
  containers). A scroll container (overflow auto or scroll) now clips what lies past its box, as overflow hidden does, so a
  scroll-snap carousel's slides are hidden copies. Inside an overflow hidden box the advice is hedged ("lazy may not defer it there;
  rendering it on demand does"); inside a scroll container it is categorical.

- A below-need image says the source is the limit whether or not it has a srcset: the record carries the source's width (`sourcePx`).
  Before, only a srcset record had it, so an original whose 144 px file was needed at 432 px still got "add a larger variant".

- The sharpness growth of an estimated upscale is capped at the source's width when it is known, and at three times the served width
  when it is not. Every growth that was not measured is marked "est." in the hints, the check report, the summary table, the
  comment and the JSON (`sharpnessGrowthApprox`). The per-image rows of a plain image without a srcset carry the same growth as its
  record, so the rows add up to the viewport figure.

- A sizes hint's file:line can be the file that writes the sizes attribute. The text search tries the image's URL, asset or
  rendition first. The sizes value breaks a tie among those lines (narrowed by the owner files and the alt text, data files never
  returned), or finds the line when the URL finds nothing. A URL with one line keeps that line, so the page that passes the image into a component is not
  changed when the URL is unique. The hint names the sizes attribute as the match.

- A URL that takes a width parameter gets a make-it line that names the width too. An Unsplash avatar served at `w=64&dpr=2` for a
  75 device px need got "change the URL's parameters to fm=avif" and no w, and with the format already avif no line at all. The line now names `w=<device width>` (and `fm=` when the format changes). The format row's estimate
  (3 to 5 times the measured saving) is a resize the applied change did not make: the saving is booked as resize plus format,
  and the measured change was the format alone. The line now asks for both, so the next validation can measure both.

- A saving under 1 KB is printed in bytes: "saves 154 B/view", not "saves 0 KB/view". Whole KB above 1 KB, as before.
- A loaded-but-not-shown copy with no counted saving or sharpness says "no saving counted: N KB/view loaded but not shown", not
  "saves 0 KB/view, +0 KB sharpness" (the clipped avatars were listed with a zero saving). The copy stays in the list:
  its bytes are a finding, and the owner decides whether the copy is needed.

- A below-need image whose source is its largest file is not told to "add a larger variant". The variants stop at the source's own
  width, so such a hint now says the source is the limit (no larger variant can be made, a larger source is the only fix). Before, one docs site's avatars (84 px source, 168 px needed at DPR 3) said "add a larger variant" while their make-it lines resized to
  60 and 84 px, and another site's hero said the same of a 1080 px original. Where the source is larger than the largest file,
  the advice keeps the larger variant, now capped "up to the source's N px".

- An applied sizes change is not listed as a pending change. The page's own sizes (on the `<img>`, or on the `<picture>`'s `<source>`
  that holds the served file when the img has none) are read as the current sizes, so a proposal the page already has gives no "sizes X -> X" line and no
  saving. Before, the after scan listed the applied sizes again on four pages (two with a `<picture>` source), and a fifth kept a no-op sizes line.

- A clipped image inside the vertical lazy band is "render on demand", never "add loading=lazy". A carousel slide or marquee item
  clipped sideways (carousels on four sites) gave the action "lazy" with the sideways text beside
  it, so the agent got both. loading="lazy" loads an element within about 1250 px of the viewport at once, so it defers nothing
  there. The scan now records whether a hidden element's box is inside that band at the snapshot (`inBand`, LAZY_BAND_PX); an
  element clipped inside the band is "render on demand" (a new hidden action, counted as "render on demand N" in the summary line).
  An element outside the band keeps "lazy". Before, an already-lazy clipped image inside the band got the "add lazy again" advice.

- A theme logo is not "remove it". A colour-scheme copy whose display class is any `hidden` variant (`light:sl-hidden` on Starlight's
  dark logo, `dark:tw-hidden`) is a pair, and so is a `-visible` switch whose mode is known (react-dev's `uwu-visible` logo, shown
  only while <html> carries the `uwu` mode class; a `theme-*` class or a class on <html>/<body>). `overflow-visible`, `is-visible` and
  the breakpoint twins are not switches, and `dark:overflow-hidden` is not a display variant. Before, the scan ran in light mode and could not flip those classes, so the logo got the
  "never shown on load: remove it" advice. The pair check is unchanged for breakpoint twins
  (`mobile-hidden`), which still get the responsive-twin advice.

- A fix that makes an image wider adds bytes, and its prediction now says so. An undersized image (a larger candidate exists and the
  browser picked one below 0.9 x its need), a below-need image (the largest file the page offers is below 0.9 x the wanted width),
  or a plain image whose proposed variant is wider than its file is booked as sharpness
  growth, not as a saving. The growth of a file that was not measured wider is an estimate (marked "est."). Before, an undersized
  plain image was booked as a saving on the viewports that were not undersized (one docs page: +0.9 KB predicted, +21.4 KB measured),
  and a below-need srcset image was booked as a saving (another page: +0.6 to +1.4 KB predicted, 5 to 13 KB added).

- `scan --locate-only` finds the source of an image the dev build cannot name, by a search of the project text. Before, an Astro,
  Django or Wagtail page, a Vue page without component data, or an imported asset on a bundler gave no file:line at all (0 of the flagged images on four test apps). A flagged image with no file after the join is
  now searched for in the project: by its URL (the query taken out), by the name of the asset its bundler built (Astro, Vite, Next), or
  by its Wagtail rendition. A match is kept only when exactly one line is left after the element's Vue component files and its alt text
  narrow the candidates; two matches, or a walk cut short by a time or count cap, locate nothing. A file over 2 MB is skipped and
  named. The search indexes the sources once per run and stops at its 15 s bound, saying so. Markdown, JSON and style files count
  toward ambiguity but never give the locate; a hit in a test, a story, a comment or outside the owner files is a text match. Every
  text match is unverified and the hint says "located by text search". The search skips node_modules, dist, build and the framework
  output folders. The "joined, no file" reason counts only what the text search did not locate; a text-located image whose dev element
  did not join keeps its join reason as "located by text, not joined".

- Programmatic engine API: `imgtune/engine` (createEngine, scanPage) for running scans in-process with a shared browser,
  progress events and abort.
- License: stays MIT.
- A tracking beacon is not a page image. An element drawn at 2 by 2 CSS pixels or less whose file is a 2 by 2 pixel image, has no body, or was never fetched (an ad tag's pixel) is left out of the image list, the findings, the totals and the page's image URL set hash. Before, such a pixel could be reported as an image and made a page look like a different page on the next run.
- A navigation that a replayed redirect aborts (a redirect that lands on a 204, `ERR_ABORTED`) no longer ends the run. The
  page it belongs to has its own result. Any other internal unhandled rejection is printed, the run goes on, and the exit code
  is 1.
- The family finding of a font ("N static faces could be one variable font") has an id keyed on the family name. Before, it
  took the id of whichever file arrived first, so two viewports that loaded the faces in another order gave two findings.
- An LCP image the served page preloads (a `<link rel=preload as=image>`, its href or a srcset candidate) is not reported as
  "has no priority". The check read the preloads of the live page only, which missed some of them.
- A third-party script with no saving left once the lines of its own files and the loading lines are counted is no finding.
  It is not listed in the findings, the hints or the totals, and no output lists it now. Before, such a vendor was listed with
  0 KB saving.
- An inline `<script>` (no `src`) is reported under the same floor as an inline stylesheet: a saving under 1 KB, or under 5%
  of its transfer bytes, is no finding. Before, a row another line had claimed down to 0 KB stayed in the list.
- A scan no longer grows the heap with every source map a page loads. A parsed map kept its segments as nested arrays (about 40 bytes of
  heap per segment), and a scan keeps up to 64 of them (512 with `--index`), so a site with large bundles reached the
  "heap out of memory" limit within a few pages. The segments are now in typed arrays (about 33 bytes each, outside the heap).
  On a synthetic 15-page site with large bundles and maps (`--index`), the heap after each page went from 0.7 GB to 2.0 GB
  in the survey and now stays at 0.18 to 0.25 GB over all 15 pages of the survey and the deep pass. The findings are unchanged.

- `imgtune index` writes nothing into the scanned app's `.imgtune/cache`. Its result cache, its asset digests and its per-page scan output go under the index folder: the folder of `--out-index`, else `.imgtune/index/` in the working directory (`cache/` and `scan/<timestamp>/`). `check` and `audit` keep their cache in `.imgtune/cache`.
- Dev-server index (beta, `imgtune index`). Run it against a dev server (`next dev`, `astro dev`, `vite`) on the repository, and it
  writes `.imgtune/index/<commit>.json`: for each page, the project files that render its elements (React and Next.js owners,
  Server Components included; Astro, Vue and Svelte dev attributes), the project files of the chunks it loaded (their source
  maps), and its assets (matched to repository files by sha256). The scan uses all six viewports and skips the quality search
  and the encodes. A production build has no owner source, so its index holds the chunk and asset files only.
- `check --index` and `audit --index` (a bare flag on a full run) write the same index from their deep pages.
- The diff check reads the index: `--index auto` (the default of a `--since` run) takes the base commit's index, or its nearest
  ancestor's (at most 50 commits back), and adds the files changed since that ancestor to the change. `--index <file>` names one.
  Without an index the report says "no index". A changed file a page loads through the index is picked with the reason
  "indexed file <path>".
- Next.js Server Components resolve to project files in `next dev`: their owner frames name the server chunk, and its map comes
  from the dev server's `/__nextjs_source-map` endpoint (a local target, files inside the project only). The `locate` path
  gets this too. Before, a Server Component printed its name and no file.
- `projectPath` decodes the percent-encoded names of `file:` sources (a Next route folder such as `[store]` was dropped).
- Source maps are keyed without the query and hash of a chunk URL (`app.js?v=2` read `app.js?v=2.map`, now `app.js.map`).

- Diff checks (beta): `check` and `audit` take `--since <ref>` or `--changed-files <file|->` and scan only the pages the change can
  affect. The pages come from the import graph (a changed component reaches the routes that render it), the route files and
  their layouts, the public/ assets they load, and a URL list. A global stylesheet under a root layout, or a file in 90% of the
  indexed pages, is site-wide, and the whole list is then checked by sample.
- The diff's report leads with one line: "This change: +X KB per view on N pages (added A, grew G), fixed F KB". Added and grew
  findings come first, then fixed and touched. In a PR comment the touched findings are collapsed. The run.json has a `diff`
  object (see output-json.md).
- Base results for a diff: `--base-scan <dir>` reads an earlier check or audit folder (refused on another imgtune version or
  other scan settings); `--base-url <url>` scans the same pages on another origin.
- `--max-pages <N>` (1 to 500, default 30) caps the picked pages; `--fail-on-added <KB>` exits 3 when the added and grew bytes
  per view are over the value; `--diff-ignore <glob,...>` adds to the default ignore list.
- `imgtune pages` prints the pick (pages with reasons, site-wide, unmapped, capped) without scanning, in text or JSON.
  `imgtune hints --diff <run dir>` prints the added, grew and touched hints of a diff check.
- Asset references: a public/ file a page loads is traced to the pages that load it, through the base scan or, without a base,
  through every text file that names its path (binary files are not read).
- "Loaded on all N pages" (first-party files and vendors) is judged only on a run with at least two scanned pages in all, across route types. A single-page run never says "all 1 pages".
- JS "never runs" is now "did not run during load", a lead (out of the headline totals). A module any page ran (at more than 1%) is not claimed, whatever its route type. Load-time coverage cannot see code that runs on an interaction, so the hint says to check first that nothing needs it before interaction.
- JS "did not run during load" is judged only when its route type has at least 2 scanned pages. A route type with one page gets one line, `not judged: <route type> has 1 scanned page (needs 2)`, and no finding.
- On a dev server (its scripts include the Vite client, React Refresh, or the Next dev HMR and overlay), build and tooling code (dev runtimes, HMR clients, bundler runtimes) gets no "did not run during load" finding. The run prints one note, `dev-server build code not judged; scan a production build`. A production build keeps the finding.
- A CSS or minify row, including an inline block of the page, is judged again after another line claims its bytes. Cut below the floor (1 KB or 5%), it is no finding. Cut and kept, its title states the saving it keeps.
- A preload whose response is 4xx or 5xx gets its own line, `preload of <file> fails (<status>): remove it`, with the error body's transfer bytes and no saving. It is never reported as an unused preload.
- A vendor row says it counts its scripts ("N KB per view of scripts"). Its iframes are the embed row's, which claims them with the loader, so the two do not add up to the same figure and are not double counted.
- On a replay (`IMGTUNE_REPLAY_HAR`), a resource's transfer size is the wire size recorded in the HAR (`bodySize`, else the decoded size of an unencoded response, else `_transferSize`), not the decoded body the replay serves. Replay byte claims that use transfer size now match live ones.
- An unused preload is judged only when the served page declares it: a `<link rel=preload>` or `modulepreload` element, or a `Link:` header entry, compared by its resolved, decoded URL without the fragment. A file name that only appears in another attribute (an image `srcset` such as `/_next/image?url=…`) no longer counts as declared.
- An unused preload is judged only when the served HTML or its `Link:` header names it. A preload that a script inserted at runtime is not judged, and the page gets one line, `N runtime preloads not judged`.
- An LCP CSS background whose URL the served HTML names (an inline style, an <img>, or a preload) is found with the document, so it gets no "has no priority" finding from its request timing.
- On a replay (`IMGTUNE_REPLAY_HAR`), a video preload finding says "bytes on load not measured on replay" and claims no bytes: a replayed range returns the whole recorded body.
- A vendor row sums the wire bytes of every script response of the vendor on each page, once per URL. Before, it summed only the scripts with captured coverage, so a vendor with a script that had no captured text was under-counted.
- An embed loader's finding claims the transfer bytes (what crosses the wire) of the loader and its frames, not their decoded sizes. The X loader row claimed 411 KB for 131 KB on the wire.
- A file's finding details label its size as `decodedBytes` (the captured text, decoded); the saving is its unused share of the transfer bytes. The key was `totalBytes`.
- A CSS or minify finding that saves under 1 KB, or under 5% of the file's transfer bytes, is no longer reported (it was a 5-byte stylesheet "0.0 KB" or a 0-byte saving).
- Inline blocks of one page (several `<style>` or `<script>` blocks share the page's URL) get their own finding ids (the URL and the block index). Before, their ids collided, so a row could show one block's title with another block's numbers.
- The diff pick lists a changed file as "unresolved import" only when no picker mapped it, once. A file the index or the import graph maps is no longer listed for an alias import it could not resolve.
- Opt-in checks. `--checks <list>` turns on the checks that are off by default: `audio`, `vector`, or `all` (a comma list,
  case-insensitive). It is accepted by `scan`, `check`, `audit` and `run`, and the composite action takes it as the input
  `checks`. An unknown or empty name is an error that lists the valid names; the scan never runs with fewer checks than asked.
- Audio is opt-in. Without `--checks audio`, each audio file a page loads gets one informational line with its size, and
  no re-encode or lazy-load claim. With the check, the measured analysis runs as before.
- With `--checks audio`, a probed file with no saving gets one informational line, `audio <file>: <KB>, no saving (<reason>)`, instead of nothing.
- Vector trace is opt-in. Without `--checks vector`, a flat image keeps its "looks like vector art" line, with no trace, no
  byte claim and no vectorizer note. `--svg-budget` without `--checks vector` prints a one-line note that it has no effect.
- Video bytes on load are the bytes the browser received. A range response the browser cut short (a metadata preload stops early) was counted at its whole Content-Range span (a video on an about page showed 69 MB). It is now the browser's body count, else the bytes the data events showed, capped at the span.
- LCP names. Each LCP finding and LCP line names the element: a short CSS selector (tag with its id or class), its alt text, the image file name, and file:line when located, e.g. `img.photo (alt "Store front", hero-3f9a.jpg) at components/Hero.tsx:42`. Before, it named the React component, which could be a minified name (`Jfe`).
- The lazy-LCP "for the first N items of the list" count groups a plain HTML list: the LCP image's nearest ancestor (up to four levels) with siblings of the same tag and class list under one parent. N is how many of those siblings are in the first viewport. Before, only a React component or a file line grouped items, so a plain list got no count.
- The scan text prints the vector-art count line ("vector art: N image(s) look like vector art ...") under the scan, as the summary does. Before, the lead was in `imgtune hints` only.
- A vector trace that hits its time limit is reported as "not traced: time limit" on the image, and the summary line counts it (N not traced: time limit). Before, it was silent.
- `--checks vector` with `--no-quality` prints one note, once per command: "--checks vector needs quality scoring; drop --no-quality to trace flat images".
- Third-party compression is one finding per vendor. The uncompressed files of one vendor (its registrable domain, all its
  subdomains) on a page are one line, `third-party (ask the vendor): <vendor> serves <n> uncompressed file(s), <KB>, brotli
  would save ~<KB>`, with the file count in `details.files` and the URLs in `details.urls`. They stay out of the first-party totals, as before.
- A media search cut short by the time limit gives no quality result. When the deadline or a timeout ends a video or GIF
  search, the asset now reports `notEncoded: "time-limit"` with the cheap hints, and never a partial best quality. Before, a
  search cut short after a quality passed kept that quality, so one run could report a cheaper file than a run with more
  time. Such a result is not cached, so a later run with more time searches again.
- The result cache version is 4 (was 3), so entries written before are not read again. The `timeLimited` mark that a
  partial search carried is removed from the results; the cache version bump is what keeps old entries that carry it out.
- The per-asset cap of the media phase is 180 s (was 60 s). A video or GIF that needed more than a minute was cut short, so
  repeated scans of the same page gave different results. With the longer cap they give the same one; the phase time limit
  still caps the total.
- A third-party resource that starts more than 2 s after the page's load event is a lead: its saving is shown but not
  claimed in the totals. A first-party one keeps its claim and is marked `details.late`. The scan's network-idle wait is
  not recorded, so the window is fixed.
- A viewport's instances of a page follow document order. A repeated image URL is still measured at its widest element
  (its slot sets the size advice), ties to the first in document order.
- The page JSON has `imageUrlSetHash`: the sha256 of its sorted, unique image URLs (query included) over all viewports.
  `repeat-diff` flags a page-variant by it when both runs have it.
- `scripts/repeat-diff.mjs <runA> <runB> [--json]` compares two scan folders of the same URLs: the wasted total per page (image
  exact + est., video saveable, resources) in each run, the differences, the pages whose image URLs differ (page-variant), and
  the 90th percentile of the difference. It measures how repeatable a scan is.
- Known limit: the render-blocking CSS check (unused CSS at first paint, with the "inline the critical CSS" hint) is not in 0.4.
  It needs a first-paint coverage snapshot, which the scan does not take yet.
- JavaScript and CSS weight. The scan reads Chromium's JS and CSS coverage of each page (every viewport and the scroll
  pass) and reports the bytes the page downloads and never uses: unused code per file (at 30% or more unused), modules that did not run during load
   (every page of a route type, with the import's `file:line` in audit and check runs with a project root), duplicate
  packages and modules, legacy polyfills, unminified files (at least 5 KB and 20% smaller, an estimate), third-party vendors
  (bytes per view and used share, one line per vendor), and files every page loads and almost none of it uses. The text output
  has a JavaScript and CSS section (the top 10 per page); the JSON has all of them. Guide: `/guide/javascript-and-css`.
- Source maps for the JS findings are read once per chunk URL per run, through the scan's egress and third-party policy, and
  only for first-party scripts.


- A rebuilt script or stylesheet with a new hashed URL and the same content pairs with its base in the diff check, so it is
  not reported as one added and one fixed resource.
- The diff check's site-wide rule (a file in 90% of the indexed pages) needs at least 10 indexed pages.
- A local `--since` run reads the working tree's untracked files that git does not ignore, so an import from a new file is
  followed. Under `CI=true` only tracked files count.
- A JavaScript or CSS file served uncompressed is sized at its gzip size, and the compression line claims the rest, so the same
  bytes are not claimed twice. A compressed file keeps its served size.
- Each byte is claimed once across the JavaScript and CSS lines: a file flagged unused on every page, its minify line and its
  vendor line share one claim.
- A plain error during a media search (not the time limit) is a probe failure, never a partial quality result.

### Upgrading from 0.3

- **License.** imgtune stays MIT. The CLI and its use in CI are unchanged.
- **New commands (beta).** `imgtune pages --since <ref> | --changed-files <file|->` prints the pages a change can affect, with the
  reason of each, without scanning. `imgtune index <origin | --urls-from>` writes the dev-server index a diff check reads.
  `imgtune hints --diff <run dir>` prints the added, grew and touched hints of a diff check.
- **Beta: the diff check.** The diff check is beta in 0.4.0. It finds every page a real PR changed. It can scan extra pages, though, and it can list unrelated changes as added or grown: third-party scripts, dev-server chunks and rotating content. Fixes are planned for 0.4.1.
- **New flags for the diff check** (`check` and `audit`, beta): `--since <ref>`, `--changed-files <file|->`, `--base-scan <dir>`,
  `--base-url <url>`, `--index <file|auto>` (a bare `--index` on a full run writes the index), `--max-pages <N>` (default 30),
  `--fail-on-added <KB>` (exit 3), `--fail-over <pct>` (exit 3 when a deep page's exact + est. share is above the percentage,
  as in `scan`; it combines with `--fail-on-added`) and `--diff-ignore <glob,...>`. `imgtune check --help` and
  `imgtune audit --help` list them.
- **Audio and vector tracing are now opt-in** via `--checks <list>` (`scan`, `check`, `audit`, `run`; the action's input
  `checks`): `audio`, `vector` or `all`. To keep the 0.3 numbers for both, pass `--checks all`, and in CI set `checks: all`.
  An unknown name is an error.
- **Time limit.** A video or GIF search cut short by `--media-time` or by the per-asset cap gives no quality result: the asset
  reports `notEncoded: "time-limit"` with its cheap hints. Before, a search cut short after a quality passed kept that partial
  best, so a run could report a cheaper file than a run with more time.
- **Per-asset cap is 180 s** (was 60 s). A heavy video that needed more than a minute now gets its full search; only a
  pathological file reaches the cap. `--media-time` (default 600 s) still caps the whole media phase.
- **Cache version 4.** Entries written by 0.3 are not read (`CACHE_VERSION` is 4, was 3), so the first 0.4 run re-measures
  every image, video and animated image. `--no-cache` skips the cache entirely.
- **JSON: new `resources` kinds.** `loading` (the page's loading findings), `js` (a script, a module or a package in one) and
  `css` (a stylesheet), alongside the 0.3 kinds. The diff check adds a `diff` object to `run.json`, and each page JSON has
  `imageUrlSetHash`. See the output reference.
- **More findings in the totals.** The loading and JavaScript and CSS findings are resource findings, so they add to the
  resources totals, not to the image totals. Third-party compression is one line per vendor, kept out of the first-party
  totals, as before. `--no-resources` turns all of them off.
- **GitHub Action.** New inputs for `mode: diff` (beta) (opt-in; the default stays `full`): `base`, `base-scan`, `max-pages`,
  `fail-on-added`, `pages-file`, `dev-command` and `dev-origin`. Diff mode needs `fetch-depth: 0` in `actions/checkout`. See
  [docs/ci.md](docs/ci.md) for the merge job and the pull request job.
- **Loading findings.** A new resource kind, `loading`, reports the page's own loading mistakes, grouped under a "Loading"
  heading in the text report, LCP-path first, then by bytes saved. They are in the JSON `resources` list and the PR comment.
  The checks are: the LCP image is lazy (`loading="lazy"`); the LCP image has no priority (no `fetchpriority="high"`, not
  preloaded, and a CSS background, inserted by script, or requested after the first two stylesheets and scripts have
  finished); a `<video>` that loads 500 KB or more before play, or has no poster, with `preload` not `none`; a
  `<link rel=preload>` that nothing uses (a font face no text uses, an image never painted, a script or style never
  requested), or that is used only at other viewports (named by a `media` condition); and an embed loader
  (X/Twitter, Instagram, TikTok, Facebook) loaded on a page with none of its embed markup or visible iframe, labelled
  third-party. Each finding names its viewports in `details.viewports`, and an LCP one has `details.lcpPath: true`. The
  no-srcset hints are linked from the group with one line. A loading finding is resource analysis: `--no-resources` gives
  none. Where a font finding or the hidden-image check already claims a preload's file, the preload finding keeps its place
  with `savedBytes: 0` so the bytes are counted once. The PR comment and the summary rank an LCP-path finding first.
- The page context reads the link preloads, the scripts and sheets the markup names, the resource timing of images,
  backgrounds, sheets and scripts, and the embed markup per vendor, once per viewport after the scroll. Images record
  `fetchpriority`, and `notInHtml` when the document's response HTML does not name the file. An LCP that is a CSS background
  reports its URL.
- A font face with no explicit weight now gets its URL from its `@font-face` rule. The page context matched the rule and the
  face by weight, but the browser spells a default weight "normal" and the rule side read "400", so such faces had no URL
  and their `font` findings and preloads could not be matched.
- The `hints` header for a located page ("located on the dev page at ...: N of M flagged image(s) have a file:line") counts
  only the flagged images with a resolved project file and line. It counted every joined element, so a page whose dev build
  gave no file read "8 of 9" when none had one.
- `scan --locate-only` no longer warns "the scan is older: scan again" for a CSS background layer. A background has no element
  order and is never located, so it is not counted as a measured element without one.
- A favicon that is an ICO with BMP frames is measured: its 8, 24 and 32-bit BMP frames are decoded, and the largest one is
  re-encoded at 32 px (or 180 px for an apple-touch-icon). Before, the file was called "unreadable". A frame that cannot be
  decoded here (a compressed or 4-bit BMP) is reported as "not measured".
- A hint prints its format only when it changes ("format jpeg -> avif"). Before, an image already in the best format printed
  "format avif", which read as a recommendation. A loader note such as "format handled by next/image (f_auto)" still shows.
- A "not judged" line (a route type with too few scanned pages to judge "never runs") is a note of its page, not a resource
  finding: it is no longer listed in the resources, the hints or the totals. The page's JSON has it in `jsNotes`, and the text
  output prints it under the page. The dev-server build note moved the same way.
- A CSS background layer with no file loaded at any viewport and no saving (a tiny, hidden, `data:` or SVG layer) is no image
  record: it is left out of the images, the located index and the hints. A layer that has a file, a hidden copy of a file or
  a saving is still listed.
- A favicon's saving is per first visit, not per view: a favicon is fetched once per site. The row says "saves 14.7 KB per first visit" (the same unit as its title), and the favicon bytes are summed apart from the per-view resource total. Before, the title said "per first visit" and the row said "saves 14 KB/view".
- An ICO favicon's fix starts from the frame imgtune reads: it names the largest frame's directory entry and exports it to PNG with ImageMagick before the 32 px re-encode. Before, it named a sharp command that cannot read an ICO.
- A font from Astro's fonts API (served from `/_astro/fonts/`) gets the Astro fix: set `formats: ["woff2"]` on that font in the Astro config, which removes its ttf and woff sources. Before, the WOFF2 hint was applied as one config line that kept ttf, and the browser downloaded the larger TTF. The generic WOFF2 hint now says where to get `woff2_compress` (Google's woff2 tools) and that it reads a TTF or OTF.
- The hints command prints the locate line once per page that has flagged images, and names the page when several are given. Before, a page with no flagged image printed "located on the dev page at <viewport>: 0 of 0 flagged image(s)", so the line appeared twice for two pages.
- The resource totals line in the check summary is plain text. Before, `summary.md` showed `resources&#58;` and `&#126;145 KB`.
- A "split or lazy-load" finding on a framework runtime file is labelled "framework runtime: not counted" and saves nothing, so it is not in the totals. A file is framework runtime when its unused bytes are all react, react-dom, react-router, scheduler, next, astro, svelte, vue or nuxt code (the source map's module attribution), or, with no source map, when its name is a bundler's runtime name (`entry.client`, `jsx-runtime`, `framework-`, `main-app`). Before, the React Router runtime chunks were counted as about 71 KB per view of savings that the site cannot act on.
- `locate` joins an Astro image on the dev server: the dev page's `/_image/?href=<source>` URL and the built `/_astro/<name>.<hash>.<ext>` file join by the source file's base name. Before, the URL join matched 0 of 6 flagged images on a Starlight dev page and reported no file:line for any of them.
- A plain image's layout need is kept whole (`wantedPx` per viewport). The file is undersized when the served file has under 90% of that need, the same rule as CSS backgrounds. Before, a plain image's need was capped at the served width, so a 96 px derivative of a 400 px source read "needed 96, served 96" and was never undersized.
- The need the estimate and the variant widths use is capped at the SOURCE width only when the source is known: an original is its own source, an Astro dev href's `origWidth` gives it, or a fetched original does. A derivative with no known source is not capped, and its hint says "served at 96 px, the display needs up to 168 px at DPR 3: raise the requested width or add densities". The predicted saving of a variant is taken at its rounded width, not the exact need. Before, six avatars on one Starlight site were predicted 22.6% too high (median).
- A theme image, hidden in the light colour scheme and shown in the dark one (a logo with `light:sl-hidden`, or under a `prefers-color-scheme` rule), is not reported as "never shown on load: remove it". The scan re-reads the never-shown candidates with the dark colour scheme emulated, and an element the dark read shows is a theme image: it gets no removal fix and no saving. The re-read is one extra page load per run, and only when a never-shown image exists. Before, the header logo of a Starlight docs site was told to be removed, which would have broken dark mode. The `data-theme` and class toggles are not emulated.
- The sizes hint of a plain image whose known source is smaller than the layout need no longer prints a capped width next to its srcset line: that line gives the source and the display need.
- `summary.md` writes its resource totals line as plain text, and a favicon's row in it says "per first visit" (it said "saves 14 KB" with no unit). Before, the totals line showed `resources&#58;` and `&#126;145 KB`.
- The Astro fonts API check matches `/_astro/fonts/` anywhere in the path, so a site with an Astro `base` path is covered.
- The Astro image key reads base64url hashes: names with `-` or `__` in the hash (for example `RmeetsH.MA7hy-4v_EpbEK.webp`) join now. Before, about one built Starlight file name in five did not join.
- A favicon is counted once per site: the same icon URL on several pages is one finding in the site totals, the check report and summary.md. Before, ten pages with the same favicon printed ten times 14.7 KB. A favicon's bytes are also left out of the per-view resource sum of each page (repeat diff).
- Without a source map, the framework-runtime name rule applies only to a same-origin, non-inline `.js` file: `framework-` and `main-app-` only under `/_next/static/chunks/`. A third-party widget or an inline block is never judged this way. Such a file is titled "likely framework runtime (no source map)", not "framework runtime: not counted".
- The theme check reads the open page: at each viewport with a hidden image, the page is switched to the dark colour scheme for one read at the same viewport and DOM, then back to light. There is no extra page load. The marks are kept through a staged, resumed run.
- A sizes proposal is no longer made for an image with no srcset. The browser ignores `sizes` without `srcset`, so the hint saved nothing: 41 SVG logos and icons on one site got `sizes none -> Npx` with 0 KB saved. The no-srcset gate read only the reference viewport's kind, so a skipped copy of the element turned the variant advice off. An SVG gets no variant advice (it is a vector file), and a raster single-src image gets the variant advice only when it has a saving.
- A light and a dark copy of one picture, switched by a class (`dark:hidden` on one, `hidden dark:block` on the other), is a colour-scheme pair and gets no never-shown or responsive advice. The theme check emulates `prefers-color-scheme`, which cannot see a class switch. A pair is found from the element's and its ancestors' classes: a `dark:`/`light:` display variant, or a `.dark`/`.light`/`data-theme` root with a display class on the element. Before, one site's dark logos were told to be removed; its breakpoint twins keep their advice.
- The colour-scheme pair check reads the scheme root on `<html>` and `<body>` only (a nested `section.dark` is not a root), and an element's own classes count only as display variants (`dark:hidden`, `hidden dark:block`), so `dark:opacity-80` is not a pair.
- An image on another site whose URL names no width (`tunable.width` false, "fix in the loader") is the host's fix. The hint names the host and says so: no srcset, sizes, width, format or quality line is asked of the repo, since the repo cannot apply it. The saving stays counted in the image totals, as before (the owner can fix it at the host; the third-party split of resource findings does not apply to images). A named adapter (cloudinary, next) and a same-site host keep their advice. An image on such a host with no saving at all (a badge, a pixel, a correctly sized avatar) gets no hint.
- A `<picture>` whose `<source>` elements carry candidates is not a no-srcset image: no "no srcset today" variant advice is given, the served file's candidates come from the source that holds it (or the first source with a srcset), and a sizes proposal is checked against every candidate the picture offers. One site's LCP image had a 2560 px source that the advice would have dropped, leaving 1280 px for an 1806 px need.
- A `<picture>` fallback is no longer read as a source: when the served file is in no `<source>`, its candidates are the `<img>`'s own (the first source is not used). Art-directed sources (a `<source media>`) show a different picture per viewport, so they do not judge a sizes proposal.
- A hint that asks for new variant or AVIF files now names how to make them: a `make it` line with the framework prop where the component is Next.js (`next/image` builds the variants) or Astro (`<Image>`/`<Picture>` with `widths` and `formats`), else a `sharp-cli` command per width. Before, one site's format hints (png to avif, 15 to 349 KB) and another site's variant hints named no command, so no encoded file could be produced.
- For an image whose URL already resizes or converts on request (Cloudinary, a named adapter, or a width or format parameter in the URL), the make-it line names the URL parameter to change (`w=…&fm=avif`, or Cloudinary's `w_…,f_avif`), not a sharp command that would write a file the repo does not need.
- The sharpness estimate (added bytes of an undersized image) reads the file the browser would get from the same source. In a `<picture>` the browser chooses from the `<source>` it supports (AVIF), not from the JPEG `<img>` fallback, so the estimate took the JPEG's bytes. One site's 15 sharpness estimates summed 73.8 KB against 43.4 KB measured (per finding -29% to -67%); on the saved scans the corrected estimate sums to 43.4 KB and matches each measured value.
- A plain image with no `<source>` or srcset candidate has only a same-format resize estimate. That saving is now booked as a resize (it was booked as a format change or a quality change), and no AVIF format change is proposed on it. On one site the avatars' "format jpeg -> avif" (2.9 to 4.3 KB) and the later "avif -> avif quality" (3 to 5 KB) were the resize to the 75 px need: the after measurement of the format change alone at the served 128 px was 0.2 to 1.2 KB. The same booking applies on Next.js pages, which now show the resize as the saving.
- The lazy-load advice on a loaded-but-not-shown image says what `loading="lazy"` can defer. A carousel slide clipped sideways sits inside the vertical lazy band, which lazy does not defer: once lazy is there, the hint says so and names the fix (render the off-screen slides on demand, or the carousel's lazy option), and it no longer says "add lazy again". A component that fetches the file before it renders the `<img>` (Radix Avatar's `new Image()`) is named as a limit. The hint's "loaded but not shown" bytes are also in the JSON as `bytes.notShown`, apart from `bytes.saved`, which stays 0 because a lazy or removal fix is not measured. Before, the text gave 6 to 10 KB/view while the JSON saving was 0.
- A hidden element revealed by an interaction (inside a tooltip, menu, dialog or popover, or a state wrapper a component opens) gets "load on demand", not "remove it". Six hover previews in one site's navigation menu were told to be removed, which would break the menu.
- A native `<dialog>` (opened with `showModal()`) is a revealed element too, so its hidden logos get "load on demand", not "remove it" (the timeline modals of one site).
- A revealed element (a tooltip, menu, dialog, popover, or a closed-state wrapper a component opens) has its own wording, "shown on interaction: load it on demand", separate from a hover swap. An open accordion or tab is not a closed state, so a carousel inside it keeps its sideways text.
- A script's file line and its vendor line use one byte base: the script response's wire bytes (a `latest.js` script had 4808 B in the file line and 5894 B in the vendor line, so the same file summed two different sizes). A dev-server page drops its minify and compression lines, including those the JS pass makes, and a `?v=` duplicate keeps one line. An SVG's SVGO line stands, and its share is subtracted from the compression group it sits in, so the other files' saving stays.
- A preload used at some viewports saves its bytes only at the viewports that do not use it, averaged over the page's viewports (a font preload, used at 2 of 6 viewports, saved all 20 KB per view; it saves 4/6 of that, about 13.5 KB).
- The title of such a preload states the averaged saving per view (with the full size it costs when loaded), so it matches the saving.
- A sizes outcome keeps a plain image's resize saving in the total: `saved` is sizes + resize + quality (it dropped the resize before).
- A font family with several static faces is labelled as the family. Its row's URL names the family (the files' origin with the family as the fragment), not its first file: a row was labelled `Assistant-Bold.woff2` while its 81 KB bytes summed four faces.
- A dev server's resource findings no longer carry minify or compression savings: the page is served unminified and uncompressed, so its "not minified, saves ~995 KB/view" was not a production saving. A dev page is recognised by its dev-only URLs (Vite's `/@vite/client`, `/@id/`, `/@fs/`, `node_modules/.vite`, React Refresh, Next's HMR). A content-hash `?v=` alone is not a dev marker (production CDNs use it). On a dev page, a module named twice by `?v=` keeps one line.
- The minify estimate says what it measures. The title gives the share as whitespace and comments of the source, a floor: a real minifier also shortens names and drops dead code, so it saves more (the chunks measured 43% and 53% against 23% and 29% estimated). The KB figure applies the share to the bytes the unused line leaves, and the line says so. The numbers are unchanged; the wording no longer reads as a measured minify saving.

- CSS background sprites are one finding per served file. Layers that draw the same file (a site's 96 supporter layers on two
  6144 px sprites) were 96 findings each carrying the file's full saving (the summary's estimate was 17 times the two files). Now one
  finding per file: the saving is the single resize's, counted once; the width is the widest need of any layer at any viewport
  (fluid layers were sized from the reference viewport alone and came out undersized at larger phones). The page's background
  totals are per file, and the summary says "N file(s) from M layer(s)".

- A `<picture>` with art direction saves only where its proposal applies. The proposal changes the sources without a media condition,
  but the saving summed the resize of every viewport's file, so a desktop source the change never touches (`<source media="(min-width:
  800px)">`) counted toward a mobile-only change: one site's hero hint said 5414 B per view, the measured change was about 805 B
  (the iphone-se viewport's 4828 B over six). A viewport served from a media source is outside the record's saving and sharpness;
  a picture with no plain source keeps every viewport.

- A video on another site is "third-party", not "self-hosted": the list's header counts the two kinds, and a third-party file gets a
  file line (its host, and that its encoding is the host's) with only the markup's preload lever. The re-encode, codec, width, audio
  and poster lines are not offered for a file the repo does not serve (a preview MP4 hosted on another site).
- A video preload's saving is the bytes on load averaged over the viewports measured, the basis of the video's own claim. It was the
  largest viewport's bytes, so one video read as 4568 KB/view in the claim and 3452 KB in its loading finding.

- A font finding's bytes are what the page transferred (the wire size), not the decoded body the analysis read. An unused face is
  reported only where it is unused at every viewport (a face used at one viewport is no longer "not used" in another's row), so the
  font row and the preload row no longer contradict each other. Open: the after scan still transfers
  the dm-serif face, so that row's bytes are real transfer; why the browser fetches it after the preload is gone is not yet explained.

- A compression finding on HTML or JSON says the response is probably dynamic (a rendered page or a server route): a static-file
  setting does not reach it, so the fix is the response middleware or the host's setting, and the re-scan shows whether it applied
 . The per-view saving is per page view, not summed over viewports: the analyzer runs once per view. Open: a Vercel
  deploy already compresses responses, so the saving may be counted twice there; the scan does not record the response's server
  header, so this is not yet detected.

- The loaded-but-not-shown total of a CSS background file counts its bytes once per viewport (not once per layer that draws it), so the
  hidden total is at most the page's image bytes again (with the sprite fix above).

- A lazy image that was not fetched on the load says so ("lazy: not fetched on this page load"); it is no longer recorded as untunable
 . A quality saving needs a scored quality target: an image whose group has none keeps only its sizes saving, and its
  note says so.

- A duplicate image (its file is another element's) takes the shared file's served pixels and the undersize check of its own need, so
  an undersized avatar shared by two elements is flagged.

- A minified bundle is not reported as unminified: the comment share counts block comments only. A `//` pattern read the rest of a
  minified line as comment (a 577 KB bundle read as 13% comment; its block comments are 0.005%).

- A largest file below the display's need is a signal of its own (`belowNeed`), not the undersized flag, which keeps its meaning (the
  browser picked a too-small candidate when a larger one exists). The hint says "the largest variant is N px; the display needs up to M
  px at DPR D: add a larger variant (or raise the requested width)" in place of "width N px (device pixels needed)".
  Open: a hidden (clipped) copy of an avatar is not checked for the signal, because a hidden copy is not measured for size.
- A resolved sizes slot is printed with its device pixels beside the layout's wanted device pixels: "slot at <viewport>: 49 CSS px x DPR 2
  = 98 device px (wanted 98 device px)". The sizes line stays the same.
- Open: the resize estimate for a chat-app image is 36% high (predicted 1983 B per view, measured 1267.7 B). The cause is not yet found.

- Review fix: a resize saving is no longer withdrawn when the reference copy is a skipped duplicate (17 KB per view booked as quality and then removed). The record's reference is a measured copy; "resize only" is decided over every copy; a srcset
  member past the group's samples takes the group target, so its saving keeps a quality target; a withdrawn saving updates the vendor
  line and the format.

- Review fix: a CSS background that draws more than one file (a media swap, an image-set by DPR) books each file's saving for the views
  that show that file, not the widest file's saving for every view. Element groups merge only when they draw the same set of files, so one
  file's saving never reaches another element's viewports. The record names the reference copy's file in its source and width.

- Review fix: the page headline and the per-viewport rows are read from the image records, so they print the same bytes as the hints
  (scope and quality withdrawal applied). Exact is a record's sizes share, the estimate the rest of its saving. Detail rows per copy
  keep their own measurements, and the --aggressive estimate and the sizes-group report still sum per copy (see the open notes).

- Review fix: a media condition that holds at every scanned viewport (all, screen, (min-width: 0px), or sources that together cover
  each width) is not art direction. An img with no srcset whose src is not a media source's file is in scope.

- Review fix: an unused font has its own id (`-unused`), so "not used" survives across views only where the face is unused at every
  view. A cached copy (nothing transferred on the load) makes no unused or duplicate claim.


- Review fix: a compression fix is chosen by path. A file with a static extension gets the static-file setting; an extensionless or
  route-like HTML or JSON response, or a `_`-prefixed JSON payload, gets both lines: the static setting if it is a file, the
  response middleware or host setting if it is a server response.

- Review fix: a srcset duplicate follows its representative (below-need, not undersized, when it serves the largest candidate); the
  below-need line names the resize target on a plain image; a limited srcset with a below-need signal prints one line for that fact;
  an image with only the below-need signal has a hint.

- Video on another site follows the third-party rules for images: by default it is measured and hinted; under
  --block-third-party its host is blocked unless --allow-host names it. A blocked video is not encoded, takes no budget slot and
  adds nothing to the totals (its line says so). A third-party video is labelled "hosted on <host>" and its encode is worded
  "re-encode and re-upload it, or ask the host". The totals read the same encode figures the lines print.

- The old docs on GitHub Pages now point to the new docs at https://imgtune.indicozy.dev/docs/. Each old page redirects to the same page on the new site. A link to a guide page opens that guide page.
- Any other path under the old docs goes to the same path under the new docs root.
- The Pages deploy now publishes these redirect stubs instead of the VitePress build. The script that makes them is `site/scripts/redirect-stubs.mjs`.

## 0.3.0 (2026-11-15)

- Page weight, not only images. `scan` now reports what else a page downloads, each with its bytes per view and a fix an
  agent can apply: images and video that are loaded but never shown, fonts, compression, favicons, vector art, SVG, Lottie
  files, 3D models and audio. Images and video stay the headline. The positioning is in the README, the site and the skill.
- Loaded but not shown: images and videos. `scan` reports the images and `<video>` elements the browser downloads but no
  viewport shows: `display:none`, `visibility:hidden`, `opacity: 0`, a zero-size box, an offscreen slide of a track, a closed
  `<details>`, `content-visibility: hidden`, a hover swap, a tab panel, and a CSS background layer whose file a hidden element
  loaded. A copy counts as hidden only if it reads hidden on two reads at least 1 s apart and again after a scroll; anything
  that toggles (a carousel, a crossfade, a reveal) counts as shown, and a copy seen visible at any step of the scroll pass is
  shown. Each case gets its own fix: a `<picture>` with a media condition for a responsive twin, `loading="lazy"` or render on
  activation for a carousel, tab or hover copy, and removal or an on-demand load for an image no viewport shows on load. A
  hidden copy's bytes are kept apart from the savings, and it gets no sizes, quality or encode claim at the viewports that hide
  it. An image that already has `loading="lazy"` is no longer advised to get it. The JSON gains `images[].hidden` and
  `videos[].hidden`. See the Hidden images guide.
- Video: the claim is per viewport. A `<video>`'s per-view bytes are counted at each viewport (what that viewport loads) and
  averaged over the viewports, the same as images. A desktop and a mobile copy of one video count once. A video that only some
  viewports load therefore claims less than it did in 0.2. A video no viewport shows is never encoded (`never-shown`).
- `<source media>` support is stated as reported in the hints: Chrome and Edge 120 or later, Firefox 120 or later, Safari
  (version not verified).
- Fonts. `scan` reports each web font file's bytes per view and its savings: a re-encode to WOFF2 (measured for small files,
  estimated for large ones), a subset to the Unicode scripts the page's text uses (the subset keeps Basic Latin, Latin-1,
  punctuation and currency), and faces the browser downloaded but no rendered text uses. Icon fonts are not subset, and a
  family of several static weights is noted as a candidate for one variable font, with no saving. Each finding names the
  command and the expected bytes. See the Fonts guide.
- Compression. Text served with no `Content-Encoding` (JavaScript, CSS, HTML, JSON, XML, SVG, WASM, TTF and OTF, at least 1 KB)
  is reported with its brotli-11 saving, grouped per host and content type. The fix is the server or CDN setting. See the
  Compression guide.
- Favicons. A favicon over 10 KB, or an apple-touch-icon over 30 KB, is reported with the saving of a re-encode to 32 px or
  180 px. Each icon is fetched once per run. See the Favicons guide.
- Vector art. A still raster that is flat (a few colours cover most of it: logos, icons, flat illustrations) gets a vector
  check. `scan` traces the heaviest such images (`--svg-budget`, default 50, 0 to 1000; 0 traces none) with vtracer, through
  the optional `@neplex/vectorizer` dependency, and renders each SVG back at the served size. The fidelity is SSIMULACRA2 at
  half size against the served image (bar 70). A passing SVG must be at least 30% smaller than the served file, and its saving
  is the record's claim when it is the larger one; the raster fix stays as the fallback. The traced file is written to
  `svg/<id>.svg` in the scan folder. Without the vectorizer, a flat image gets one note and no byte claim. `fix.vector` in the
  JSON, a `vector` field on hints, and the summary and the check report count the flat and traced images. See the Vector art
  guide.
- SVG files. Each SVG of 2 KB to 5 MB is optimised with SVGO (floatPrecision 2) and reported when the brotli size drops by at
  least 20% and the render still scores 70 or more on SSIMULACRA2 at half size. SVGs with embedded `data:` rasters are listed.
  Inline `<svg>` is not checked.
- Lottie animations. `scan` reads each Lottie JSON and `.lottie` file the page loads: the size, layers, frame rate and duration,
  and the savings: embedded rasters re-encoded to WebP at the display size, numbers rounded to three decimals, and a `.lottie`
  repack (an estimate). A huge animation shown small gets a hint to export at the display size. See the Lottie guide.
- 3D models. `scan` checks glTF and GLB files: the geometry saving with meshopt is measured (the file is repacked with
  gltf-transform), base64 buffers get the GLB repack, and PNG or JPEG textures get a WebP estimate. Draco and meshopt files are
  reported as compressed. USDZ, OBJ, FBX, KTX2, splats and PLY are informational. See the 3D models guide.
- Audio. `scan` probes each audio file with ffprobe. WAV and FLAC, lossy files above 128 kbps stereo (64 kbps mono), and stereo
  files with identical channels get an Opus re-encode, measured on a 10 s sample. A file the page loads on page load gets the
  `preload="none"` fix. Without ffmpeg only the bytes are reported. See the Audio guide.
- Resources, as one group. The non-image checks above run on every response the page makes, and their findings are reported in
  a Resources section (after Video), in the JSON as `resources`, and in a Resources block of the PR comment. They are not in
  the image totals. A file on another site is labelled "third-party (ask the vendor)" and totalled apart from first-party
  savings; a small saving of a kind that is weak for its cost (SVG, Lottie, favicons) is a "lead" and sorts after the real
  savings. The heavy steps (brotli-11 sizes, SVGO and render, WOFF2 and subset encodes, Lottie re-encodes, 3D meshopt, audio
  sample encodes) are computed once per run for each distinct content, not once per viewport and page. `--resource-time <s>`
  (default 60) caps the heavy work of a run; a file over the budget keeps its cheap finding, marked as an estimate or not
  measured. The resources overview is in the guide.
- A plain `<img>` with no `srcset`, served much wider than it is shown (from a same-origin file or a CDN host no adapter knows),
  gets resized variants instead of a `sizes` change. `sizes` does nothing without `srcset`. The hint says to serve the variants
  at concrete widths (1 to 3, from the device pixels each viewport needs) and to add the `srcset` and `sizes`. The summary's top
  group reads `no srcset -> serve <widths> + srcset/sizes`, and the saving is booked as `resize`, not `quality`. Known loaders and
  pages with Next.js detected keep their advice. The same resize booking applies to CSS background layers. The JSON gains
  `bytes.resize` and `srcset`.
- Measuring browser: `--disable-software-rasterizer` is no longer passed to Chromium (`--disable-gpu` stays). With it WebGL was
  off, so a page with a 3D viewer never requested its model. Only WebGL pages pay the extra CPU.
- Flags. `--no-resources` skips the resource checks and their capture (`scan`, `check`, `run` and `audit`). A page scanned that
  way is recorded with `resources: false`. `--resource-time <s>` (`scan`, `check`, `run`, `audit`; default 60, 0 to 3600) caps
  the heavy resource work. `--svg-budget <N>` (`scan`, `check`, `run`, `audit`; default 50, 0 to 1000) sets how many flat images
  are traced.
- Optional dependencies. `@neplex/vectorizer` (0.1.0) is used for the vector trace. `@gltf-transform/core`,
  `@gltf-transform/extensions`, `@gltf-transform/functions` and `meshoptimizer` are used for the 3D measurements. Each is loaded
  when a check needs it. If one is missing, its check gives one note and no measured saving; the rest of the scan runs.
- Smaller fixes: a hidden copy's hints carry its URL and its bytes per viewport (`revealCapped` marks candidates past the
  per-viewport limit that were not re-read after a scroll); a `<details>` closed on load is not counted as shown. A failed
  linked stylesheet makes a page `broken` only when no linked stylesheet applied (otherwise it is a warning); a challenge page
  (WAF or Cloudflare) is `blocked` whatever its images; a search the time limit cut short is labelled "est., search stopped at
  the time limit"; a page that reloads itself is read between its reloads.

### Changed for 0.2 users

- The JSON gains `resources` (a page file's findings, present unless the scan ran with `--no-resources`), `images[].hidden` and
  `videos[].hidden`, `fix.vector` on a still raster that looks like vector art, and `bytes.resize` (with `srcset`) on a plain
  image with no `srcset`. Existing fields keep their meaning, except as noted below.
- Video numbers change: the per-view claim is averaged over the viewports (see above), so a video loaded at some viewports only
  claims less than in 0.2. Compare the `videos[].bytes.perView` of a 0.2 run with a 0.3 run only with that in mind.
- Plain images with no `srcset`: the saving moves from `quality` (and `sizes`) to `resize`, so the quality total of a page can
  fall by the same amount. The hint asks for resized variants, not a `sizes` change.
- Hidden images and videos used to be dropped silently. They are now reported, in their own lines and in the JSON, and kept out
  of the savings, so a page's totals can differ from 0.2 even when no image changed.
- The Chromium flags changed: WebGL is on for the scan (see above). A page with a WebGL viewer may now load more bytes than it
  did in 0.2, and those bytes are reported.
- The result cache: `CACHE_VERSION` is still 3, but the cache keys include the imgtune version, so 0.2 entries are not reused and
  the first 0.3 scan is cold.
- New flags: `--no-resources`, `--resource-time` and `--svg-budget`. See the CLI reference.
- New optional dependencies: `@neplex/vectorizer`, `@gltf-transform/core`, `@gltf-transform/extensions`, `@gltf-transform/functions`
  and `meshoptimizer`. They install with the package as optional dependencies; none is required.

## 0.2.0 (2026-11-14)

- Animated media and video. `scan` measures animated GIFs (in an `<img>` or a CSS background), animated WebP and APNG, and
  self-hosted `<video>` elements with a plain file source. Each page gets a Video section with the bytes per view and per
  play, and the levers (audio, width, codec, preload, poster). Adaptive streams (HLS, DASH, Mux, Cloudflare Stream) and
  third-party iframes (YouTube, Vimeo) are not reported. A video hosted on another site follows the third-party rules.
- Hints for animated media. A large animated GIF gets `<video autoplay muted loop playsinline>` with AV1 first and an H.264
  fallback. The H.264 fallback is a recipe (libx264, CRF 23, yuv420p, faststart), marked not measured. The animated-image
  alternative is shown with its size. A small `<img>` GIF or a CSS background gets an animated AVIF or WebP, and only its
  `src` changes. A `<video>` hint names each lever: the width per breakpoint (`<source media>`), the CRF, the codec, the
  audio track of a muted video, and `preload`. A poster is audited through the image pipeline. Duration and frame rate are
  informational notes only, never part of the claim.
- Static GIFs (one frame) get the normal image hints. Animated images stay in the image totals.
- Bytes per view and per play. Per view is what the first view fetches: an autoplay video counts its full file,
  `preload="auto"` counts the bytes the scan saw (labelled browser-dependent), and `preload="metadata"` or `"none"` counts 0.
  Per play is the full file, shown for every video, so a large click-to-play file is not missed. A URL's bytes are the union
  of the byte ranges read, capped at the file length, and a length probe reads the size when the server sends no
  Content-Length, so a looping video is not counted once per loop. Posters count as images.
- Quality bars. A candidate must reach VMAF 93 (`--video-bar`) against the served file at its display size. A still-frame
  guard (SSIMULACRA2 on the stillest frames) catches blurred text in screen recordings. Its bar is `--video-still-bar`
  (default 65), lowered to at most 10 points below the best the same codec reaches on that content, and never below 20. The
  relative bar catches the loss the encode adds, not what a format can never reproduce, such as GIF dither. For GIF sources
  both frames of the guard are blurred slightly (Gaussian, sigma 1) before scoring, so dither the eye averages out does not
  fail it.
- Encodes and budget. Encodes run on the heaviest animated assets first (by per-view bytes), at most `--media-budget` per run
  (default 20) and within `--media-time` seconds (default 600). Assets over the budget keep their cheap hints and are marked
  "over --media-budget". The CRF search runs on 2 s sample clips: one for a video of up to 6 s, three for a longer one. The
  full-file bytes are extrapolated from the samples and labelled as an estimate; nothing is encoded in full. Each asset is
  encoded once per run, keyed by URL and content hash in the result cache. Widths are snapped to a few buckets first.
- Video widths. `scan` and `check` serve each video at most `--max-video-widths` widths (default 2): each viewport gets the
  smallest kept width that covers its display width times its device pixel ratio. `audit` does not choose: it reports each
  viewport's needed width and the bytes per view at one, two and three widths.
- ffmpeg. The system ffmpeg on `PATH` is used; ImgTune does not bundle it. Without it, animated media is still detected, and
  its bytes and needed width are still reported, with one note: `install ffmpeg for verified video and GIF hints`. ffmpeg and
  ffprobe read only the protocols they need, and a URL input goes through the egress proxy (the scan's own policy for
  private addresses), so a scanned page cannot reach a private host through a video.
- `imgtune image` accepts GIF, animated WebP and APNG (candidates: animated AVIF, animated WebP and AV1 MP4 at `--width`),
  and MP4 and WebM. `--reference <original>` checks a candidate against the original with the same VMAF and still-frame bars.
  It prints one line, `VMAF <v> (bar <b>) still p10 <s> (bar <sb>): pass|fail`, and exits 0 or 1.
- `audit` locates `<video>` and GIF elements at `file:line`, as it locates images. `hints` prints the animated and video hints.
- Network idle. A streaming media request does not hold the wait for network idle, so an autoplay video does not hold each
  resize up to `--idle-timeout`.
- Scan JSON. Each page gains `videos` and `mediaNote`, and an animated image record gains `fix.animated`. The resume record
  gains the media settings (`mediaBudget`, `mediaTime`, `videoBar`, `videoStillBar`, `maxVideoWidths`, `ffmpeg`).
- New flags, with their defaults: `--media-budget <N>` (20, 0 to 1000), `--media-time <s>` (600, 1 to 3600), `--video-bar <n>`
  (93), `--video-still-bar <n>` (65), `--max-video-widths <n>` (2, 1 to 3). `--survey` and `--no-quality` make no encodes.
  `image` takes `--reference`, `--video-bar` and `--video-still-bar`.
- `--gpu-encode` (experimental, off by default). The media encodes run on the GPU with NVENC (`av1_nvenc`, `h264_nvenc`), and
  VMAF runs on the GPU with `libvmaf_cuda` when the ffmpeg on `PATH` has it. The NVENC bytes are scaled by 1 / 1.4 to a CPU
  encode and labelled `est. (GPU-encoded, scaled to a CPU encode ÷1.4)`. Each GPU is proven by a small test encode first, and
  a width under 144 px is encoded on the CPU. In our measurements it was slower than the CPU on 2 s samples (CUDA starts once
  per ffmpeg process), so the CPU stays the default.
- `--gpu-device` takes a comma list (`0,1`). The first GPU scores. With `--gpu-encode`, each listed GPU gets its own encode
  workers beside the CPU ones. `--gpu` alone is unchanged.
- Ctrl-C and SIGTERM stop the whole run: the media phase is aborted, the pages already written are kept, and the process
  exits 130 (SIGINT) or 143 (SIGTERM) within 2 s.
- Media fetches and the ffmpeg reads of a page's videos go through the egress proxy. ffmpeg's `httpproxy` tunnel is allowed,
  so `https` videos are read through it.
- Animated WebP and APNG are decoded one frame at a time, only for the frames of each 2 s sample window, and streamed to
  ffmpeg. A long animation does not fill memory, and the pixel limit applies to each frame.
- A measured page's JSON is written after its image estimates and before the media phase, so a long media phase does not
  hold back the results.
- Cache: `CACHE_VERSION` is 3. Entries from 0.1 are not read, so the first scan on 0.2 is cold.
- Changes for 0.1 users:
  - A scan that encodes media takes longer. The encodes are bounded by `--media-time` (600 s) and `--media-budget` (20
    assets); `--no-quality` or `--survey` keeps the 0.1 timing.
  - Without ffmpeg on `PATH`, `scan` prints one note and gives no encode hints.
  - `--resume` scans a 0.1 page again when the new run encodes media, because its record has no media settings. A run with
    no encodes (`--no-quality`, `--survey`, or no ffmpeg) resumes 0.1 pages as before.
  - The JSON gains fields (`videos`, `mediaNote`, `fix.animated`, the resume media settings); existing fields are unchanged.
    Animated GIFs, WebP and APNG keep their place in the image totals, but their hint is now a video or animated-image hint.
  - `<video>` elements are not image records: their bytes are in the Video section, and their posters are images.
  - The cache is not reused across the version change (see above).

## 0.1.0 (2026-11-03)

- LCP first. Each scanned page reads the largest contentful paint before its first scroll, per viewport. A page's report
  and the PR comment show one line above its numbers: `LCP image (<viewports>): <file:line>, <KB> served, <KB> fixable`,
  or `LCP is not an image`. `hints` sorts the LCP image first and prefixes its line with `LCP image (<viewports>):`. The
  scan JSON gains `lcp` and `lcpViewports` on images, `lcp` on each viewport, and the hints JSON gains `lcp` and `lcpViewports`.
- `sizes="auto"` awareness. A lazy image whose only fix is its sizes gets an alternative line,
  `sizes="auto, <proposed>"` (Chrome, Edge, Firefox 150 or later; Safari falls back to the proposed value). The explicit
  value stays the fix. Eager and LCP images never get it.
- CDN auto quality. A Cloudinary `q_auto` group whose estimated quality saving is below a tenth of its served bytes is
  reported as `quality handled by <loader> (q_auto)`, and that saving is not counted. Above it, the hint names the explicit
  `q_<N>`. A jpeg or png whose format the CDN negotiates (`f_auto`, imgix `auto=format`) gets no format change. The
  fix record gains `cdnQuality` and `formatHandled`.
- `images.qualities` cap. The next/image quality targets of a scan (across its pages) are clustered into at most
  `--max-qualities N` values (default 2, 1 to 4). Each target is raised to the nearest chosen value, so the SSIMULACRA2 bar
  still holds. The site-level line `next.config: images.qualities: [...]` is printed by `hints`, `scan` and the reports;
  a usage's estimated quality saving is scaled to its capped value and marked approximate. `--qualities` turns the cap off.
- The agent skill has a "Fix the images" section: the hints in batches, the LCP image first, the `images.qualities` line
  once, then a scan again with before and after reported apart. Its description names "fix image sizes", "next/image
  sizes" and "LCP image".
- Third-party requests are allowed by default. `--block-third-party` turns the blocking on (scans, rechecks, locate-only,
  sizes-only, `run` and `check`). Blocking can drop images that a page loads through its own API on another host: on a
  local store build, 0 images were recorded with blocking and 50 without it. `--allow-host <h1,h2>` now needs
  `--block-third-party`. `--allow-third-party` is accepted for one release as a no-op with a deprecation note. The
  recorded setting is `allowed` by default, so a scan from before this change (recorded as `blocked`, or with no record)
  does not match on `--resume` or `recheck` where the setting differs.
- `check`: failed pages are counted. A deep page the browser could not load (status `failed`, for example a navigation
  timeout) gets one retry: the next-heaviest measured page of its route type is scanned in its place, and the report names
  both. `run.json` has a `failed` count per phase and a `deepRetries` list, `imgtune summary` prints the failed count in its
  survey and deep lines, and the report's header and "broken, not measured" section count the failed pages.
- Browser errors in the report and the terminal are one line: ANSI escape sequences are removed whole (`stripControls`), and
  the Playwright "Call log:" block after the first line is dropped (`errorLine`). The full message stays in the page JSON.
- Route types (`src/routes.ts`): a version segment after the first segment (`/docs/15/app/...`, `/docs/v2.3/...`) is a
  dimension when the same section has unversioned pages, so the versions merge with them. Dated archives and numeric ids
  are not read as versions (see the tests).
- Route types (`src/routes.ts`): the URLs of a site group into the templates they are instances of. A leading locale or store
  segment (`ae-en`, `sa_AR`) and a `desktop` or `mobile` variant are dimensions, not part of the type. Product slugs, ids
  and listing families collapse to `*`, and query strings keep their parameter names (`/search?q=*`). Used by the survey
  sampler (`--sample-per-pattern`), `run` and `check`. `--route-map <file>` names the URLs that match a pattern (`pattern =>
  type`, or JSON). A store set of 299 URLs gave 289 patterns with the old grouping; the new grouping is not yet measured on it.
- Deep selection (`src/deep.ts`): the heaviest page of each route type that has images, by image KB per view (exact KB as the
  tie-break), with the types ordered by their total KB per view. `--deep <N>` defaults to 20 (was 5). The types the cap leaves
  out, and the types with no images, are named in the output.
- `imgtune check <origin | sitemap-url | page-url> | --urls-from <file|sitemap>`: the production check, in a browser only.
  It surveys at most `--sample-per-pattern N` URLs per route type (default 3), full-scans the heaviest page of each type, and writes
  `report.md` (header, summary numbers with sharpness as its own number, ranked fixes merged across the deep pages, heavy
  pages with little to save, sharpness images, a route-type table, what was not measured, and how to read the numbers),
  `run.json` (the manifest: `imgtune summary` reads it), `survey/`, `deep/` and `urls.txt`. It passes through `--gpu`,
  `--gpu-device`, `--page-concurrency`, `--qualities`, `--block-third-party`, `--allow-host`, `--idle-timeout`, `--no-cache`,
  `--ignore-robots` and `--storage-state`. `run` is kept: it also locates on a dev server (`--dev`) and writes the hints.
- `imgtune audit --app <dir> --prod <origin> [--dev <origin>]`: the deep mode for your own Next.js app. It reads the route
  files (`app/`, `src/app/`, `pages/`, `src/pages/`) into route patterns, and `images.qualities` from `next.config.{js,mjs,ts}`
  (a static read; Next's `[75]` is assumed and reported when the list is missing). It surveys `--prod` and full-scans the
  heaviest page of each route type, as `check` does. With `--dev` it locates those pages' images in the sources, and its
  `report.md` has the file:line of every located fix and the route file of every route type. A preflight stops the audit
  when the production home's stylesheets do not load (a CDN host the machine cannot reach: set the CDN variable empty for
  both `next build` and `next start`). URLs come from `--urls-from`, else the `--prod` sitemap, else a same-origin crawl of
  the home page two links deep (at most 500 pages, plain HTTP, no browser). See the audit discovery entry below.
- `imgtune audit` discovery: the crawl starts from the home page and from the app's seeds (its static routes, and each route under a
  dynamic first segment such as `/[store]/about-us` once per learned value). The values are where the home page redirects, then the
  other first segments of its links and its `hreflang` alternates, capped by `--max-locales N` (default 3). The crawl takes the groups
  of first segments in turn, so one locale cannot use up the page budget. A redirect or link is followed only on the exact origin of
  `--prod` (a redirect to a sibling subdomain is refused). A sitemap or alternate that names another host is read on a local `--prod`
  instead (path and query kept, the other host never fetched), and the audit says how many URLs it moved. `--urls-from` replaces the
  discovery and adds no seeds.
- `imgtune audit` route types are URL templates (`routes.ts`), not route files. The first segment of a URL that the app takes as a
  dynamic segment, and a `desktop` or `mobile` variant after it, are dimensions. The route file of each type is an attribute and a
  column of the report's route-type table. A route file that renders several templates gives several types.
- Scan: the extra fetches (originals, srcset candidates, source maps, robots) are shared across the whole run as before, but a
  failed fetch, or a body with `Cache-Control: no-store`, is no longer kept for later pages: a later page asks again. No
  response of the 8-URL nextjs.org run changed.
- Scan: a lossy image over 2 MP (MATCH_MAX_PIXELS) keeps its resize estimate. Its quality match runs at the fast AVIF effort
  with at most 5 probes and no effort-4 confirmation, so the estimate is approximate: its record says `estimate: "approx"`
  and the scan summary, the Markdown report and `imgtune summary` show it with ≈. On nextjs.org/conf the exact + est. share
  is 94.6% ≈ (the 3840-px images, about 6.5 MB per view of est. saving).
- Scan: each measured page is written to `<out>/.staged` as soon as it is measured, with its bodies as blobs, and is
  complete only once its analysis is written. `--resume` after an interruption measures no staged page again and runs
  only the analysis; the stage folder is removed when the run finishes.
- `imgtune run <url...> | --urls-from <file|sitemap>` is the whole agent flow in one command: survey every URL, rank the pages
  by image KB per view per route type, full-scan the heaviest page of each type (`--deep <N>`, default 20), locate
  them on a dev server (`--dev <origin>`), and group the fix hints by call site (`--qualities`). It writes a run directory
  (`survey/`, `deep/`, `located/`, `hints.json`, and `run.json`, a manifest that lists every file and every command it ran) and
  prints a summary of at most 40 lines. The scan passthroughs are `--gpu`, `--gpu-device`, `--page-concurrency`,
  `--idle-timeout` and `--no-cache`, plus `--root`, `--storage-state` and `--ignore-robots`.
- `imgtune summary <run dir | scan.json ...>` prints the same one-screen summary again, from a run directory or from scan files.
- Broken pages: a page whose document answered an HTTP error, whose linked stylesheet did not load, or that finds no images
  where the survey found some is `broken`, with its reason and the likely fix. A broken page has no page numbers and counts in
  no total. `scan --fail-on-broken` exits 4. `run` stops before the deep phase when more than half of the survey is broken.
  A page now records `documentStatus` and `stylesheetHosts` when they apply.
- Scan: `--survey` is a fast site-wide pass (viewports `iphone-15` and `desktop`, no quality estimate, four pages at once,
  a 3 s network-idle cap). Its numbers are exact savings only and are labelled so in the scan's output, the Markdown and
  the report. A survey is recorded in each page's options, so `--resume` and `compare` never mix it with a full scan.
- Scan: `--page-concurrency <N>` (1 to 6, default 1) scans up to N pages at once on one browser. Results keep the input
  order and each page's JSON is written as it finishes; `--max-pages` and `--max-images` stop new pages and keep those in
  flight. The GPU scorer's CPU fallbacks are counted per page.
- Scan: `--idle-timeout <ms>` (0 to 600000, default 10000) caps the wait for network idle after scroll; 0 skips it.
- Faster AVIF quality search, same numbers: the search encodes AVIF at effort 2 (`cdn-fast`) and confirms the answer at
  effort 4 from the qualities that decided it (two or three effort-4 probes). A confirmation that fails moves the fast bar by the
  score difference seen at that quality and searches again (twice at most); when none confirms, the search runs at effort 4 as
  before. The reported target and bytes are the effort-4 ones. On the Next.js guard scan the per-image targets and estimated
  bytes are identical to the previous build, and the scan's CPU time fell from about 247 s to 155 s (shared machine).
- Scans can block the requests to other sites that cannot change an image or the layout (scripts, fetch and xhr,
  websockets, event streams, media, beacons and pings, manifests, iframes, other), with `--block-third-party`. Documents,
  stylesheets, fonts and images are never blocked, from any host. Blocking makes pages reach `load` and network idle sooner.
  `--allow-host <h1,h2>` keeps named hosts while blocking (for a third-party script that renders images). The page JSON
  counts the aborted requests (`thirdPartyBlocked`) and records the setting, so `--resume` does not mix settings; a recheck
  refuses a scan file recorded with the other setting.
- Scan: `--shared-loads` (opt-in) loads each viewport class (mobile, desktop) once and resizes the open page for the other
  viewports of the class. It saves CPU but costs wall time (survey: 98.7 s shared against 69.1 s fresh), so the default loads
  each viewport fresh, as before. The mode is recorded in each page's options (`loads`): `--resume` rescans pages of the other
  mode and `compare` warns about it.
- Caller map: a call site whose component is rendered for several callers lists each caller at the first owner level above
  the image that differs between usages (`callers:` in the grouped `hints`, `callers` in the JSON), with its file:line,
  pages and its own sizes formula. The dev owner chain is read at `--locate-only` and kept on each located record
  (`locator.ownerChain`, sanitised on read).
- Docs: for Next.js, the asset-prefix env must be set the same for `next build` and `next start`; the skill says to check
  the stylesheets load before a scan.
- Fix: the GPU scorer no longer overwrites the user's `CUDA_VISIBLE_DEVICES` (a GPU the user excluded could run the scorer).
  `--gpu-device` is an index within the user's visible list; imgtune never sets `CUDA_DEVICE_ORDER`. The scorer prints the
  device it opened (name, index, order, visible list) and the scan JSON records `deviceOrder` and `visibleDevices`.
- Fix: the sizes-only check judges undersize on the measured server's width, computes the chosen candidate from the dev
  page's `sizes` (and checks it is the file the browser loaded), and reports a dev/measured layout difference as `LAYOUT`
  (not a pass). It stops with no verdict when the dev page has a stylesheet that did not load.
- Scans warn when a linked stylesheet did not load (`stylesheetsFailed` on the page): the widths measured on such a page
  are not the app's. Earlier numbers measured on a page whose utility stylesheet was refused are void.
- A sizes proposal undersized at any measured viewport is not a saving (the per-image records and the group report).
  The candidate evaluation moves to `src/candidates.ts`, with a reader for the calc, min, max and clamp forms.
- `hints --format json` is not cut to the text default of 10: JSON is unlimited unless `--limit` is passed, and carries
  `truncated`.
- `imgtune report` accepts `--compare` once per page; the byte totals are summed.
- A PASS that adds bytes is labelled `PASS (sharpness fix)`; a batch that mixes them with savings prints a `mixed:` line.
- Security: page-derived text in the sizes output is cleaned of bidi overrides and zero-width marks, and capped.

- CSS background images are measured (`kind: "css-background"` records): every layer of a computed `background-image` that
  names a file, with its box, `background-size`, the file the browser loaded, the device pixels it needs, undersized, and a
  local resize estimate. Gradients, inline `data:` images and hidden or tiny elements are skipped with a reason. The headline
  numbers stay `<img>`-only (the page's `backgrounds` line reports the layers apart). Page-controlled values are capped
  (4096 characters, 8 layers) and parsed in one pass.
- A harness route (`/__imgtune/<component>`, or any URL scanned with `--harness`) is measured-harness, not measured-page:
  its records and report say the component was measured in isolation. The skill's harness step is fixed for App Router
  (a `%5F_` folder: a plain `_` folder is private) and says to verify with recheck on the harness URL.
- `scan --locate-only` works on a built page that ships source maps: the owner components' definitions, read through the
  debugger and mapped by the chunk's source map, give `file:line` with `via: prod-sourcemap` (never verified: the definition
  is not an image line). The same caps apply. Dev data stays the first choice.
- Fix: a score the CPU made (a GPU scorer's fallback, or a pair too small for the GPU) is no longer stored under the GPU's
  cache key. The cache version moves to 2, so entries written before are not read.
- `imgtune compare <before.json> <after.json>`: the per-image before and after of two scans of one page, paired by URL
  pattern and alt, and by rendered width where one key has several elements. Saved and added-for-sharpness bytes are two
  numbers; unpaired images are listed, not counted. Drift is excluded and its totals printed: an image whose rendered
  width changed (layout changed), the same file served with different bytes (server variance), and a view one scan did
  not load. Two scans of one build compare to 0 KB saved.
- Faster scans, same numbers: the quality samples of a scan are estimated two at a time (each encode already uses four
  threads), and a served file under 2 KB is not swept (`quality.sweep: "skipped-small"` in the JSON). On the nextjs.org
  guard the JSON is identical to the previous build. Cold CPU scan about 18% faster (median 57.5 s over four runs before,
  46.9 s over five after).
- `imgtune scan --recheck` with several pages starts one browser for all of them (it started one per page).
- `imgtune hints --help` lists `--top`, `--flat` and `--qualities`, and accepts several scan files.
- Shared and varied call sites get a fitted `sizes`: a linear `vw + px` per band of viewports where the measurements allow,
  a ceiling constant elsewhere, never below a measured width at any measured viewport. When pages need different widths,
  the call site says `shared component: pass sizes per caller` and each page gets its own formula. `hints` takes several
  scan files, so call sites group across pages.
- A sizes proposal whose predicted outcome adds bytes (or saves none) is not a saving: the scan leaves it out with a
  `no saving` reason, and `hints` counts it. The prediction uses the candidate each proposed value would pick, per viewport.
- `imgtune hints --top N`: the N call sites that save the most per view, one line each.
- Recheck (full and `--sizes-only`) prints one line per image (`PASS`, `FAIL` or `GONE`, predicted and measured bytes) and a
  batch line; the detail follows only for images that did not pass.
- `imgtune report`: a Markdown run report from `.imgtune/ledger.jsonl` and the compare JSON. Ledger values are escaped as
  code in pipe-free table cells.

- Faster scans, same numbers. The AVIF and WebP calibration no longer encodes all 25 local qualities of each match: a
  parallel search over the coarse grid and then the refine window encodes about half as many, and any probe that shows
  bytes falling as quality rises falls back to the full scan. Targets and ratios are identical to the previous build on
  the nextjs.org guard, on its five quality samples and on 25 generated images, with the CPU and with `--gpu`.
- Result cache in `.imgtune/cache` (bounded to 500 MB, oldest removed first): the local encode sizes and each probe's
  score, keyed by the original's content hash, width, scorer, encoder, quality, profile and tool version. Used by `scan`,
  `scan --recheck` and `image`; a warm run reuses everything the cold run computed. `--no-cache` turns it off. Corrupt or
  foreign entries are ignored.
- Settle waits only for real document navigations. Same-document URL changes (`history.pushState`, `replaceState`, hash
  changes) no longer repeat the settle and its 10 s network-idle wait; the wait itself is unchanged.
- `--root <dir>` (`scan`, `--locate-only`): the folder project sources are read from. By default each file is read from the
  nearest folder above the cwd that holds it, so a scan run from a sub-folder of a monorepo no longer marks every source
  `unread`. Unread sources are named in the output with the folder they were looked up in.
- `scan --recheck` takes several pages (repeat `--recheck`, at most three browser contexts in all) and `--viewports <names>`
  to measure other viewports than the ones where the images rendered. Its default is unchanged.
- Security: the `locate` block and the located records of a scan file are checked as a whole when read. A dev URL that is
  not http or https, an unknown viewport, a count that is not a non-negative integer, or a short label that is not plain
  text drops the block (the rest of the scan is kept, and the drop is reported). The sizes recheck refuses a non-http dev
  URL from the file or the command line. `hints` prints the located line only from a checked block.

- Split measure and locate. `scan <built-url>` measures the bytes on a built server or a preview (no source needed).
  `scan <dev-url> --locate-only --from <scan.json>` reads the React source of the flagged images from a dev page, at one
  viewport (default `iphone-15`), with no image bytes read and nothing scored. It writes `<scan>.located.json`: the measured
  file with `file:line` and component joined in, and a `locate` summary (joined, not joined by reason). Elements join on
  the whole srcset as URL patterns (origin, widths and qualities taken out) and alt, in document order, only when the counts
  on both sides are equal; a count that differs joins nothing. Scans from before this version (no `domIndex`) cannot be
  located: scan again.
- `scan --recheck <file> --sizes-only [--ids ...] [--url <dev-url>]`: the per-batch check on dev, in seconds. Per image and
  viewport: the `sizes` attribute, the rendered width, the DPR, the candidate chosen and its bytes (Content-Length), undersized,
  the hint's target, and a verdict. Fails an undersized choice, a choice bigger than the hint's sizes need, and bytes that rose
  without a sharpness fix. No bytes decoded, nothing scored. The full `--recheck` is unchanged.
- `hints` on a located file prints where the sources came from, and says how many hinted images still have no `file:line`.
- The agent skill, its reference and the AGENTS snippet use the four-step flow: measure (built), locate (dev), check each
  batch (dev, sizes only), measure again (built, the real before and after).
- `--gpu` and `--gpu-device <n>` (`scan`, `scan --recheck`, `image`): SSIMULACRA2 scoring on an NVIDIA GPU, opt-in. It runs
  through `imgtune-ssimu2-gpu`, an external program built from `native/ssimulacra2-gpu/` against libvship (Vship). A missing
  or failing program prints a warning and the run scores on the CPU. Encoding stays on the CPU. On nextjs.org scoring took
  19 s on the CPU and 1 s on the GPU (a timed scan: 110 s to 89 s on a loaded machine). The quality targets and per-image
  records of the nextjs.org scan were identical; scores differ by up to 1.2 points on its re-encode pairs.
- Scan JSON records the scorer: `scorer` on each page and on the summary, and in `resume` options. `scan --recheck` warns when
  its scorer differs from the scan's.
- Locator check: a resolved `file:line` is read from the project (local pages only) and must render an image. A call
  site that only uses the component which renders the image is `kind: owner`, `verified: false`, and hints say which
  component to search. `kind` is `image`, `owner`, `unread` or `unchecked`. Scan from the project root.
- Placeholder owner names (such as the app's fallback name) are never searched for or printed as a component; a hint with no clue says
  `owner unknown`.
- Recheck pairing: an image's id no longer includes its line, so an edit above it keeps the id. A changed id is paired
  by source file and URL pattern, and `gone` lists what was looked for and asks for a pristine rescan first. The cause of
  the earlier false `gone` results was the line in the id, not the `sizes` value.
- `hints` groups by call site across pages (default; `--flat` for one entry per image). Shared components print each
  caller's sizes and the rule to follow.
- `hints --qualities <list>` snaps quality targets to the framework's allowed values and marks the quality saving void
  after a snap.
- Savings are split into `sizes` (exact) and `quality` (est.) in the scan records, hints and call sites. Recheck prints the
  predicted saving beside the measured served bytes.
- `basis: fit` is kept: it is emitted when the layout formula does not match the measured widths (for example with no
  layout chain). It is rare, and documented as such.

- `scan` measures the images of live pages in headless Chromium, per view and per viewport, at six viewports. It reports
  exact and est. byte savings, sharpness growth apart from them, and a SSIMULACRA2 quality check.
- Per-image fix hints. For each image: its locator (component, `file:line` in dev builds, `data-testid`, `alt`, loader
  URL pattern), the `sizes` the browser resolved at each viewport, the quality and format targets, and two byte numbers,
  bytes saved and bytes added for sharpness, which are never netted.
- `hints <scan.json>` prints the fix hints in batches: `--limit`, `--offset`, filters, and `--format json`.
- `scan --recheck <scan.json> [--ids a,b,c]` rescans the named images and prints before and after. It exits 1 when an
  image became undersized, or when bytes rose without a sharpness fix.
- `scan` at scale: `--urls-from` (a URL list or a sitemap), `--sample-per-pattern`, `--storage-state` for a logged-in
  session, `--resume`, `--max-pages` and `--max-images`. `--ignore-robots` is for sites the user owns or is authorised to
  test, and is recorded in the JSON.
- `image <file|url|glob>` measures image files without a page: their bytes, the lowest quality per format that meets the
  bar (SSIMULACRA2 90 by default, `--min-score` sets another), and at a `--width` the bytes at each needed width.
  `--write` writes optimised copies into a folder and never overwrites a file.
- The `skills/imgtune` agent skill (SKILL.md and reference.md), and `skills/imgtune/AGENTS.snippet.md` for AGENTS.md,
  CLAUDE.md, Cursor, Codex or Copilot.
- The composite GitHub Action in `action.yml` scans the pages it is given and comments on the pull request. The comment
  keeps the summary tables and adds a collapsed "Fix hints for your AI agent" section.
- Requires Node.js 20.9 or later and Chromium for Playwright.
