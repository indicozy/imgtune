// The page headline is read from the image records, so it prints the same bytes as the hints (val4 review 3).
import { describe, expect, it } from "vitest";
import type { ImageRecord } from "../src/images.js";
import { pageNumbers, recordViewTotals } from "../src/remote.js";

function rec(saved: number, sizes: number, sharp = 0): ImageRecord {
  return {
    id: "r",
    kind: undefined,
    fix: { bytes: { saved, sizes, quality: saved - sizes, addedForSharpness: sharp } },
    perViewport: [
      { viewport: "a", dpr: 1, renderedCssPx: 1, neededPx: 1, servedBytes: 10_000, undersized: false, loaded: true },
      { viewport: "b", dpr: 1, renderedCssPx: 1, neededPx: 1, servedBytes: 10_000, undersized: false, loaded: true },
    ],
  } as unknown as ImageRecord;
}

describe("the headline reads the records", () => {
  it("exact is the sizes share, the estimate the rest of each record's saving, and sharpness its added bytes", () => {
    const t = recordViewTotals([rec(1000, 300, 50), rec(400, 0)], "a", 20_000, false, 0);
    expect(t.exact).toBe(300);
    expect(t.est).toBe(700 + 400);
    expect(t.growth).toBe(50);
    expect(t.fixableBytes).toBe(20_000);
  });

  it("a record whose quality saving was withdrawn carries only its sizes share, so the headline does not count the withdrawn part", () => {
    // A withdrawn record: the saving is the sizes share alone (its quality part was removed in images.ts).
    const withdrawn = rec(200, 200);
    const t = recordViewTotals([withdrawn], "a", 20_000, false, 0);
    expect(t.exact + t.est).toBe(200);
    expect(t.est).toBe(0);
  });

  it("the page percentage is the records' saving over the image bytes", () => {
    const t = recordViewTotals([rec(1000, 0)], "a", 20_000, false, 0);
    const u = recordViewTotals([rec(1000, 0)], "b", 40_000, false, 0);
    const n = pageNumbers([t, u]);
    // (1000 / 20000 + 1000 / 40000) / 2 = 0.0375
    expect(n.exactEstPct).toBeCloseTo(3.75, 6);
  });
});
