import { describe, expect, it } from "vitest";
import { belowNeedOf, evalSizesSlot, isDerivativeUrl, origWidthOf, plainGrowthOf, plainVariantNeed, rightCandidate, sizesPxAt, srcsetWidthsOf, undersizedProposal, upscaledBytesOf, type ProposalPoint, urlCarriedParts } from "../src/candidates.js";
import { isPlainNoSrcset } from "../src/images.js";
import { parseSrcset } from "../src/srcset-parse.js";

const SRCSET = "http://127.0.0.1:3300/p-320.jpg 320w, http://127.0.0.1:3300/p-640.jpg 640w, http://127.0.0.1:3300/p-1280.jpg 1280w";
const parse = (srcset: string) => parseSrcset(srcset, "http://127.0.0.1:3300/");

describe("evalSizesSlot", () => {
  it("reads px, vw, calc, min, max and clamp forms", () => {
    expect(evalSizesSlot("160px", 1440)).toBe(160);
    expect(evalSizesSlot("33vw", 1000)).toBeCloseTo(330);
    expect(evalSizesSlot("calc(50vw - 20px)", 390)).toBeCloseTo(175);
    expect(evalSizesSlot("max(160px, 20vw)", 1000)).toBe(200);
    expect(evalSizesSlot("min(400px, 50vw)", 1000)).toBe(400);
    expect(evalSizesSlot("clamp(100px, 50vw, 300px)", 1000)).toBe(300);
    expect(evalSizesSlot("max(calc(0.5 * clamp(375px, 100vw, 1440px) + 10px), 160px)", 1440)).toBe(730);
  });

  it("returns undefined for text it does not read, instead of guessing", () => {
    expect(evalSizesSlot("foo(1px)", 1000)).toBeUndefined();
    expect(evalSizesSlot("16px 5", 1000)).toBeUndefined();
    expect(evalSizesSlot("", 1000)).toBeUndefined();
  });

  it("picks the media branch that holds at the viewport", () => {
    expect(sizesPxAt("(max-width: 421px) 280px, 160px", 390)).toBe(280);
    expect(sizesPxAt("(max-width: 421px) 280px, 160px", 1440)).toBe(160);
  });
});

describe("undersizedProposal", () => {
  const desktop: ProposalPoint = { viewport: "desktop", viewportWidth: 1440, dpr: 2, renderedWidth: 668, srcset: SRCSET };
  const phone: ProposalPoint = { viewport: "iphone-15", viewportWidth: 390, dpr: 3, renderedWidth: 175, srcset: SRCSET };

  it("is undersized when one measured viewport loads a file below its need", () => {
    // 160px at desktop: 320w is loaded, 1280 px is needed (668 px at dpr 2, capped).
    const text = undersizedProposal("160px", [phone, desktop], parse);
    expect(text).toMatch(/^desktop \(1440 px, dpr 2\): the proposed sizes load 320w, below the 1280 px needed$/);
  });

  it("is not undersized when every measured viewport gets its file", () => {
    expect(undersizedProposal("33vw", [phone, desktop], parse)).toBeUndefined();
  });

  it("uses every viewport, not one: a proposal fine at the phone is undersized at the desktop", () => {
    expect(undersizedProposal("(max-width: 500px) 175px, 160px", [phone], parse)).toBeUndefined();
    expect(undersizedProposal("(max-width: 500px) 175px, 160px", [phone, desktop], parse)).toMatch(/^desktop/);
  });

  it("counts a proposal it cannot evaluate as undersized", () => {
    expect(undersizedProposal("foo(1px)", [desktop], parse)).toMatch(/cannot be evaluated/);
  });

  it("skips viewports where the element did not render", () => {
    expect(undersizedProposal("160px", [{ ...desktop, renderedWidth: 0 }], parse)).toBeUndefined();
  });
});

describe("srcsetWidthsOf (the variants a plain image needs)", () => {
  it("rounds each need up to 10 px, keeps the largest, and merges to at most three widths", () => {
    // Needs from six viewports of a 1200 px file: 176, 264, 231, 264, 380, 190.
    expect(srcsetWidthsOf([176, 264, 231, 264, 380, 190], 1200)).toEqual([190, 270, 380]);
  });

  it("keeps every need covered: a merged width is the larger one", () => {
    const widths = srcsetWidthsOf([100, 120, 300, 900, 2000], 2400);
    expect(widths).toHaveLength(3);
    expect(Math.max(...widths)).toBe(2000);
    for (const need of [100, 120, 300, 900, 2000]) expect(widths.some((w) => w >= need)).toBe(true);
  });

  it("never asks for a width above the file's own width", () => {
    expect(srcsetWidthsOf([380, 1500], 1200)).toEqual([380, 1200]);
  });

  it("is empty when no need is known", () => {
    expect(srcsetWidthsOf([0], 1200)).toEqual([]);
    expect(srcsetWidthsOf([], undefined)).toEqual([]);
  });
});

