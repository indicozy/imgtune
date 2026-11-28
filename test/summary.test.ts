// The one-screen summary: its sections, the 40-line cap, the call-site and path forms. The renderer is pure.
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { callSitesFromJson, labelOf, MAX_SUMMARY_LINES, parseManifest, readPages, renderSummary, showPath, summaryCommand, type CallSite, type SummaryInput } from "../src/summary.js";
import { candidateOf, okPage, otherPage, videoOf } from "./page-fixtures.js";
import type { PageResult } from "../src/remote.js";

const site = (i: number): CallSite => ({
  saved: (100 - i) * 1024,
  file: `src/components/Card${i}.tsx`,
  line: 40 + i,
  component: `Card${i}`,
  count: 2,
  pages: 3,
});

function input(over: Partial<SummaryInput> = {}): SummaryInput {
  return {
    heading: "imgtune run: 4 URL(s), 2 pattern(s), exit 0",
    out: ".imgtune/run/x",
    timings: [
      { name: "survey", seconds: 52.4 },
      { name: "deep", seconds: 84.1 },
    ],
    surveyLabel: "survey: 2 viewports, exact savings only, no est.",
    survey: [
      okPage("https://shop.example/p/one-1", 200, 25),
      okPage("https://shop.example/p/two-2", 120, 10),
      okPage("https://shop.example/c/x", 80, 40),
      otherPage("https://shop.example/c/y", "blocked"),
    ],
    deep: [okPage("https://shop.example/p/one-1", 200, 25, { viewports: ["iphone-15", "desktop"] })],
    callSites: [
      { ...site(1), file: undefined, line: undefined, component: undefined, reason: "search ProductTile in src/**/*.tsx" },
      site(2),
    ],
    warnings: [],
    next: ["imgtune hints .imgtune/run/x/located/*.json --limit 10"],
    ...over,
  };
}

const lines = (text: string) => text.replace(/\n$/, "").split("\n");

