import { describe, expect, it } from "vitest";
import { servedCandidatesOf, sizeCheckSrcsetOf } from "../src/candidates.js";

// bakerydemo's card (val3 bug 6a): a <picture> with an AVIF <source> and a JPEG <img> fallback. The browser serves the AVIF.
const PAGE = "http://127.0.0.1:4311/locations/";
const AVIF = "http://127.0.0.1:4311/media/images/Akranes.format-avif.fill-645x480-c75.avif";
const AVIF_SET = `http://127.0.0.1:4311/media/images/Akranes.format-avif.fill-300x200-c75.avif 300w, ${AVIF} 645w`;
const JPEG_SET =
  "http://127.0.0.1:4311/media/images/Akranes.format-jpeg.fill-300x200-c75.jpg 300w, http://127.0.0.1:4311/media/images/Akranes.format-jpeg.fill-645x480-c75.jpg 645w";

describe("servedCandidatesOf: the candidates of the file the browser serves (val3 bug 6a)", () => {
  it("takes the AVIF <source> that holds the served file, not the JPEG fallback in the img srcset", () => {
    const list = servedCandidatesOf({ currentSrc: AVIF, srcset: JPEG_SET, sources: [{ type: "image/avif", srcset: AVIF_SET }] }, PAGE);
    expect(list.map((c) => c.width)).toEqual([300, 645]);
    expect(list.every((c) => c.url.endsWith(".avif"))).toBe(true);
  });

  it("uses the img's own srcset when no <source> holds the served file", () => {
    const list = servedCandidatesOf({ currentSrc: "http://127.0.0.1:4311/media/images/Akranes.format-jpeg.fill-645x480-c75.jpg", srcset: JPEG_SET, sources: [{ type: "image/avif", srcset: AVIF_SET }] }, PAGE);
    expect(list.every((c) => c.url.endsWith(".jpg"))).toBe(true);
  });

  it("uses the img's own srcset when the image is not in a <picture>", () => {
    const list = servedCandidatesOf({ currentSrc: AVIF, srcset: AVIF_SET }, PAGE);
    expect(list).toHaveLength(2);
    expect(list[1].url).toBe(AVIF);
  });

  it("is empty for an image with no srcset and no source", () => {
    expect(servedCandidatesOf({ currentSrc: AVIF, srcset: "" }, PAGE)).toEqual([]);
  });
});

describe("the picture fallback and art direction (val3 review 8)", () => {
  it("does not fall back to the first <source> when the served file is in no source: the img's own srcset is the candidate list", () => {
    expect(servedCandidatesOf({ currentSrc: "http://127.0.0.1:4311/media/images/other.jpg", srcset: "", sources: [{ type: "image/avif", srcset: AVIF_SET }] }, PAGE)).toEqual([]);
    const own = servedCandidatesOf({ currentSrc: "http://127.0.0.1:4311/media/images/other.jpg", srcset: JPEG_SET, sources: [{ type: "image/avif", srcset: AVIF_SET }] }, PAGE);
    expect(own.every((c) => c.url.endsWith(".jpg"))).toBe(true);
  });

  it("an art-directed source (with a media condition) does not judge a sizes value; a plain source does", () => {
    const art = { type: "image/avif", srcset: AVIF_SET, media: "(max-width: 600px)" };
    const plain = { type: "image/avif", srcset: AVIF_SET, media: "" };
    expect(sizeCheckSrcsetOf({ srcset: JPEG_SET, sources: [art] })).toBe(JPEG_SET);
    expect(sizeCheckSrcsetOf({ srcset: JPEG_SET, sources: [plain] })).toContain("2");
    expect(sizeCheckSrcsetOf({ srcset: JPEG_SET, sources: [plain] })).toContain(AVIF);
  });
});
