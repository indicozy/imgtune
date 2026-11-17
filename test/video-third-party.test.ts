// The third-party rules for video are the rules for images (CLAUDE.md, README): by default a third-party video is measured and
// hinted; under --block-third-party its host is blocked unless --allow-host names it. A blocked video is not encoded, takes no
// budget slot and adds nothing to the totals. Its label says its host, not "self-hosted" (review 6, revised).
import { describe, expect, it } from "vitest";
import { partitionByPolicy, videoAssetOf, blockedKeyOf } from "../src/media-phase.js";
import { hostedOnOf, videoLines, videoSavingOf } from "../src/hints.js";
import { candidateOf, videoOf } from "./page-fixtures.js";
import type { ThirdPartyPolicy } from "../src/third-party.js";

const PAGE = "https://www.site.test/";
const OWN = videoOf({ page: PAGE, src: "https://www.site.test/a.mp4" });
const THIRD = videoOf({ page: PAGE, src: "https://cdn.vendor.test/b.mp4" });
const DEFAULT: ThirdPartyPolicy = { block: false, allowHosts: [] };
const BLOCK: ThirdPartyPolicy = { block: true, allowHosts: [] };
const BLOCK_ALLOWED: ThirdPartyPolicy = { block: true, allowHosts: ["cdn.vendor.test"] };

describe("the third-party policy for video is the one for images", () => {
  it("by default a third-party video is measured: it stays in the media run", () => {
    const { allowed, blocked } = partitionByPolicy([videoAssetOf(OWN), videoAssetOf(THIRD)], DEFAULT);
    expect(allowed.map((a) => a.url)).toEqual(["https://www.site.test/a.mp4", "https://cdn.vendor.test/b.mp4"]);
    expect(blocked.size).toBe(0);
  });

  it("under --block-third-party the host is blocked, and its video is not in the media run (no budget slot)", () => {
    const asset = videoAssetOf(THIRD);
    const { allowed, blocked } = partitionByPolicy([videoAssetOf(OWN), asset], BLOCK);
    expect(allowed.map((a) => a.url)).toEqual(["https://www.site.test/a.mp4"]);
    expect(blocked.has(blockedKeyOf(asset.page, asset.key))).toBe(true);
  });

  it("an allowed host under --block-third-party is treated as normal: measured and encoded", () => {
    const { allowed, blocked } = partitionByPolicy([videoAssetOf(THIRD)], BLOCK_ALLOWED);
    expect(allowed.map((a) => a.url)).toEqual(["https://cdn.vendor.test/b.mp4"]);
    expect(blocked.size).toBe(0);
  });
});

describe("the label and the lines of a third-party video", () => {
  it("is labelled by its host, and an own-site video has no host label", () => {
    expect(hostedOnOf(THIRD)).toBe("cdn.vendor.test");
    expect(hostedOnOf(OWN)).toBeUndefined();
    expect(hostedOnOf(videoOf({ page: PAGE, src: "/relative.mp4" }))).toBeUndefined();
  });

  it("an encoded third-party video prints its encode lines, worded for a file the site does not serve, and its saving", () => {
    const video = videoOf({
      page: PAGE,
      src: "https://cdn.vendor.test/b.mp4",
      estimate: candidateOf({ codec: "av1-mp4", width: 960, quality: 32, bytes: 400 * 1024, vmafBar: 93 }),
      steps: { audio: 100 * 1024, resolution: 500 * 1024, codec: 1000 * 1024, quality: 0 },
    });
    const text = videoLines(video, 1).join("\n");
    expect(text).toContain("hosted on cdn.vendor.test");
    expect(text).toContain("re-encode and re-upload it, or ask the host");
    expect(text).toContain("saves");
    expect(videoSavingOf(video).play).toBeGreaterThan(0);
  });

  it("a blocked video has no saving, and its line says it is not encoded", () => {
    const blocked = videoOf({ page: PAGE, src: "https://cdn.vendor.test/b.mp4", notEncoded: "third-party blocked" });
    expect(videoSavingOf(blocked)).toEqual({ view: 0, play: 0 });
    expect(videoLines(blocked, 1).join("\n")).toContain("not encoded: the host is blocked");
  });
});
