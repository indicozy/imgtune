import { describe, expect, it } from "vitest";
import {
  complementOf,
  coverageByFile,
  mergeUsed,
  sizeOf,
  unusedBytes,
  usedRangesCss,
  usedRangesJs,
  type CssEntry,
  type JsEntry,
} from "../../src/js/coverage.js";

const text = "x".repeat(100);

describe("usedRangesJs", () => {
  it("cuts the count-0 holes of nested blocks out of their parent range", () => {
    const entry: JsEntry = {
      url: "https://site.test/app.js",
      text,
      functions: [
        {
          functionName: "",
          isBlockCoverage: true,
          ranges: [
            { startOffset: 0, endOffset: 100, count: 1 },
            { startOffset: 10, endOffset: 30, count: 1 },
            { startOffset: 15, endOffset: 20, count: 0 },
          ],
        },
        { functionName: "neverCalled", isBlockCoverage: false, ranges: [{ startOffset: 60, endOffset: 80, count: 0 }] },
      ],
    };
    expect(usedRangesJs(entry)).toEqual([
      { start: 0, end: 15 },
      { start: 20, end: 60 },
      { start: 80, end: 100 },
    ]);
  });

  it("gives the same result whatever order the functions are listed in", () => {
    const fns = [
      { functionName: "a", isBlockCoverage: false, ranges: [{ startOffset: 0, endOffset: 50, count: 0 }] },
      { functionName: "b", isBlockCoverage: true, ranges: [{ startOffset: 0, endOffset: 100, count: 1 }, { startOffset: 40, endOffset: 45, count: 0 }] },
    ];
    const forward = usedRangesJs({ url: "u", text, functions: fns });
    const reversed = usedRangesJs({ url: "u", text, functions: [...fns].reverse() });
    expect(reversed).toEqual(forward);
    expect(forward).toEqual([{ start: 50, end: 100 }]);
  });

  it("uses the text length as the size, and the last range end when there is no text", () => {
    const fns = [{ functionName: "", isBlockCoverage: false, ranges: [{ startOffset: 10, endOffset: 30, count: 2 }] }];
    expect(sizeOf({ url: "u", functions: fns })).toBe(30);
    expect(sizeOf({ url: "u", text: "y".repeat(50), functions: fns })).toBe(50);
    expect(usedRangesJs({ url: "u", functions: fns })).toEqual([{ start: 10, end: 30 }]);
  });

  it("clips ranges to the text", () => {
    const fns = [{ functionName: "", isBlockCoverage: false, ranges: [{ startOffset: 40, endOffset: 900, count: 1 }] }];
    expect(usedRangesJs({ url: "u", text: "z".repeat(60), functions: fns })).toEqual([{ start: 40, end: 60 }]);
  });
});

describe("usedRangesCss", () => {
  it("merges the used parts of a stylesheet", () => {
    const entry: CssEntry = { url: "https://site.test/a.css", text, ranges: [{ start: 0, end: 10 }, { start: 5, end: 20 }, { start: 30, end: 40 }] };
    expect(usedRangesCss(entry)).toEqual([
      { start: 0, end: 20 },
      { start: 30, end: 40 },
    ]);
  });
});

describe("mergeUsed", () => {
  it("takes the union, merging overlapping and touching ranges", () => {
    expect(mergeUsed([{ start: 0, end: 5 }], [{ start: 5, end: 8 }, { start: 10, end: 12 }, { start: 11, end: 11 }])).toEqual([
      { start: 0, end: 8 },
      { start: 10, end: 12 },
    ]);
  });
});

describe("unusedBytes and complementOf", () => {
  const used = [{ start: 0, end: 15 }, { start: 20, end: 100 }];

  it("counts the bytes outside the used ranges", () => {
    expect(unusedBytes(100, used)).toBe(5);
    expect(complementOf(100, used)).toEqual([{ start: 15, end: 20 }]);
  });

  it("clips used ranges to the total", () => {
    expect(unusedBytes(50, [{ start: 40, end: 80 }])).toBe(40);
    expect(complementOf(50, [{ start: 40, end: 80 }])).toEqual([{ start: 0, end: 40 }]);
  });

  it("reports everything unused when nothing is used", () => {
    expect(unusedBytes(7, [])).toBe(7);
    expect(complementOf(7, [])).toEqual([{ start: 0, end: 7 }]);
  });
});

describe("coverageByFile", () => {
  it("treats a byte as used when any viewport used it", () => {
    const desktop: JsEntry = {
      url: "https://site.test/app.js",
      text,
      functions: [
        { functionName: "", isBlockCoverage: true, ranges: [{ startOffset: 0, endOffset: 100, count: 1 }, { startOffset: 15, endOffset: 20, count: 0 }] },
      ],
    };
    const mobile: JsEntry = {
      url: "https://site.test/app.js",
      text,
      functions: [{ functionName: "", isBlockCoverage: false, ranges: [{ startOffset: 0, endOffset: 100, count: 0 }, { startOffset: 15, endOffset: 20, count: 1 }] }],
    };
    const [file] = coverageByFile([[desktop], [mobile]]);
    expect(file).toEqual({ url: "https://site.test/app.js", totalBytes: 100, usedBytes: 100, unusedRanges: [] });
  });

  it("reports the used and unused bytes of one viewport per file", () => {
    const oneViewport: JsEntry = {
      url: "https://site.test/app.js",
      text,
      functions: [{ functionName: "", isBlockCoverage: true, ranges: [{ startOffset: 0, endOffset: 100, count: 1 }, { startOffset: 15, endOffset: 20, count: 0 }] }],
    };
    const [file] = coverageByFile([[oneViewport]]);
    expect(file.totalBytes).toBe(100);
    expect(file.usedBytes).toBe(95);
    expect(file.unusedRanges).toEqual([{ start: 15, end: 20 }]);
  });

  it("merges one stylesheet's used parts across viewports", () => {
    const css: CssEntry = { url: "https://site.test/a.css", text, ranges: [{ start: 0, end: 10 }] };
    const css2: CssEntry = { url: "https://site.test/a.css", text, ranges: [{ start: 50, end: 60 }] };
    const files = coverageByFile([[css], [css2]]);
    expect(files).toHaveLength(1);
    expect(files[0].usedBytes).toBe(20);
    expect(files[0].unusedRanges).toEqual([
      { start: 10, end: 50 },
      { start: 60, end: 100 },
    ]);
  });

  it("does not union entries of one URL whose text lengths differ (inline scripts share the page URL)", () => {
    const inlineA: CssEntry = { url: "https://site.test/", text: "a".repeat(100), ranges: [{ start: 0, end: 100 }] };
    const inlineB: CssEntry = { url: "https://site.test/", text: "b".repeat(40), ranges: [{ start: 0, end: 10 }] };
    const files = coverageByFile([[inlineA, inlineB]]);
    expect(files.map((f) => f.totalBytes)).toEqual([100, 40]);
    expect(files.map((f) => f.usedBytes)).toEqual([100, 10]);
  });
});
