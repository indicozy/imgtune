// The drift filter of the diff check (drift.ts, classify.ts): drift-prone resource changes are untouched unless the PR touches
// them, the --keep-drift flag turns the filter off, and the result line counts what was ignored.
import { describe, expect, it } from "vitest";
import type { ChangedFile } from "../../src/diff/git-diff.js";
import { classifyFindings, type DiffItem } from "../../src/diff/classify.js";
import { driftProneOf, registrableOf } from "../../src/diff/drift.js";
import { driftLineOf, diffLines, type DiffRun } from "../../src/diff/result.js";
import { setDiffFlag, checkDiffOptions, newDiffOptions } from "../../src/diff/flags.js";

const PAGE = "https://www.example.com/";
const resource = (url: string, kind = "js", group = false, extra: Partial<DiffItem> = {}): DiffItem => ({
  key: `${kind}:${url}`,
  page: PAGE,
  bytesPerView: 5000,
  saving: 0,
  resource: { kind, url, group },
  ...extra,
});
const changedFile = (path: string): ChangedFile => ({ path, status: "modified", binary: false, ranges: [{ start: 1, end: 100 }] });
const summary = (rows: ReturnType<typeof classifyFindings>) => rows.map((r) => [r.item.key, r.class, r.drift]);

describe("registrableOf", () => {
  it("keeps the last two labels, or three for a co.uk style name", () => {
    expect(registrableOf("cdn.example.com")).toBe("example.com");
    expect(registrableOf("www.example.co.uk")).toBe("example.co.uk");
    expect(registrableOf("example.com")).toBe("example.com");
    expect(registrableOf("localhost")).toBe("localhost");
  });
});

describe("driftProneOf", () => {
  it("flags a third-party host, and not a subdomain of the page's domain", () => {
    expect(driftProneOf(resource("https://widgets.other.net/a.js"), PAGE)).toBe("third-party");
    expect(driftProneOf(resource("https://cdn.example.com/a.js"), PAGE)).toBeUndefined();
    expect(driftProneOf(resource("https://example.com/a.js"), PAGE)).toBeUndefined();
    expect(driftProneOf(resource("/static/a.js"), PAGE)).toBeUndefined();
  });

  it("flags dev-server module paths and cache-busting queries", () => {
    const host = "https://www.example.com";
    expect(driftProneOf(resource(`${host}/node_modules/.vite/deps/chart.js?v=1a2b3c4d`), PAGE)).toBe("dev-server");
    expect(driftProneOf(resource(`${host}/@vite/client`), PAGE)).toBe("dev-server");
    expect(driftProneOf(resource(`${host}/@fs/src/app.ts`), PAGE)).toBe("dev-server");
    expect(driftProneOf(resource(`${host}/@id/virtual:thing`), PAGE)).toBe("dev-server");
    expect(driftProneOf(resource(`${host}/@react-refresh`), PAGE)).toBe("dev-server");
    expect(driftProneOf(resource(`${host}/.svelte-kit/generated/root.js`), PAGE)).toBe("dev-server");
    expect(driftProneOf(resource(`${host}/_next/static/__turbopack_chunk.js`), PAGE)).toBe("dev-server");
    expect(driftProneOf(resource(`${host}/assets/app.js?t=1700000000`), PAGE)).toBe("dev-server");
    expect(driftProneOf(resource(`${host}/assets/app.css?v=ab12cd34`), PAGE)).toBe("dev-server");
  });

  it("does not flag a plain hashed build file or a version query on other types", () => {
    expect(driftProneOf(resource("https://www.example.com/assets/app.3f9a1c.js"), PAGE)).toBeUndefined();
    expect(driftProneOf(resource("https://www.example.com/img/logo.png?v=ab12cd34", "js"), PAGE)).toBeUndefined();
  });

  it("flags a font, and a JS or CSS group, and nothing else", () => {
    expect(driftProneOf(resource("https://www.example.com/f/inter.woff2", "font"), PAGE)).toBe("font");
    expect(driftProneOf(resource("https://www.example.com/a.js", "js", true), PAGE)).toBe("group");
    expect(driftProneOf(resource("https://www.example.com/a.css", "css", true), PAGE)).toBe("group");
    expect(driftProneOf(resource("https://www.example.com/a.js", "js", false), PAGE)).toBeUndefined();
  });

  it("never flags an image or a video", () => {
    const image: DiffItem = { key: "img", page: PAGE, bytesPerView: 9000, saving: 4000 };
    expect(driftProneOf(image, PAGE)).toBeUndefined();
    const video: DiffItem = { key: "video:x", page: PAGE, bytesPerView: 1, saving: 0, assetPath: "public/x.mp4" };
    expect(driftProneOf(video, PAGE)).toBeUndefined();
  });
});