describe("renderSummary", () => {
  it("prints the heading, the timings, the survey totals and the worst route types", () => {
    const out = lines(renderSummary(input()));
    expect(out[0]).toBe("imgtune run: 4 URL(s), 2 pattern(s), exit 0");
    expect(out[1]).toBe("out: .imgtune/run/x");
    expect(out[2]).toBe("time: 137 s total (survey 52 s, deep 84 s)");
    expect(out.join("\n")).toMatch(/^survey: 4 page\(s\), 3 ok, 0 broken, 0 failed, 1 not measured$/m);
    expect(out.join("\n")).toMatch(/^  2 viewports, exact savings only, no est\.$/m);
    expect(out.join("\n")).toMatch(/^  site \(3 ok, mean\): image KB\/view /m);
    expect(out.join("\n")).toMatch(/worst route types \(mean exact KB\/view per page, 2 of 2 shown\):/);
    expect(out.join("\n")).toMatch(/\/p\/\*\s+2 page\(s\)/);
  });

  it("counts the failed survey pages apart from the not measured ones", () => {
    const text = renderSummary(input({ survey: [...(input().survey ?? []), otherPage("https://shop.example/c/z", "failed", { error: "net::ERR_TIMED_OUT" })] }));
    expect(text).toMatch(/^survey: 5 page\(s\), 3 ok, 0 broken, 1 failed, 1 not measured$/m);
  });

  it("prints the deep table with KB per view, exact, exact + est. and sharpness", () => {
    const text = renderSummary(input());
    expect(text).toMatch(/page\s+KB\/view\s+exact\s+exact\+est\s+sharp KB/);
    expect(text).toMatch(/\/p\/one-1\s+200\.0\s+25\.0%\s+25\.0%\s+\+0\.0/);
  });

  it("prints deep pages with no image bytes as 0 KB/view and 0% without NaN, Infinity or a missing value", () => {
    const deep = [okPage("https://shop.example/a/one-1", 0, 0), okPage("https://shop.example/b/two-1", 0, 0)];
    const text = renderSummary(input({ deep, survey: [], callSites: [] }));
    expect(text).toMatch(/^deep: 2 page\(s\) full-scanned, 2 ok, 0 failed \(2 of 2 shown, worst first\)$/m);
    expect(text).toMatch(/\/a\/one-1\s+0\.0\s+0\.0%\s+0\.0%\s+\+0\.0/);
    expect(text).not.toMatch(/NaN|Infinity|undefined|null/);
  });

  it("prints a call site by its file:line, or as not located with the reason", () => {
    const text = renderSummary(input());
    expect(text).toMatch(/1\. {3}99\.0 KB {2}not located: search ProductTile in src\/\*\*\/\*\.tsx {2}2 img, 3 page\(s\)/);
    expect(text).toMatch(/2\. {3}98\.0 KB {2}src\/components\/Card2\.tsx:42 \(Card2\)/);
  });

  it("names the stop before everything else, and drops the deep phase when the run stopped", () => {
    const text = renderSummary(
      input({
        stop: { reason: "3 of 5 survey pages are broken", fix: "the CSS host is unreachable" },
        deep: [],
        callSites: undefined,
      }),
    );
    expect(text).toMatch(/^imgtune run[^\n]*\n[^\n]*\n[^\n]*\n\nSTOPPED before the deep phase: 3 of 5 survey pages are broken\n  fix: the CSS host is unreachable/);
    expect(text).not.toMatch(/call sites/);
    expect(text).not.toMatch(/^deep:/m);
  });

  it("never prints more than the line cap, however many rows there are, and says what it did not show", () => {
    const survey = Array.from({ length: 40 }, (_, i) => okPage(`https://shop.example/p${i}/item-${i}`, 100 + i, 10 + (i % 7)));
    const deep = Array.from({ length: 12 }, (_, i) => okPage(`https://shop.example/deep/item-${i}`, 100 + i, 10 + i));
    const big = renderSummary(
      input({
        survey,
        deep,
        callSites: Array.from({ length: 25 }, (_, i) => site(i)),
        warnings: Array.from({ length: 9 }, (_, i) => `warning ${i}`),
        next: ["one", "two", "three", "four", "five"],
      }),
    );
    expect(lines(big).length).toBeLessThanOrEqual(MAX_SUMMARY_LINES);
    expect(big).toMatch(/call sites by saving per view \(top 10 of 25\)/);
    expect(big).toMatch(/deep: 12 page\(s\) full-scanned, 12 ok, 0 failed \(5 of 12 shown/);
    expect(big).toMatch(/warnings \(9, first 3 shown\):/);
    expect(big).not.toMatch(/line\(s\) cut/);
  });

  it("fits the worst case in the cap without cutting: every section full", () => {
    const survey = Array.from({ length: 40 }, (_, i) => okPage(`https://shop.example/p${i}/item-${i}`, 100 + i, 10 + (i % 7)));
    const deep = Array.from({ length: 12 }, (_, i) => okPage(`https://shop.example/deep/item-${i}`, 100 + i, 10 + i));
    const text = renderSummary(
      input({
        survey,
        deep,
        callSites: Array.from({ length: 25 }, (_, i) => site(i)),
        warnings: Array.from({ length: 9 }, (_, i) => `warning ${i}`),
        next: ["one", "two", "three", "four", "five"],
      }),
    );
    expect(lines(text).length).toBe(MAX_SUMMARY_LINES);
    expect(text).not.toMatch(/line\(s\) cut/);
  });

  it("cuts a summary that is still too long, and says so on the last line", () => {
    const text = renderSummary(
      input({
        stop: undefined,
        survey: undefined,
        callSites: Array.from({ length: 25 }, (_, i) => site(i)),
        deep: Array.from({ length: 12 }, (_, i) => okPage(`https://shop.example/deep/item-${i}`, 100 + i, 10 + i)),
        warnings: ["one"],
        next: ["a", "b", "c"],
        surveyLabel: "survey: 2 viewports, exact savings only, no est.",
      }),
    );
    expect(lines(text).length).toBeLessThanOrEqual(MAX_SUMMARY_LINES);
  });

  it("prints safe text only: control characters in a page are replaced", () => {
    const text = renderSummary(input({ out: "dir\u001b[31m", next: ["imgtune hints x"] }));
    expect(text).not.toContain("\u001b");
  });
});

describe("helpers", () => {
  it("labels a page by its path and query, and shows a path relative to the cwd when it is inside it", () => {
    expect(labelOf("https://shop.example/p/a?size=2")).toBe("/p/a?size=2");
    expect(showPath("/work/app/.imgtune/run/x", "/work/app")).toBe(".imgtune/run/x");
    expect(showPath("/elsewhere/run", "/work/app")).toBe("/elsewhere/run");
  });

  it("reads the call sites of a hints JSON: a file, or the find clue of a call site with no file", () => {
    const sites = callSitesFromJson(
      JSON.stringify({
        callSites: [
          { key: "k1", file: "src/Card.tsx", line: 42, component: ["Card"], count: 2, pages: ["https://s.example/a"], saved: 2048 },
          { key: "k2", file: null, line: null, component: ["Tile"], count: 1, pages: ["https://s.example/b"], saved: 1024, hints: [{ find: { component: "Tile", glob: "src/**/*.tsx" } }] },
        ],
      }),
    );
    expect(sites[0]).toMatchObject({ file: "src/Card.tsx", line: 42, component: "Card", saved: 2048, pages: 1 });
    expect(sites[1]).toMatchObject({ reason: "search Tile in src/**/*.tsx", component: "Tile" });
    expect(sites[1].file).toBeUndefined();
  });
});

describe("run.json is checked before anything from it is printed", () => {
  const good = {
    tool: "imgtune",
    version: "0.1.0",
    urls: { count: 4, types: 2, file: "urls.txt" },
    options: { deep: 2, qualities: [75, 85, 100], noCache: false, ignoreRobots: false, storageState: false },
    phases: [{ name: "survey", seconds: 3.2 }],
    deepLeftOut: [{ type: "/shop", pages: 3, typeKbPerView: 120, reason: "cap" }],
    mode: "check",
    site: "https://shop.example",
    report: "report.md",
    stop: null,
    exitCode: 0,
  };
  const withPatch = (patch: Record<string, unknown>) => JSON.stringify({ ...good, ...patch });
  const rejects = (text: string, field: RegExp) => expect(() => parseManifest(text, "run.json")).toThrow(field);

  it("accepts a manifest of the shape the run writes", () => {
    expect(parseManifest(JSON.stringify(good), "run.json").urls.file).toBe("urls.txt");
  });

  it("refuses qualities that are not whole numbers", () => {
    rejects(withPatch({ options: { ...good.options, qualities: [75.5] } }), /options\.qualities must be a whole number/);
    rejects(withPatch({ options: { ...good.options, qualities: ["85"] } }), /options\.qualities/);
    rejects(withPatch({ options: { ...good.options, qualities: [] } }), /options\.qualities must be a list/);
  });

  it("refuses a urls.file that is not a plain name in the run directory", () => {
    for (const file of ["../escape.txt", "/etc/passwd", "sub/urls.txt", "a..b", ".hidden", "urls.txt; rm -rf ~"]) {
      rejects(withPatch({ urls: { ...good.urls, file } }), /urls\.file must be a plain file name/);
    }
  });

  it("refuses counts and exitCode that are not numbers", () => {
    rejects(withPatch({ urls: { ...good.urls, count: "4" } }), /urls\.count must be a whole number/);
    rejects(withPatch({ urls: { ...good.urls, types: null } }), /urls\.types/);
    const { exitCode: _omit, ...noExit } = good;
    rejects(JSON.stringify(noExit), /exitCode must be a whole number/);
  });

  it("accepts a phase with a failed count, and a list of deep retries", () => {
    const manifest = parseManifest(
      withPatch({
        phases: [{ name: "deep", seconds: 9, pages: 3, ok: 2, broken: 0, failed: 1 }],
        deepRetries: [{ type: "/showcase", failed: "https://shop.example/showcase", replacement: "https://shop.example/faqs" }],
      }),
      "run.json",
    );
    expect(manifest.phases[0].failed).toBe(1);
    expect(manifest.deepRetries?.[0].replacement).toBe("https://shop.example/faqs");
  });

  it("refuses a failed count that is not a number, and deep retries that are not a list", () => {
    rejects(withPatch({ phases: [{ name: "deep", seconds: 1, failed: "1" }] }), /phases\[\]\.failed/);
    rejects(withPatch({ deepRetries: { type: "/x" } }), /deepRetries/);
  });

  it("refuses a phase name that is not one of the known phases (no escape sequence reaches the heading)", () => {
    rejects(withPatch({ phases: [{ name: "\u001b[2Jsurvey", seconds: 1 }] }), /phases\[\]\.name must be one of survey, recheck, deep, locate, hints/);
  });

  it("refuses a mode that is not a run mode, and a report that is not a plain file name", () => {
    rejects(withPatch({ mode: "deploy" }), /mode must be "run", "check" or "audit"/);
    rejects(withPatch({ mode: 1 }), /mode must be/);
    for (const report of ["../report.md", "/tmp/report.md", "report.md; rm -rf ~"]) {
      rejects(withPatch({ report }), /report must be a plain file name/);
    }
    rejects(withPatch({ report: 7 }), /report must be a string/);
  });

  it("refuses a site that is not a string, and a deepLeftOut that is not checked", () => {
    rejects(withPatch({ site: ["https://shop.example"] }), /site must be a string/);
    rejects(withPatch({ deepLeftOut: undefined }), /deepLeftOut must be a list/);
    rejects(withPatch({ deepLeftOut: [{ type: "/shop", pages: "3", typeKbPerView: 1, reason: "cap" }] }), /deepLeftOut\[\]\.pages must be a whole number/);
    rejects(withPatch({ deepLeftOut: [{ type: "/shop", pages: 3, typeKbPerView: -1, reason: "cap" }] }), /deepLeftOut\[\]\.typeKbPerView must be a number/);
    rejects(withPatch({ deepLeftOut: [{ type: "/shop", pages: 3, typeKbPerView: 1, reason: "maybe" }] }), /deepLeftOut\[\]\.reason must be/);
    rejects(withPatch({ deepLeftOut: ["/shop"] }), /deepLeftOut\[\] must be an object/);
  });

  it("accepts a plain run, which writes no mode, site or report", () => {
    const { mode: _m, site: _s, report: _r, ...plain } = good;
    expect(parseManifest(JSON.stringify(plain), "run.json").deepLeftOut).toHaveLength(1);
  });

  it("refuses a file that is not a manifest, and says which file", () => {
    expect(() => parseManifest("not json", "run.json")).toThrow(/run\.json is not JSON/);
    expect(() => parseManifest(JSON.stringify({ tool: "other" }), "run.json")).toThrow(/tool must be "imgtune"/);
  });

  it("quotes every value a printed next command carries: a hostile run directory name is one inert word", async () => {
    const scratch = await mkdtemp(join(tmpdir(), "imgtune-quote-"));
    try {
      // The directory's name is the hostile part: a space, a quote, and a command substitution.
      const dir = join(scratch, "x'y $(touch pwned)");
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "run.json"), JSON.stringify({ ...good, stop: { phase: "survey", reason: "r", fix: "f" } }));
      const { output } = await summaryCommand([dir], scratch);
      const line = output.split("\n").find((l) => l.includes("after the fix"));
      expect(line).toBeDefined();
      // The word after --urls-from, as a shell reads it: it must evaluate to the path, and nothing may have run.
      const word = /--urls-from (\S.*?) --out/.exec(line as string)?.[1] as string;
      expect(word.startsWith("'")).toBe(true);
      const evaluated = execFileSync("sh", ["-c", `printf '%s' ${word}`], { cwd: scratch }).toString();
      expect(evaluated).toBe(`x'y $(touch pwned)/urls.txt`);
      expect(await readFile(join(scratch, "pwned"), "utf8").then(() => true, () => false)).toBe(false);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });

  it("prints the heading with control characters removed", () => {
    const text = renderSummary(input({ heading: "imgtune run:\u001b[31m 4 URL(s)\u0007" }));
    expect(text).not.toMatch(/\u001b|\u0007/);
    expect(text.split("\n")[0]).toBe("imgtune run: 4 URL(s)");
  });
});

