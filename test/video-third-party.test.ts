// The third-party policy for video (CLAUDE.md): a file on another site, on a host not allowed by --allow-host, is not encoded and
// its encode savings are not in the totals. A site's own file, or an allowed host, keeps its hints (val4 review 6).
import { describe, expect, it } from "vitest";
import { splitNeverShown, THIRD_PARTY_NOT_ENCODED, videoAssetOf } from "../src/media-phase.js";
import { videoOnAnotherSite } from "../src/video-analysis.js";
import { videoLines, videoTotalsLine } from "../src/hints.js";
import { candidateOf, videoOf } from "./page-fixtures.js";

const PAGE = "https://www.site.test/";

describe("videoOnAnotherSite: the page's own file, an allowed host, or a third party", () => {
  it("a file on the page's own site is not another site, relative or absolute", () => {
    expect(videoOnAnotherSite(PAGE, "https://www.site.test/intro.mp4", [])).toBe(false);
    expect(videoOnAnotherSite(PAGE, "/intro.mp4", [])).toBe(false);
  });

  it("a file on another site is third-party unless its host is allowed", () => {
    expect(videoOnAnotherSite(PAGE, "https://cdn.vendor.test/v.mp4", [])).toBe(true);
    expect(videoOnAnotherSite(PAGE, "https://cdn.vendor.test/v.mp4", ["other.test"])).toBe(true);
  });

  it("a site's own video on its CDN host, allowed through --allow-host, keeps its hints", () => {
    expect(videoOnAnotherSite(PAGE, "https://media.site-cdn.test/v.mp4", ["media.site-cdn.test"])).toBe(false);
  });
});

describe("a third-party video is not encoded and takes no budget slot", () => {
  it("splitNeverShown puts it in the third-party bucket, out of the encode list", () => {
    const own = videoAssetOf(videoOf({ page: PAGE, src: "https://www.site.test/a.mp4" }));
    const third = videoAssetOf(videoOf({ page: PAGE, src: "https://cdn.vendor.test/b.mp4", thirdParty: true }));
    const split = splitNeverShown([own, third]);
    expect(split.encode.map((a) => a.url)).toEqual(["https://www.site.test/a.mp4"]);
    expect(split.thirdParty.map((a) => a.url)).toEqual(["https://cdn.vendor.test/b.mp4"]);
    expect(THIRD_PARTY_NOT_ENCODED).toMatch(/--allow-host/);
  });
});

describe("the totals and hints of a third-party video", () => {
  it("its encode savings are not summed into the video totals when no encode was made", () => {
    const third = videoOf({ page: PAGE, src: "https://cdn.vendor.test/b.mp4", thirdParty: true, notEncoded: THIRD_PARTY_NOT_ENCODED });
    const line = videoTotalsLine([third]) ?? "";
    expect(line).toMatch(/saveable 0 KB\/view/);
  });

  it("an allowed host's video keeps its encode lines (no third-party flag)", () => {
    const own = videoOf({
      page: PAGE,
      src: "https://media.site-cdn.test/v.mp4",
      attributes: { autoplay: true, muted: true, loop: false, playsinline: true, preload: "" },
      estimate: candidateOf({ codec: "av1-mp4", width: 960, quality: 32, bytes: 400 * 1024, vmafBar: 93 }),
      steps: { audio: 100 * 1024, resolution: 500 * 1024, codec: 1000 * 1024, quality: 0 },
    });
    expect(videoLines(own, 1).join("\n")).toContain("re-encode (");
  });
});
