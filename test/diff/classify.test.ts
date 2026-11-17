// The diff classes of findings (classify.ts): added, grew, fixed, touched, untouched and failed, with the noise floor, the
// page-failure rule and the no-base case.
import { describe, expect, it } from "vitest";
import type { ChangedFile } from "../../src/diff/git-diff.js";
import { classifyFindings, type DiffItem } from "../../src/diff/classify.js";

const item = (page: string, key: string, bytesPerView: number, saving = 0, extra: Partial<DiffItem> = {}): DiffItem => ({
  key,
  page,
  bytesPerView,
  saving,
  ...extra,
});
const changedFile = (path: string, ranges: { start: number; end: number }[] = [], binary = false): ChangedFile => ({
  path,
  status: "modified",
  binary,
  ranges,
});
const summary = (rows: ReturnType<typeof classifyFindings>) => rows.map((r) => [r.item.key, r.class]);

describe("classifyFindings with a base", () => {
  it("puts a finding that is only in the head in added, with its size as the delta", () => {
    const rows = classifyFindings([], [item("/", "hero", 5000, 5000)], []);
    expect(rows).toEqual([{ item: item("/", "hero", 5000, 5000), class: "added", delta: 5000 }]);
  });

  it("does not add a row that claims nothing at its full size, and it cannot grow (val6 review 8)", () => {
    const noClaim = (bytes: number) => item("/", "font-tail", bytes, 0, { noClaim: true });
    const rows = classifyFindings([], [noClaim(24744)], []);
    expect(rows[0]).toMatchObject({ class: "untouched", delta: 0 });
    const grown = classifyFindings([noClaim(10000)], [noClaim(24744)], []);
    expect(grown[0]).toMatchObject({ delta: 0 });
    expect(grown[0].class).not.toBe("grew");
  });

  it("puts a finding that grew in bytes in grew, with the growth as the delta", () => {
    const rows = classifyFindings([item("/", "hero", 10000)], [item("/", "hero", 14000)], []);
    expect(rows[0]).toMatchObject({ class: "grew", delta: 4000 });
  });

  it("puts a finding whose saving grew in grew, when the saving is the larger change", () => {
    const rows = classifyFindings([item("/", "hero", 10000, 1000)], [item("/", "hero", 10000, 9000)], []);
    expect(rows[0]).toMatchObject({ class: "grew", delta: 8000 });
  });

  it("counts a difference exactly at the 2 KB floor as grew, and one byte less as not grew", () => {
    const at = classifyFindings([item("/", "a", 100000)], [item("/", "a", 102048)], []);
    expect(at[0].class).toBe("grew");
    const below = classifyFindings([item("/", "a", 100000)], [item("/", "a", 102047)], []);
    expect(below[0].class).toBe("untouched");
  });

  it("uses 1% of the base bytes when that is above the 2 KB floor", () => {
    const at = classifyFindings([item("/", "a", 500000)], [item("/", "a", 505000)], []);
    expect(at[0].class).toBe("grew");
    const below = classifyFindings([item("/", "a", 500000)], [item("/", "a", 504999)], []);
    expect(below[0].class).toBe("untouched");
  });

  it("puts a finding that is gone from the head in fixed, with a negative delta", () => {
    const rows = classifyFindings([item("/", "old", 10000)], [], []);
    expect(rows).toEqual([{ item: item("/", "old", 10000), class: "fixed", delta: -10000 }]);
  });

  it("puts a finding that shrank past the floor in fixed, and one that shrank less in untouched", () => {
    expect(classifyFindings([item("/", "a", 10000)], [item("/", "a", 5000)], [])[0]).toMatchObject({ class: "fixed", delta: -5000 });
    expect(classifyFindings([item("/", "a", 10000)], [item("/", "a", 9000)], [])[0].class).toBe("untouched");
    expect(classifyFindings([item("/", "a", 100000)], [item("/", "a", 97952)], [])[0].class).toBe("fixed");
  });

  it("pairs by page and key: the same key on another page is a different finding", () => {
    const rows = classifyFindings([item("/a", "k", 1000)], [item("/b", "k", 9000)], []);
    expect(rows.map((r) => [r.item.page, r.class])).toEqual([
      ["/b", "added"],
      ["/a", "fixed"],
    ]);
  });

  it("lists the head findings in head order, then the base findings that are gone, in base order", () => {
    const rows = classifyFindings(
      [item("/", "gone1", 4000), item("/", "kept", 1000), item("/", "gone2", 8000)],
      [item("/", "new", 3000), item("/", "kept", 1000)],
      [],
    );
    expect(summary(rows)).toEqual([
      ["new", "added"],
      ["kept", "untouched"],
      ["gone1", "fixed"],
      ["gone2", "fixed"],
    ]);
  });

  it("puts a finding that did not grow or shrink, inside a changed line range of its file, in touched", () => {
    const base = [item("/", "img", 5000, 0, { file: "src/hero.tsx", line: 12 })];
    const head = [item("/", "img", 5000, 0, { file: "src/hero.tsx", line: 12 })];
    expect(classifyFindings(base, head, [changedFile("src/hero.tsx", [{ start: 10, end: 15 }])])[0].class).toBe("touched");
    expect(classifyFindings(base, head, [changedFile("src/hero.tsx", [{ start: 16, end: 20 }])])[0].class).toBe("untouched");
  });

  it("puts a finding whose asset file changed in touched, even for a binary file with no ranges", () => {
    const base = [item("/", "hero", 5000, 0, { assetPath: "public/hero.jpg" })];
    const head = [item("/", "hero", 5000, 0, { assetPath: "public/hero.jpg" })];
    expect(classifyFindings(base, head, [changedFile("public/hero.jpg", [], true)])[0].class).toBe("touched");
  });

  it("gives grew before touched, and fixed before touched", () => {
    const changed = [changedFile("src/hero.tsx", [{ start: 1, end: 100 }])];
    const grewRow = classifyFindings([item("/", "a", 5000, 0, { file: "src/hero.tsx", line: 12 })], [item("/", "a", 9000, 0, { file: "src/hero.tsx", line: 12 })], changed);
    expect(grewRow[0].class).toBe("grew");
    const fixedRow = classifyFindings([item("/", "a", 10000, 0, { file: "src/hero.tsx", line: 12 })], [item("/", "a", 5000, 0, { file: "src/hero.tsx", line: 12 })], changed);
    expect(fixedRow[0].class).toBe("fixed");
  });

  it("does not put a finding with no line in touched on its file alone, and treats a path-list range as the whole file", () => {
    const noLine = classifyFindings([item("/", "a", 5000, 0, { file: "src/x.tsx" })], [item("/", "a", 5000, 0, { file: "src/x.tsx" })], [changedFile("src/x.tsx", [{ start: 1, end: Infinity }])]);
    expect(noLine[0].class).toBe("untouched");
    const pathList = classifyFindings([item("/", "a", 5000, 0, { file: "src/x.tsx", line: 500 })], [item("/", "a", 5000, 0, { file: "src/x.tsx", line: 500 })], [
      changedFile("src/x.tsx", [{ start: 1, end: Infinity }]),
    ]);
    expect(pathList[0].class).toBe("touched");
  });

  it("uses the floor options when they are given", () => {
    const base = [item("/", "a", 10000)];
    const head = [item("/", "a", 10200)];
    expect(classifyFindings(base, head, [])[0].class).toBe("untouched");
    expect(classifyFindings(base, head, [], { floorBytes: 100 })[0].class).toBe("grew");
    expect(classifyFindings(base, [item("/", "a", 14000)], [], { floorShare: 0.5 })[0].class).toBe("untouched");
  });
});