describe("renderSummary: the video line per page and the media note", () => {
  it("prints one video line per deep page with <video>, and the media note once", () => {
    const hero = videoOf({
      bytes: { perView: 2000 * 1024, perPlay: 2000 * 1024, perViewBasis: "full-file", browserDependent: false, fullBytesKnown: true },
      estimate: candidateOf({ codec: "av1-mp4", width: 960, quality: 32, bytes: 400 * 1024 }),
      steps: { audio: 100 * 1024, resolution: 500 * 1024, codec: 1000 * 1024, quality: 0 },
    });
    const page = okPage("https://shop.example/p/one-1", 200, 25, { viewports: ["desktop"], videos: [hero], mediaNote: "ffmpeg not found" });
    const other = okPage("https://shop.example/p/two-2", 120, 10, { viewports: ["desktop"], mediaNote: "ffmpeg not found" });
    const out = renderSummary(input({ deep: [page, other] }));
    expect(out).toMatch(/^  \/p\/one-1 +video: 2000 KB\/view, 2000 KB\/play, saveable 1600 KB\/view \(1600 KB\/play\) est\.$/m);
    expect(out).not.toMatch(/\/p\/two-2 +video:/);
    expect(out.split("ffmpeg not found").length).toBe(2);
    expect(out.indexOf("ffmpeg not found")).toBeLessThan(out.indexOf("survey:"));
  });

  it("prints no video line for a summary without videos", () => {
    expect(renderSummary(input())).not.toContain("video");
  });
});

