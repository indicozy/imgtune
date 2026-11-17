// A duplicate element (its file is another element's on the page) is not measured again, but its size check is the same file
// against its own need (val4 astro-docs 3).
import { describe, expect, it } from "vitest";
import { markDuplicateSizes } from "../src/remote.js";
import type { Instance } from "../src/remote.js";
import type { Viewport } from "../src/types.js";

const PHONE: Viewport = { name: "iphone-se", width: 375, height: 667, dpr: 2, mobile: true };

function dup(element: number, needed: number, duplicateOf: number, viewport: Viewport = PHONE): Instance {
  return { viewport, element, kind: "skipped", skipped: "duplicate", duplicateOf, needed, pixelWidth: 0, bytes: 0, undersized: false } as unknown as Instance;
}
function rep(element: number, pixelWidth: number, viewport: Viewport = PHONE): Instance {
  return { viewport, element, kind: "plain", needed: 0, pixelWidth, bytes: 5000 } as unknown as Instance;
}

describe("markDuplicateSizes", () => {
  it("flags a duplicate undersized when the shared file has fewer pixels than the duplicate's own need", () => {
    // The 84 px file served to an element that needs 98 device px (0.9 x 98 = 88.2 > 84).
    const instances = [rep(0, 84), dup(1, 98, 0)];
    markDuplicateSizes(instances);
    const d = instances[1];
    expect(d.pixelWidth).toBe(84);
    expect(d.undersized).toBe(true);
    expect(d.bytes).toBe(0);
  });

  it("leaves a duplicate whose shared file is big enough unflagged", () => {
    const instances = [rep(0, 200), dup(1, 98, 0)];
    markDuplicateSizes(instances);
    expect(instances[1].undersized).toBe(false);
  });

  it("checks each viewport against its own shared file", () => {
    const desk: Viewport = { name: "desktop", width: 1280, height: 800, dpr: 1, mobile: false };
    const instances = [rep(0, 84), dup(1, 98, 0), rep(0, 300, desk), dup(1, 98, 0, desk)];
    markDuplicateSizes(instances);
    expect(instances[1].undersized).toBe(true);
    expect(instances[3].undersized).toBe(false);
  });
});

describe("a srcset duplicate follows its representative's rule (review 8)", () => {
  it("a duplicate of a srcset copy that serves the largest candidate is below-need, not undersized", () => {
    const srcset = "https://example.test/avatar.jpg 56w";
    const rep = { viewport: PHONE, element: 0, kind: "srcset", needed: 56, pixelWidth: 56, bytes: 1388 } as unknown as Instance;
    const dup = { viewport: PHONE, element: 1, kind: "skipped", skipped: "duplicate", duplicateOf: 0, needed: 96, pixelWidth: 0, bytes: 0, undersized: false, img: { srcset, renderedWidth: 48, sizes: undefined } } as unknown as Instance;
    markDuplicateSizes([rep, dup]);
    expect(dup.undersized).toBe(false);
    expect(dup.belowNeed).toEqual({ largestPx: 56, wantedPx: 96 });
  });
});