describe("isPlainNoSrcset (the gate of the no-srcset advice)", () => {
  it("is true for a plain image with an empty srcset on a same-origin file or an unknown CDN host", () => {
    expect(isPlainNoSrcset("plain", "", "plain-img", false)).toBe(true);
    expect(isPlainNoSrcset("plain", "", "cdn:images.example.net", false)).toBe(true);
    expect(isPlainNoSrcset("plain", "", "unknown", false)).toBe(true);
    // Instance.loader names an origin no adapter matched "generic" (the locator names it plain-img or cdn:<host>).
    expect(isPlainNoSrcset("plain", "", "generic", false)).toBe(true);
  });

  it("is false for a srcset image, a known loader, a non-plain kind, or a detected Next.js page", () => {
    expect(isPlainNoSrcset("plain", "a.jpg 1x, b.jpg 2x", "plain-img", false)).toBe(false);
    expect(isPlainNoSrcset("plain", "", "next-default", false)).toBe(false);
    expect(isPlainNoSrcset("plain", "", "cloudinary", false)).toBe(false);
    expect(isPlainNoSrcset("srcset", "", "plain-img", false)).toBe(false);
    expect(isPlainNoSrcset("plain", "", "plain-img", true)).toBe(false);
  });
});

describe("plainVariantNeed: the variant a plain image's need is served from", () => {
  it("rounds the need up to a whole step, and caps it at the known SOURCE width, never at a served derivative", () => {
    expect(plainVariantNeed(64, 96)).toBe(70);
    expect(plainVariantNeed(12, 96)).toBe(20);
    expect(plainVariantNeed(112, 96)).toBe(96);
    expect(plainVariantNeed(168, 96)).toBe(96);
    // A 400 px source is no cap at 168 (the 96 px served file is not the source).
    expect(plainVariantNeed(168, 400)).toBe(170);
    // No known source: nothing is capped.
    expect(plainVariantNeed(168)).toBe(170);
  });

  it("derivatives are the URLs that carry a transform mark; an unmarked URL is an original", () => {
    const page = "https://site.example/";
    expect(isDerivativeUrl("https://site.example/img/a.jpg", page, false)).toBe(false);
    expect(isDerivativeUrl("https://site.example/img/a.jpg?w=96&f=webp", page, false)).toBe(true);
    expect(isDerivativeUrl("https://site.example/_image/?href=%2Fsrc%2Fa.jpg&w=96", page, false)).toBe(true);
    expect(isDerivativeUrl("https://site.example/_next/image?url=x&w=96", page, false)).toBe(true);
    expect(isDerivativeUrl("https://site.example/cdn-cgi/image/width=96/a.jpg", page, false)).toBe(true);
    expect(isDerivativeUrl("https://site.example/_astro/RmeetsH.MA7hy-4v_EpbEK.webp", page, false)).toBe(true);
    expect(isDerivativeUrl("https://site.example/_astro/hero.abcdef12.webp", page, false)).toBe(false);
    expect(isDerivativeUrl("https://cdn.example/a.jpg", page, true)).toBe(true);
  });

  it("reads origWidth from an Astro dev href as the source width", () => {
    expect(origWidthOf("http://127.0.0.1:4104/_image/?href=%2Fsrc%2Fa.jpg&origWidth=400&w=96", "http://127.0.0.1:4104/")).toBe(400);
    expect(origWidthOf("https://site.example/a.jpg", "https://site.example/")).toBeUndefined();
  });

  it("is the width the browser gets from the variants srcsetWidthsOf proposes", () => {
    const widths = srcsetWidthsOf([64, 112, 168], 96);
    expect(widths).toEqual([70, 96]);
    const candidates = widths.map((width) => ({ url: `v${width}.jpg`, width }));
    expect(rightCandidate(candidates, plainVariantNeed(64, 96)).width).toBe(70);
    expect(rightCandidate(candidates, plainVariantNeed(168, 96)).width).toBe(96);
  });
});

