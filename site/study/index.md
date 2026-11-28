---
title: "Web weight study: 1,000 sites, 5 pages each"
description: "Method, limits and full tables of the study of image, JavaScript, CSS and font weight on 1,000 live websites."
outline: [2, 3]
---

<script setup>
import study from "../data/study-1000.json";

const m = study.method;
const sum = study.summary;
const web = study.web;

const n = (x) => x.toLocaleString("en-US");
const pct = (x) => `${Number(x.toFixed(1))}%`;
const kb = (x) => (x >= 1024 ? `${(x / 1024).toFixed(1)} MB` : `${Math.round(x).toLocaleString("en-US")} KB`);
const checkValue = (c, v) => (c.unit === "kb" ? kb(v) : pct(v));

const scanWhen = m.scannedFrom === m.scannedTo ? m.scannedFrom : `${m.scannedFrom} to ${m.scannedTo}`;
const pagesScanned = web.sites + web.innerPages;
const viewportLabels = m.viewports.map((v) => v.label).join(" and ");
const groups = web.byGroup.map((g) => `${g.label} (${n(g.sites)})`).join(", ");

const status = Object.entries(web.innerPageStatus);
const innerNotOk = status.filter(([k]) => k !== "ok");
const innerNotOkCount = innerNotOk.reduce((a, [, v]) => a + v, 0);
const innerNotOkText = innerNotOk.map(([k, v]) => `${n(v)} ${k}`).join(", ");

const js = web.savingShare.find((r) => r.check === "js");

const pageLabels = { homepage: "Homepage", article: "Article", category: "Category", product: "Product", other: "Other" };
const savingLabels = {
  images: "Images",
  js: "JavaScript",
  css: "CSS",
  font: "Fonts",
  compression: "Text compression",
  favicon: "Favicon",
  svg: "SVG",
  audio: "Audio",
  lottie: "Lottie animations",
  model: "3D models",
};
const savingRows = web.savingShare.filter((r) => r.home >= 0.5 || r.inner >= 0.5);

const reproCmd = `npx imgtune@${m.version} scan --urls-from urls.txt --viewports iphone-15,desktop --no-cache`;
</script>

# Study: results and method

By indicozy · updated {{ m.updated }}

