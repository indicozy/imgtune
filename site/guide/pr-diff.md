# How the diff check finds pages

`check` and `audit` take a change (`--since <ref>` or `--changed-files`) and scan only the pages it can affect. This page says
how a changed file becomes pages, and what each framework gets, so you know what to expect before you rely on it.

> **Beta.** The PR diff check is beta in 0.4.0. In a replay on real pull requests, it found every page a change touched. It can scan more pages than needed, though. Its report can also list unrelated changes as added or grown, such as third-party scripts, dev-server chunks and rotating content. Fixes are planned for 0.4.1.

## Three sources of pages

1. **The route map.** A changed route file (`app/…/page.tsx`, `pages/…`) maps to its own URL. A layout or a `template`, `loading`,
   `error` or `not-found` file covers every route below its folder. A dynamic route takes its URLs from the URL list, or from its
   seed values.
2. **The import graph.** A changed file that renders nothing itself (a utility, a data loader, a CSS module) is walked up its
   importers to the route files that reach it. The static scan reads `import`, `export … from`, `import()`, `require()`, CSS
   `@import`, `tsconfig` paths and static asset imports. The reason on each page says so: `imports <file> (on page)`.
3. **The dev-server index.** A file the index records for a page (`imgtune index`, see below) maps to that page, with the reason
   `indexed file <path>`. The index is what makes a component reachable on any framework, and what the import graph cannot see:
   a Server Component, a page built from a CMS, a shared chunk.

A `public/` asset maps through the base scan (the pages that loaded that URL), or, without a base, through the text files that
name its path. A file in at least 90% of the indexed pages (and at least ten indexed pages) counts as site-wide. Examples are a shared
layout or a global style. With a base, the diff covers a sample of the list: the URLs the sampled check would scan, capped at
`--max-pages` like other pages. The report gives the sample size. Without a base, the run uses the sampled check of the whole
list and does no per-page diff.

Every changed file is accounted for. A file that reaches no page is listed as unmapped, with the reason: `no page`, `not a page
file` (a server-only file), `dynamic route, no known URL`, or `unresolved import`.

## The dev-server index

The index is built on a dev server, because production builds strip the owner data that names a component's file.

```sh
npx next dev &                                 # or astro dev, vite, and so on
npx imgtune index http://localhost:3000/ --max-pages 50
```

It writes `.imgtune/index/<commit>.json`, keyed by the repository's HEAD commit. A pull request's check reads the index of its base
commit, or of the nearest ancestor that has one (up to 50 commits back), with `--index auto`, the default of a `--since` run. The
files changed since that ancestor are added to the change. A check that scans a full run with `--index` writes the same index from
its deep pages.

For each page the index holds three kinds of project file:

- **owners**: the files of the components that render the page's elements (every element with a box, up to 5000 per view);
- **chunks**: the project sources of the scripts and styles the page loaded, through their source maps;
- **assets**: the repository files whose bytes the page loaded (images and fonts, matched by sha256, so hashed build output maps
  with no bundler manifest).

## What each stack gets

The table is what was checked on real dev output: a local dev server of each app, a full `imgtune index` run, ten sampled
paths checked against the repository, and a `pages` pick for a component the page's source renders. A row says "not verified"
where that was not done. The counts are per page, from the last run.

| stack (app checked) | owner files | chunk files | assets | verified |
| --- | --- | --- | --- | --- |
| Next.js, `next dev` (the test fixture; a docs site built with Nextra) | yes: React owners, Server Components included, resolved through the dev server's map. The docs site: 48 and 35 | yes: 262 and 245 | yes: 53 and 7 | fixture and the docs site: sample paths valid, footer pick |
| Next.js, `next start` | no owner source; a build with source maps gives chunk and asset files | yes | yes | not verified |
| Vite + React, React 19 dev (a whiteboard app) | no: React 19 dev keeps the owner's name on each fiber, but no stack or source, so no file can be named. The page's modules are the chunk files: 238 and 231 | yes: module URLs and their maps | yes: 1 per page (a font) | sample paths valid, footer pick |
| Vite + React, React 18 dev | React's own owner source; not verified | yes | yes | not verified |
| Astro, `astro dev` (an Astro starter, Astro 7.3.1) | no: this Astro version emits no `data-astro-source-file`. The attribute was not found in its compiler or its dev server output | yes: the component modules: 6 and 5 | no: the images are transformed on the fly, so their bytes match no repository file | sample paths valid, component pick through the chunk files |
| SvelteKit, `vite dev` (a component-library site) | yes: Svelte's `__svelte_meta`, up through the parents: 76 and 34 | yes: 138 and 157 | none on these pages | sample paths valid, layout footer pick |
| Vue + Nuxt, `nuxt dev` (a Nuxt marketing site) | yes: each component's `__file`, up through the parents: 21 and 15 | yes: 57 and 45 (Nuxt serves its app folder under `/_nuxt/`) | yes: 16 and none | sample paths valid, layout footer pick |
| Vue + Vite without Nuxt (VitePress, a Vue docs site) | not verified | not verified | not verified | not verified |
| Other stacks | no | only with source maps | yes | import graph and route map only |

On a Vite-based dev server, a module that has a source map is named by the map's sources, and a module with no map is named by
its URL when that file exists in the project. So a component the browser loaded is a chunk file even when the framework gives no
owner source. The index records, per page, which sources it had: a page with no owners and no chunk maps is named in the log
of a diff run.

A plain preview with no index (a Vercel preview with no source maps, for example) still gets the base comparison, the route map and
the import graph, and the asset join. Its "touched" findings then come only from changed assets, since there is no `file:line`, and
the report says so in one line.

## Drift-prone changes

Some resource findings change between two scans of the same commit. The diff check does not count these as added, grew or
fixed unless the PR touches their file. It lists them as untouched and adds one line to the report, for example:
"3 drift-prone resource changes ignored: dev-server 2, font 1".

The reasons:

- third-party: the file comes from a host outside the page's registrable domain.
- dev-server: the URL is a dev-server module path (such as `/@vite/`, `/@fs/` or `/node_modules/.vite/`), or it has a
  cache-busting `?v=` or `?t=` query. A JS or CSS URL with a source extension (`.svelte`, `.vue`, `.ts`, `.tsx`, `.jsx`, `.astro`, `.scss`) is one too. A dev server serves each source file as its own module. If the PR changed that source file, the finding still counts.
- font: a font file. Its size and load order change between scans.
- group: a JS or CSS finding over several files (the files of one vendor, or a module copied across chunks).

Images and videos are never counted as drift. Pass `--keep-drift` to count these changes as usual.

## Limits

- The index is over-inclusive on purpose: a shared chunk or layout puts a page under many files. The cap and the route-type order
  keep the scan bounded; a missed page is worse than an extra one.
- A barrel file (an `index.ts` that re-exports) counts as changed as a whole.
- A route that only a logged-in view renders, or a modal, is not reached by any of the sources above. Name its URL with
  `--urls-from`.
- Owner files are project paths. When the app is not the repository root, the index keys them by their repository path, so a
  diff's changed files match.

## Commands

- `imgtune pages --urls-from <sitemap> --since <ref>` prints the pick (the pages with their reasons, the site-wide files, the unmapped files and the
  capped pages) without scanning.
- `imgtune check --since <ref> --index auto` scans the pick, with the base's index.
- `imgtune index <origin>` writes the index, on a dev server.