describe("page failure", () => {
  it("marks a finding gone from a page that failed in the head as failed, never fixed", () => {
    const rows = classifyFindings([item("/blog", "a", 10000), item("/", "b", 10000)], [], [], { failedPages: new Set(["/blog"]) });
    expect(rows.map((r) => [r.item.page, r.class])).toEqual([
      ["/blog", "failed"],
      ["/", "fixed"],
    ]);
  });

  it("marks a finding that shrank past the floor on a failed page as failed", () => {
    const rows = classifyFindings([item("/blog", "a", 10000)], [item("/blog", "a", 5000)], [], { failedPages: new Set(["/blog"]) });
    expect(rows[0].class).toBe("failed");
  });

  it("leaves added and grew findings on a failed page as they are", () => {
    const rows = classifyFindings([item("/blog", "a", 10000)], [item("/blog", "a", 14000), item("/blog", "n", 3000)], [], { failedPages: new Set(["/blog"]) });
    expect(summary(rows)).toEqual([
      ["a", "grew"],
      ["n", "added"],
    ]);
  });

  it("takes a grew finding's delta as its larger growth, even when the other metric shrank", () => {
    const rows = classifyFindings([item("/", "a", 10000, 9000)], [item("/", "a", 13000, 2000)], []);
    expect(rows[0]).toMatchObject({ class: "grew", delta: 3000 });
  });

  it("takes the 1% floor from the base bytes per view for the saving too", () => {
    const rows = classifyFindings([item("/", "a", 500000, 100000)], [item("/", "a", 500000, 103000)], []);
    expect(rows[0].class).toBe("untouched");
  });
});

describe("classifyFindings without a base", () => {
  it("gives only touched and untouched, with delta 0, and never added or fixed", () => {
    const head = [
      item("/", "in-range", 5000, 0, { file: "src/hero.tsx", line: 12 }),
      item("/", "elsewhere", 5000, 0, { file: "src/hero.tsx", line: 90 }),
      item("/", "new", 9000),
    ];
    const rows = classifyFindings(undefined, head, [changedFile("src/hero.tsx", [{ start: 10, end: 15 }])]);
    expect(rows).toEqual([
      { item: head[0], class: "touched", delta: 0 },
      { item: head[1], class: "untouched", delta: 0 },
      { item: head[2], class: "untouched", delta: 0 },
    ]);
  });
});