describe("classifyFindings with the drift filter", () => {
  it("makes a dev-server chunk that is only in the head untouched, with its reason", () => {
    const chunk = resource("https://www.example.com/node_modules/.vite/deps/x.js?v=deadbeef");
    expect(summary(classifyFindings([], [chunk], []))).toEqual([[chunk.key, "untouched", "dev-server"]]);
  });

  it("keeps a touched drift-prone finding as added, as before", () => {
    const chunk = resource("https://www.example.com/node_modules/.vite/deps/x.js?v=deadbeef", "js", false, { file: "src/app.ts", line: 4 });
    expect(summary(classifyFindings([], [chunk], [changedFile("src/app.ts")]))).toEqual([[chunk.key, "added", undefined]]);
  });

  it("makes a font that grew untouched, and keeps a touched font grew", () => {
    const base = [resource("https://www.example.com/f/inter.woff2", "font", false, { bytesPerView: 10000 })];
    const head = [resource("https://www.example.com/f/inter.woff2", "font", false, { bytesPerView: 40000 })];
    expect(summary(classifyFindings(base, head, []))).toEqual([[head[0].key, "untouched", "font"]]);
    const touched = head.map((h) => ({ ...h, assetPath: "public/f/inter.woff2" }));
    expect(summary(classifyFindings(base, touched, [changedFile("public/f/inter.woff2")]))).toEqual([[touched[0].key, "grew", undefined]]);
  });

  it("makes a vanished group finding untouched, not fixed", () => {
    const base = [resource("https://www.example.com/a.js", "js", true, { bytesPerView: 20000, saving: 5000 })];
    expect(summary(classifyFindings(base, [], []))).toEqual([[base[0].key, "untouched", "group"]]);
  });

  it("keeps the change when the filter is off", () => {
    const base = [resource("https://www.example.com/f/inter.woff2", "font", false, { bytesPerView: 10000 })];
    const head = [resource("https://www.example.com/f/inter.woff2", "font", false, { bytesPerView: 40000 })];
    expect(summary(classifyFindings(base, head, [], { keepDrift: true }))).toEqual([[head[0].key, "grew", undefined]]);
    const chunk = resource("https://www.example.com/node_modules/.vite/deps/x.js?v=deadbeef");
    expect(summary(classifyFindings([], [chunk], [], { keepDrift: true }))).toEqual([[chunk.key, "added", undefined]]);
  });

  it("leaves a real first-party JS change as grew", () => {
    const base = [resource("https://www.example.com/assets/app.js", "js", false, { bytesPerView: 10000 })];
    const head = [resource("https://www.example.com/assets/app.js", "js", false, { bytesPerView: 30000 })];
    expect(summary(classifyFindings(base, head, []))).toEqual([[head[0].key, "grew", undefined]]);
  });
});