The study scanned {{ n(m.sites) }} sites. The charts are at [imgtune.indicozy.dev/study](https://imgtune.indicozy.dev/study).
This page gives the method, the limits and the full tables.

## Summary {#summary}

- We scanned {{ n(m.sites) }} sites on {{ scanWhen }}. Each site was checked on its homepage and up to four inner pages.
  That makes {{ n(pagesScanned) }} pages in all.
- The median homepage could save {{ pct(sum.medianEstPct) }} of its image bytes. {{ pct(sum.shareAtLeast20Pct) }} of homepages
  could save 20% or more.
- {{ pct(sum.shareAtLeast20PctFivePages) }} of sites have at least one checked page that could save 20% or more of its image bytes.
- The median site's worst checked page could save {{ pct(web.medianWorstPct.worstOf5) }}. The homepage alone gives
  {{ pct(web.medianWorstPct.home) }}.
- JavaScript is the largest part of the possible saving: {{ pct(js.home) }} on homepages and {{ pct(js.inner) }} on inner pages.
- Want a quick look at your own pages? Run the [free scan](https://imgtune.indicozy.dev/).

## Method {#method}

- The engine is imgtune {{ m.version }}, the same engine as the free hosted scan.
- Each page is measured at {{ m.viewports.length }} viewports: {{ viewportLabels }}.
- Each page is loaded once in headless Chromium and scrolled to the end.
- Inner pages are picked at random with a fixed seed. The seed makes the sample repeatable. The pages come from the sitemap:
  the `Sitemap` lines in robots.txt, `/sitemap.xml`, or the pages a sitemap index lists. Without a sitemap, they come from the
  links on the homepage. Only pages on the same host count.
- Login, cart, checkout, account, search and tag pages are skipped. robots.txt is respected.
- Each page is classified by its URL path as product, category, article or other.
- Image saving is exact re-encodes plus estimates, as a share of image bytes per view. It is the mean of the two viewports.
  Re-encodes count only when SSIMULACRA2 stays within a delta of {{ m.quality.delta }}.
- "Unused" JavaScript and CSS is the bytes of code that did not run, and the CSS rules that did not match, while the page
  loaded. Chrome coverage gives these numbers.
- A site counts for a problem when the problem is on its homepage or on any checked page. A site with no inner pages counts its
  homepage only. {{ n(web.sitesWithInner) }} of the {{ n(web.sites) }} sites had inner pages.
- The sites come from {{ web.byGroup.length }} groups: {{ groups }}. The groups are hand-picked production sites, the top
  20,000 sites in the Tranco list, and sites ranked 100,000 to 1,000,000 in Tranco. The sites use many languages.
- Duplicate hosts were removed. Sites that blocked the scan, failed, redirected away, or disallowed it in robots.txt were
  replaced. The first {{ n(m.sites) }} sites that scanned OK make the study.

## Results {#results}

### One page is not enough {#one-page}

<table class="study-table">
  <thead>
    <tr><th>Problem</th><th>Homepage only</th><th>Any checked page</th></tr>
  </thead>
  <tbody>
    <tr v-for="r in web.bySite" :key="r.key">
      <th>{{ r.label }}</th><td>{{ pct(r.home) }}</td><td>{{ pct(r.fivePages) }}</td>
    </tr>
  </tbody>
</table>

The median site's worst checked page could save {{ pct(web.medianWorstPct.worstOf5) }} of its image bytes. The homepage alone
gives {{ pct(web.medianWorstPct.home) }}.

### By page type {#by-page-type}

<table class="study-table">
  <thead>
    <tr><th>Page type</th><th>Pages</th><th>Median saving</th><th>Saving of 20% or more</th><th>Median image weight</th></tr>
  </thead>
  <tbody>
    <tr v-for="r in web.byPageType" :key="r.type">
      <th>{{ pageLabels[r.type] ?? r.type }}</th><td>{{ n(r.pages) }}</td><td>{{ pct(r.medianPct) }}</td><td>{{ pct(r.share20) }}</td><td>{{ kb(r.medianKb) }}</td>
    </tr>
  </tbody>
</table>

### By kind of site {#by-kind}

<table class="study-table">
  <thead>
    <tr><th>Kind of site</th><th>Sites</th><th>Median homepage saving</th><th>Homepage at 20% or more</th><th>Any checked page at 20% or more</th></tr>
  </thead>
  <tbody>
    <tr v-for="r in web.byGroup" :key="r.group">
      <th>{{ r.label }}</th><td>{{ n(r.sites) }}</td><td>{{ pct(r.medianPct) }}</td><td>{{ pct(r.home20) }}</td><td>{{ pct(r.five20) }}</td>
    </tr>
  </tbody>
</table>

### Where the possible saving is {#saving-share}

Each row shows the share of the possible saving that comes from one kind of file. Rows where both values are under 0.5% are left out.

<table class="study-table">
  <thead>
    <tr><th>Kind of file</th><th>Homepages</th><th>Inner pages</th></tr>
  </thead>
  <tbody>
    <tr v-for="r in savingRows" :key="r.check">
      <th>{{ savingLabels[r.check] ?? r.check }}</th><td>{{ pct(r.home) }}</td><td>{{ pct(r.inner) }}</td>
    </tr>
  </tbody>
</table>

### Everything we checked {#all-checks}

<table class="study-table">
  <thead>
    <tr><th>Check</th><th>Homepages</th><th>Inner pages</th></tr>
  </thead>
  <tbody>
    <tr v-for="c in web.checks" :key="c.key">
      <th>{{ c.label }}</th><td>{{ checkValue(c, c.home) }}</td><td>{{ checkValue(c, c.inner) }}</td>
    </tr>
  </tbody>
</table>

## Limits {#limits}

1. "Unused" JavaScript and CSS means unused during this page load. A later click or another page may need that code. Read it as
   bytes a page could avoid loading up front, not as code to delete.
2. Inner pages are a random sample of up to four per site, not the whole site. More pages would find more.
3. The scan uses two viewports only. The earlier study used six.
4. {{ n(web.clampedSites) }} homepages reported an image saving larger than all of their image bytes. This is an accounting bug
   in engine 0.4.1. Their saving is capped at 100% of their image bytes.
5. Sites behind bot walls drop out, so the sample leans toward sites without them.
6. Page weight here is images (the mean of two viewports), JavaScript, CSS and font transfer bytes. HTML, video and other
   files are not in it.
7. Of the inner pages picked, {{ n(innerNotOkCount) }} did not scan OK ({{ innerNotOkText }}). They are not in the tables.

## Earlier study {#earlier}

The first study is kept on its [own page](/study/2026-10).

## Reproduce it {#reproduce}

Run the scan on your own list of pages, one URL per line in `urls.txt`:

<pre class="study-cmd"><code>{{ reproCmd }}</code></pre>

The site list stays private, because it names sites. The flags are in the [CLI reference](/reference/cli).