describe("classifyFindings options and shape", () => {
  it("passes the variant flag through on the item", () => {
    const rows = classifyFindings([], [item("/", "a", 5000, 0, { variant: true })], []);
    expect(rows[0].item.variant).toBe(true);
  });

  it("returns nothing for empty inputs", () => {
    expect(classifyFindings([], [], [])).toEqual([]);
    expect(classifyFindings(undefined, [], [])).toEqual([]);
  });
});

describe("pairing by content when the URL changed (a rebuilt chunk)", () => {
  const js = (key: string, alt: string | undefined, bytes = 90_000, page = "/") => item(page, key, bytes, 0, alt === undefined ? {} : { alt });

  it("pairs a resource whose URL changed with the one base resource of the same kind, page and content", () => {
    const base = [js("js:chunk-a.js", "js:pkg next in 7 chunks")];
    const head = [js("js:chunk-b.js", "js:pkg next in 7 chunks")];
    const rows = classifyFindings(base, head, []);
    expect(rows.map((r) => r.class)).toEqual(["untouched"]);
    expect(rows[0].item.key).toBe("js:chunk-b.js");
  });

  it("does not pair when two base resources share the content, or when the page differs", () => {
    const twice = classifyFindings([js("js:a.js", "js:same"), js("js:b.js", "js:same")], [js("js:c.js", "js:same")], []);
    expect(twice.map((r) => r.class).sort()).toEqual(["added", "fixed", "fixed"]);
    const otherPage = classifyFindings([js("js:a.js", "js:same", 90_000, "/a")], [js("js:b.js", "js:same", 90_000, "/b")], []);
    expect(otherPage.map((r) => r.class).sort()).toEqual(["added", "fixed"]);
  });

  it("still pairs a changed-URL resource by its content when its bytes changed past the floor", () => {
    const rows = classifyFindings([js("js:a.js", "js:x", 90_000)], [js("js:b.js", "js:x", 120_000)], []);
    expect(rows[0]).toMatchObject({ class: "grew", delta: 30_000 });
  });

  it("never pairs an unjoinable head item with a base item: it is not added, and a base one is not fixed", () => {
    const u = (page: string, bytes: number, extra: Partial<DiffItem> = {}) => item(page, "", bytes, 0, { unjoinable: true, ...extra });
    const rows = classifyFindings([u("/", 5314)], [u("/", 10948), u("/", 28258)], []);
    expect(rows.map((r) => r.class)).toEqual(["untouched", "untouched"]);
    expect(rows.every((r) => r.delta === 0)).toBe(true);
  });

  it("pairs duplicate keys in order: two head items with one key pair with the two base items of that key, not the first twice", () => {
    const base = [item("/", "img", 10000), item("/", "img", 50000)];
    const head = [item("/", "img", 10000), item("/", "img", 50000)];
    expect(classifyFindings(base, head, []).map((r) => r.class)).toEqual(["untouched", "untouched"]);
    const grown = classifyFindings(base, [item("/", "img", 10000), item("/", "img", 90000)], []);
    expect(grown.map((r) => r.class)).toEqual(["untouched", "grew"]);
  });

  it("counts a head duplicate with no base partner as added, and a base duplicate with no head partner as fixed", () => {
    const rows = classifyFindings([item("/", "img", 10000)], [item("/", "img", 10000), item("/", "img", 30000)], []);
    expect(rows.map((r) => r.class)).toEqual(["untouched", "added"]);
    const gone = classifyFindings([item("/", "img", 10000), item("/", "img", 30000)], [item("/", "img", 10000)], []);
    expect(gone.map((r) => r.class)).toEqual(["untouched", "fixed"]);
  });

  it("pairs a renamed chunk with the same content and compares its bytes: unchanged is untouched, grown past the floor is grew", () => {
    const named = (key: string, bytes: number) => item("/", key, bytes, 0, { alt: "js:<chunk>: 33% unused", });
    const same = classifyFindings([named("js:a/src_0il2s5b._.js", 90_000)], [named("js:b/src_6bd6eb33._.js", 90_500)], []);
    expect(same.map((r) => r.class)).toEqual(["untouched"]);
    const grown = classifyFindings([named("js:a/src_0il2s5b._.js", 90_000)], [named("js:b/src_6bd6eb33._.js", 120_000)], []);
    expect(grown[0]).toMatchObject({ class: "grew", delta: 30_000 });
  });

  it("never adds or fixes a run-level finding that has no partner, and still pairs one that has", () => {
    const run = (key: string, extra: Partial<DiffItem> = {}) => item("/", key, 2_000, 2_000, { runLevel: true, ...extra });
    const onlyHead = classifyFindings([], [run("js:never:x|/blog/*")], []);
    expect(onlyHead).toEqual([{ item: run("js:never:x|/blog/*"), class: "untouched", delta: 0 }]);
    const onlyBase = classifyFindings([run("js:never:y|/blog/*")], [], []);
    expect(onlyBase).toEqual([]);
    const both = classifyFindings([run("js:never:x|/blog/*")], [run("js:never:x|/blog/*")], []);
    expect(both.map((r) => r.class)).toEqual(["untouched"]);
  });
});