describe("the drift count line", () => {
  const run = (findings: ReturnType<typeof classifyFindings>): DiffRun => ({
    base: "base-scan x",
    head: "head",
    since: "main",
    pages: [{ url: PAGE, reasons: ["test"] }],
    findings,
    unmapped: [],
    capped: [],
    siteWide: [],
    noBase: false,
  });

  it("counts the ignored changes by reason, largest first", () => {
    const head = [
      resource("https://www.example.com/node_modules/.vite/a.js?v=deadbeef"),
      resource("https://www.example.com/node_modules/.vite/b.js?v=deadbeef"),
      resource("https://other.net/x.js"),
      resource("https://www.example.com/f/inter.woff2", "font"),
    ];
    const rows = classifyFindings([], head, []);
    expect(driftLineOf(run(rows))).toBe("4 drift-prone resource changes ignored: dev-server 2, font 1, third-party 1");
    expect(diffLines(run(rows), "text")[1]).toBe("base: base-scan x");
    expect(diffLines(run(rows), "text")[2]).toBe("4 drift-prone resource changes ignored: dev-server 2, font 1, third-party 1");
  });

  it("has no line when nothing was ignored", () => {
    expect(driftLineOf(run(classifyFindings([], [resource("https://www.example.com/a.js")], [])))).toBeUndefined();
    expect(driftLineOf(run([]))).toBeUndefined();
  });

  it("uses the singular for one change", () => {
    const rows = classifyFindings([], [resource("https://other.net/x.js")], []);
    expect(driftLineOf(run(rows))).toBe("1 drift-prone resource change ignored: third-party 1");
  });
});

describe("--keep-drift", () => {
  it("needs a diff source, like the other diff flags", () => {
    const options = newDiffOptions();
    setDiffFlag(options, "--since", "main");
    options.keepDrift = true;
    expect(() => checkDiffOptions(options)).not.toThrow();
    const bare = newDiffOptions();
    bare.keepDrift = true;
    expect(() => checkDiffOptions(bare)).toThrow("--keep-drift");
  });
});

describe("driftProneOf: source modules a dev server serves", () => {
  const host = "https://www.example.com";
  it("flags a JS or CSS source module by its extension, query ignored", () => {
    expect(driftProneOf(resource(`${host}/src/lib/a.svelte?x=y`), PAGE)).toBe("dev-server");
    expect(driftProneOf(resource(`${host}/src/routes/(app)/(layout)/blocks/[category]/+page.ts`), PAGE)).toBe("dev-server");
    expect(driftProneOf(resource(`${host}/src/components/B.vue`), PAGE)).toBe("dev-server");
    expect(driftProneOf(resource(`${host}/src/components/C.tsx`), PAGE)).toBe("dev-server");
    expect(driftProneOf(resource(`${host}/src/styles/a.scss`, "css"), PAGE)).toBe("dev-server");
    expect(driftProneOf(resource(`${host}/src/styles/a%2Eless`, "css"), PAGE)).toBe("dev-server");
  });

  it("does not flag a built .js, .mjs or .css by extension", () => {
    expect(driftProneOf(resource(`${host}/assets/app.js`), PAGE)).toBeUndefined();
    expect(driftProneOf(resource(`${host}/assets/app.mjs`), PAGE)).toBeUndefined();
    expect(driftProneOf(resource(`${host}/assets/app.css`, "css"), PAGE)).toBeUndefined();
  });

  it("does not flag a source extension on an image", () => {
    expect(driftProneOf(resource(`${host}/img/a.svelte`, "image"), PAGE)).toBeUndefined();
  });
});

describe("classifyFindings: a source module", () => {
  const module = (extra: Partial<DiffItem> = {}) => resource("https://www.example.com/src/lib/a.svelte?flattened=nova", "js", false, extra);

  it("makes an added module untouched, with the dev-server reason", () => {
    const head = [module()];
    expect(summary(classifyFindings([], head, []))).toEqual([[head[0].key, "untouched", "dev-server"]]);
  });

  it("keeps the same module added when the PR changed its source file", () => {
    const head = [module({ assetPath: "src/lib/a.svelte" })];
    expect(summary(classifyFindings([], head, [changedFile("src/lib/a.svelte")]))).toEqual([[head[0].key, "added", undefined]]);
  });
});