describe("belowNeedOf: the largest file below the uncapped need (val4 react-dev 2)", () => {
  it("is set when the largest file is under 90% of the need, and says both sizes", () => {
    expect(belowNeedOf(56, 96)).toEqual({ largestPx: 56, wantedPx: 96 });
    expect(belowNeedOf(56, 64)).toEqual({ largestPx: 56, wantedPx: 64 });
  });

  it("is absent when the largest file covers the need, and not a srcset's undersized pick", () => {
    expect(belowNeedOf(96, 96)).toBeUndefined();
    expect(belowNeedOf(90, 96)).toBeUndefined();
    expect(belowNeedOf(0, 96)).toBeUndefined();
  });
});

describe("plainGrowthOf (bug 1: a wider proposed variant adds bytes)", () => {
  it("is zero when the picked variant is not wider than the file served", () => {
    expect(plainGrowthOf(2904, 96, 64, [70, 150, 170])).toBe(0);
    expect(plainGrowthOf(2904, 96, 60, [70])).toBe(0);
  });

  it("books the estimated bytes of the variant the browser picks, from the proposed widths", () => {
    // Need 112 px: the proposal's 150 px file is picked, so the growth is 150 px over the 96 px served.
    expect(plainGrowthOf(2904, 96, 112, [70, 150, 170])).toBe(upscaledBytesOf(2904, 96, 150) - 2904);
    // Need 168 px: the 170 px file.
    expect(plainGrowthOf(2904, 96, 168, [70, 150, 170])).toBe(upscaledBytesOf(2904, 96, 170) - 2904);
  });

  it("takes the largest proposed width when none reaches the need", () => {
    expect(plainGrowthOf(2904, 96, 400, [70, 150, 170])).toBe(upscaledBytesOf(2904, 96, 170) - 2904);
  });

  it("is zero with no proposed widths", () => {
    expect(plainGrowthOf(2904, 96, 168, [])).toBe(0);
  });
});

// radix-website-rc8 1 and Fable review 3: a URL carries the resize part (its w is the largest need) and the format part (its fm is the best
// format) separately. The saving of a part the URL does not carry stays.
describe("urlCarriedParts: the resize and format parts are carried separately (radix-website-rc8 1, Fable review 3)", () => {
  const SRC = "https://images.unsplash.com/photo-1541823709867-1b206113eafd?&w=75&h=75&q=70&crop=focalpoint&fp-x=0.5&fp-y=0.3&fp-z=1.5&fit=crop&fm=avif";
  const LOADER = "cdn:images.unsplash.com";
  it("carries both parts when w is the largest need and fm is the best format (the radix case)", () => {
    expect(urlCarriedParts(SRC, LOADER, 75, "avif")).toEqual({ resize: true, format: true });
    expect(urlCarriedParts(SRC, LOADER, 74.6, "avif")).toEqual({ resize: true, format: true });
  });
  it("format not yet applied: the resize part is carried, the format part is not (its saving stays)", () => {
    expect(urlCarriedParts(SRC.replace("fm=avif", "fm=jpg"), LOADER, 75, "avif")).toEqual({ resize: true, format: false });
    expect(urlCarriedParts(SRC.replace("&fm=avif", ""), LOADER, 75, "avif")).toEqual({ resize: true, format: false });
  });
  it("a single w that over-fetches on mobile is the largest need at desktop: its resize part is carried, the mobile need is not", () => {
    // w=1200 is the largest need (desktop); the mobile viewport needs 390 px. The helper carries the resize part only at the largest need.
    const desk = "https://images.unsplash.com/photo-1?w=1200&q=70&fm=avif";
    expect(urlCarriedParts(desk, LOADER, 1200, "avif")).toEqual({ resize: true, format: true });
    // Its mobile over-fetch is not a carried part of a smaller width (a single w cannot serve 390 px): a width of 390 is not the largest need.
    expect(urlCarriedParts(desk, LOADER, 390, "avif").resize).toBe(false);
  });
  it("a w below the largest need is not carried (it is undersized, a larger file is the fix)", () => {
    expect(urlCarriedParts(SRC, LOADER, 120, "avif").resize).toBe(false);
    expect(urlCarriedParts(SRC, LOADER, 50, "avif").resize).toBe(false);
  });
  it("carries nothing for a plain file (no width parameter to carry), nor without a need", () => {
    expect(urlCarriedParts("https://example.test/a.avif", "plain-img", 75, "avif")).toEqual({ resize: false, format: false });
    expect(urlCarriedParts(SRC, LOADER, undefined, "avif").resize).toBe(false);
  });
});