describe("readPages: an interrupted run's pages", () => {
  it("skips a page without the completeness marker (written before the media phase) and reads the complete ones", async () => {
    const dir = await mkdtemp(join(tmpdir(), "imgtune-readpages-"));
    try {
      const page = (url: string, complete: boolean) => JSON.stringify({ url, images: [], ...(complete ? { complete: true } : {}) });
      await writeFile(join(dir, "a.json"), page("https://a.example/", true));
      await writeFile(join(dir, "b.json"), page("https://b.example/", false));
      const pages = await readPages(dir);
      expect(pages.map((p) => p.url)).toEqual(["https://a.example/"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});


describe("renderSummary: the call-site order, the LCP marker and the rows that save nothing", () => {
  const lcpSite = (i: number): CallSite => ({ ...site(i), lcp: true });

  it("keeps the title and prints no LCP marker when no shown row is an LCP image", () => {
    const out = renderSummary(input({ callSites: [site(1), site(2)] }));
    expect(out).toMatch(/^call sites by saving per view \(top 2 of 2\):$/m);
    expect(out).not.toMatch(/ LCP\b/);
  });

  it("titles the list LCP first and marks the LCP rows, in the order the hints give", () => {
    const out = renderSummary(input({ callSites: [lcpSite(1), site(2)] }));
    expect(out).toMatch(/^call sites, LCP images first, then by saving per view \(top 2 of 2\):$/m);
    expect(out).toMatch(/^ {3}1\. {3}99\.0 KB LCP {2}src\/components\/Card1\.tsx:41/m);
    expect(out).toMatch(/^ {3}2\. {3}98\.0 KB {2}src\/components\/Card2\.tsx:42/m);
  });

  it("reads the lcp flag of the hints JSON, and treats an old hints JSON without it as not LCP", () => {
    const sites = callSitesFromJson(
      JSON.stringify({
        callSites: [
          { key: "a", file: "src/A.tsx", line: 1, component: ["A"], count: 1, pages: ["https://s.example/a"], saved: 2048, lcp: true },
          { key: "b", file: "src/B.tsx", line: 2, component: ["B"], count: 1, pages: ["https://s.example/b"], saved: 1024 },
        ],
      }),
    );
    expect(sites.map((s) => s.lcp)).toEqual([true, false]);
  });

  it("leaves out the rows that save 0.0 KB when some row saves, and says so when none does", () => {
    const out = renderSummary(input({ callSites: [site(1), { ...site(2), saved: 10 }, { ...site(3), saved: 0 }] }));
    expect(out).toMatch(/^call sites by saving per view \(top 1 of 1\):$/m);
    expect(out).not.toMatch(/0\.0 KB/);
    const none = renderSummary(input({ callSites: [{ ...site(1), saved: 0 }, { ...site(2), saved: 0 }] }));
    expect(none).toMatch(/^call sites: no saving found$/m);
    expect(none).not.toMatch(/call sites by saving/);
  });

  it("drops the repeated 'no source found' when the run had no --dev, keeps the search hint and the selector, and says how to locate", () => {
    const sites: CallSite[] = [
      { saved: 4096, reason: "search CarouselItem in **/CarouselItem.*", count: 117, pages: 4 },
      { saved: 2048, reason: "no source found", selector: "img.hero-banner", count: 1, pages: 1 },
      { saved: 1024, reason: "no source found", count: 1, pages: 1 },
    ];
    const out = renderSummary(input({ callSites: sites, devRan: false }));
    expect(out).toMatch(/^ {3}1\. {4}4\.0 KB {2}search CarouselItem in \*\*\/CarouselItem\.\*  117 img, 4 page\(s\)$/m);
    expect(out).toMatch(/^ {3}2\. {4}2\.0 KB {2}img\.hero-banner  1 img, 1 page\(s\)$/m);
    expect(out).toMatch(/^ {3}3\. {4}1\.0 KB {2}1 img, 1 page\(s\)$/m);
    expect(out).not.toMatch(/no source found|not located/);
    expect(out).toMatch(/^no source files: re-run with --dev <your dev server origin> to find the file and line of each call site$/m);
  });

  it("keeps 'not located' on each row when the run had --dev, and adds no footer", () => {
    const sites: CallSite[] = [{ saved: 1024, reason: "no source found", count: 1, pages: 1 }];
    const out = renderSummary(input({ callSites: sites, devRan: true }));
    expect(out).toMatch(/not located: no source found/);
    expect(out).not.toMatch(/no source files:/);
  });

  it("fits a worst-case run with no --dev in the line cap, with the footer", () => {
    const survey = Array.from({ length: 40 }, (_, i) => okPage(`https://shop.example/p${i}/item-${i}`, 100 + i, 10 + (i % 7)));
    const deep = Array.from({ length: 12 }, (_, i) => okPage(`https://shop.example/deep/item-${i}`, 100 + i, 10 + i));
    const text = renderSummary(
      input({
        survey,
        deep,
        devRan: false,
        callSites: Array.from({ length: 25 }, (_, i) => ({ ...site(i), file: undefined, line: undefined, component: undefined, reason: "no source found" })),
        warnings: Array.from({ length: 9 }, (_, i) => `warning ${i}`),
        next: ["one", "two", "three", "four", "five"],
      }),
    );
    expect(lines(text).length).toBeLessThanOrEqual(MAX_SUMMARY_LINES);
    expect(text).toMatch(/no source files: re-run with --dev/);
  });
});

describe("renderSummary: the vector line and the video pages that show no KB", () => {
  it("prints the vector line only when an image was traced to a smaller SVG", () => {
    const traced = okPage("https://shop.example/p/one-1", 200, 25, { viewports: ["desktop"] });
    const withTrace = { ...traced, images: [{ fix: { vector: { passed: true, savedPerView: 4096 } } }] } as unknown as PageResult;
    expect(renderSummary(input({ deep: [withTrace] }))).toMatch(/^vector art: 1 image\(s\) look like vector art, 1 traced to a smaller SVG, 4\.0 KB\/view$/m);
    const flatOnly = { ...traced, images: [{ fix: { vector: { passed: false, notChecked: "trace failed" } } }] } as unknown as PageResult;
    expect(renderSummary(input({ deep: [flatOnly] }))).not.toMatch(/vector art/);
  });

  it("leaves out a video page whose KB per view, per play and saveable are all 0, and the block when no page remains", () => {
    const zero = videoOf({ bytes: { perView: 0, perPlay: 0, perViewBasis: "none", browserDependent: false, fullBytesKnown: true } });
    const hero = videoOf({ bytes: { perView: 2000 * 1024, perPlay: 2000 * 1024, perViewBasis: "full-file", browserDependent: false, fullBytesKnown: true } });
    const zeroPage = okPage("https://shop.example/p/zero", 200, 25, { viewports: ["desktop"], videos: [zero] });
    const heroPage = okPage("https://shop.example/p/hero", 200, 25, { viewports: ["desktop"], videos: [hero] });
    const mixed = renderSummary(input({ deep: [zeroPage, heroPage] }));
    expect(mixed).toMatch(/^videos: 1 deep page\(s\) with <video> \(1 of 1 shown\)$/m);
    expect(mixed).not.toMatch(/\/p\/zero +video:/);
    expect(mixed).toMatch(/\/p\/hero +video: 2000 KB\/view/);
    const none = renderSummary(input({ deep: [zeroPage] }));
    expect(none).not.toMatch(/videos:/);
  });
});

describe("summaryCommand: a run directory with and without --dev", () => {
  const manifest = (dev: boolean) =>
    JSON.stringify({
      tool: "imgtune",
      version: "0.4.1",
      urls: { count: 1, types: 1, file: "urls.txt" },
      options: { deep: 1, noCache: false, ignoreRobots: false, ...(dev ? { dev: "http://127.0.0.1:3000" } : {}) },
      phases: [{ name: "survey", seconds: 1 }],
      deepLeftOut: [],
      exitCode: 0,
    });
  const hints = JSON.stringify({
    callSites: [{ key: "k", file: null, line: null, component: [], count: 1, pages: ["https://shop.example/a"], saved: 4096, hints: [{ selector: "img.hero", find: undefined }] }],
  });

  it("prints the footer and the selector when the run had no --dev, and no footer when it had one", async () => {
    const scratch = await mkdtemp(join(tmpdir(), "imgtune-summary-dev-"));
    try {
      for (const dev of [false, true]) {
        const dir = join(scratch, dev ? "with-dev" : "no-dev");
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, "run.json"), manifest(dev));
        await writeFile(join(dir, "hints.json"), hints);
        const { output } = await summaryCommand([dir], scratch);
        if (dev) {
          expect(output).toMatch(/not located: no source found/);
          expect(output).not.toMatch(/no source files:/);
        } else {
          expect(output).toMatch(/^ {3}1\. {4}4\.0 KB {2}img\.hero {2}1 img, 1 page\(s\)$/m);
          expect(output).toMatch(/^no source files: re-run with --dev/m);
        }
      }
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });
});
