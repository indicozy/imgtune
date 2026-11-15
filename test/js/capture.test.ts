import { describe, expect, it } from "vitest";
import { KEEP_MIN_BYTES, keepsFile, keptCoverage } from "../../src/js/capture.js";

const PAGE = "https://www.site.test/";
const big = "a".repeat(KEEP_MIN_BYTES);
const small = "a".repeat(100);

describe("keepsFile", () => {
  it("keeps a file of 5 KB or more, and not one under it", () => {
    expect(keepsFile("https://www.site.test/app.js", big, PAGE)).toBe(true);
    expect(keepsFile("https://www.site.test/app.js", small, PAGE)).toBe(false);
  });

  it("keeps a small polyfill or third-party script", () => {
    expect(keepsFile("https://cdn.polyfill.io/v3/polyfill.min.js", small, PAGE)).toBe(true);
    expect(keepsFile("https://static.hotjar.com/c/hotjar.js", small, PAGE)).toBe(true);
  });

  it("refuses a non-network URL and an empty text", () => {
    expect(keepsFile("data:text/javascript,x", big, PAGE)).toBe(false);
    expect(keepsFile("https://www.site.test/app.js", "", PAGE)).toBe(false);
  });
});

describe("keptCoverage", () => {
  it("drops the entries the analysis does not read and keeps the text of the rest", () => {
    const kept = keptCoverage(
      [
        { url: "https://www.site.test/app.js", source: big, functions: [] },
        { url: "https://www.site.test/tiny.js", source: small, functions: [] },
        { url: "https://www.site.test/no-text.js", functions: [] },
      ],
      [
        { url: "https://www.site.test/a.css", text: big, ranges: [{ start: 0, end: 4 }] },
        { url: "https://www.site.test/b.css", text: small, ranges: [] },
      ],
      PAGE,
    );
    expect(kept.js.map((e) => e.url)).toEqual(["https://www.site.test/app.js"]);
    expect(kept.js[0].text).toBe(big);
    expect(kept.css.map((e) => e.url)).toEqual(["https://www.site.test/a.css"]);
  });
});
