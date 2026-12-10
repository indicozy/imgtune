import { describe, expect, it } from "vitest";
import { keepIfWellCompressed, type ImageRecord } from "../src/images.js";

// A minimal record: only the fields the keep-as-is gate reads.
function record(overrides: {
  kind?: string;
  served?: number;
  saved?: number;
  sizes?: number;
  quality?: number;
  resize?: number;
  format?: string;
  current?: string;
  fixQuality?: boolean;
  avifRatio?: number;
  formatPending?: true;
  vendor?: boolean;
}): ImageRecord {
  const saved = overrides.saved ?? (overrides.sizes ?? 0) + (overrides.quality ?? 0) + (overrides.resize ?? 0);
  const current = overrides.current ?? "jpeg";
  return {
    kind: overrides.kind ?? "img",
    current: { format: current },
    fix: {
      bytes: { saved, addedForSharpness: 0, sizes: overrides.sizes ?? 0, quality: overrides.quality ?? 0, resize: overrides.resize, served: overrides.served ?? 100_000 },
      format: overrides.format,
      formatPending: overrides.formatPending,
      quality: overrides.fixQuality ? { perFormat: { jpeg: 60 }, groupRule: "max-of-targets", group: "g", samples: 1, current: 80, qualityAssumed: false } : undefined,
      avifRatio: overrides.avifRatio,
      vendor: overrides.vendor ? { host: "cdn.example", saved } : undefined,
    },
    evidence: { notes: [] },
  } as unknown as ImageRecord;
}

describe("keepIfWellCompressed, case 1: a small quality gain", () => {
  // served 100 000 B per view: the threshold is max(2 048, 5% = 5 000) = 5 000 B.
  it("keeps the file just under the threshold (4 999 B of quality)", () => {
    const r = record({ sizes: 10_000, quality: 4_999, format: "avif", fixQuality: true });
    expect(keepIfWellCompressed(r)).toBe(true);
    expect(r.fix.keep).toBe("well-compressed");
    expect(r.fix.bytes.quality).toBe(0);
    expect(r.fix.bytes.saved).toBe(10_000);
    expect(r.fix.format).toBe("jpeg");
  });

  it("drops the AVIF target with the quality part it was scored for", () => {
    const r = record({ sizes: 10_000, quality: 4_999, format: "avif", fixQuality: true });
    r.fix.avif = { quality: 62, group: "g", samples: 1 };
    expect(keepIfWellCompressed(r)).toBe(true);
    expect(r.fix.avif).toBeUndefined();
  });

  it("does not keep the file just over the threshold (5 000 B of quality)", () => {
    const r = record({ sizes: 10_000, quality: 5_000, format: "avif", fixQuality: true });
    expect(keepIfWellCompressed(r)).toBe(false);
    expect(r.fix.keep).toBeUndefined();
    expect(r.fix.bytes.quality).toBe(5_000);
    expect(r.fix.format).toBe("avif");
  });

  it("a sizes-only image with a tiny quality part keeps its sizes saving", () => {
    const r = record({ sizes: 30_000, quality: 300, format: "avif", fixQuality: true });
    expect(keepIfWellCompressed(r)).toBe(true);
    expect(r.fix.bytes.sizes).toBe(30_000);
    expect(r.fix.bytes.saved).toBe(30_000);
    expect(r.fix.format).toBe("jpeg");
  });

  it("keeps the AVIF format when formatPending is set", () => {
    const r = record({ sizes: 10_000, quality: 1_000, format: "avif", fixQuality: true, formatPending: true });
    expect(keepIfWellCompressed(r)).toBe(true);
    expect(r.fix.format).toBe("avif");
  });
});

describe("keepIfWellCompressed, case 2: a scored JPEG/PNG whose measured AVIF gain is under 5%", () => {
  it("withdraws the AVIF advice and keeps the file when the ratio is 0.97 (3% gain)", () => {
    const r = record({ sizes: 8_000, quality: 0, format: "avif", avifRatio: 0.97 });
    expect(keepIfWellCompressed(r)).toBe(true);
    expect(r.fix.keep).toBe("well-compressed");
    expect(r.fix.format).toBe("jpeg");
    expect(r.fix.bytes.saved).toBe(8_000);
  });

  it("keeps the AVIF advice when the ratio is 0.5 (50% gain) even though the quality part was withdrawn", () => {
    const r = record({ sizes: 8_000, quality: 0, format: "avif", avifRatio: 0.5 });
    expect(keepIfWellCompressed(r)).toBe(false);
    expect(r.fix.keep).toBeUndefined();
    expect(r.fix.format).toBe("avif");
  });

  it("keeps the AVIF advice when no ratio was measured", () => {
    const r = record({ sizes: 8_000, quality: 0, format: "avif" });
    expect(keepIfWellCompressed(r)).toBe(false);
    expect(r.fix.format).toBe("avif");
  });

  it("does nothing when a resize saving is booked", () => {
    const r = record({ resize: 8_000, quality: 0, format: "avif", avifRatio: 0.97 });
    expect(keepIfWellCompressed(r)).toBe(false);
    expect(r.fix.format).toBe("avif");
  });

  it("does nothing when formatPending is set", () => {
    const r = record({ sizes: 8_000, quality: 0, format: "avif", avifRatio: 0.97, formatPending: true });
    expect(keepIfWellCompressed(r)).toBe(false);
    expect(r.fix.format).toBe("avif");
  });

  it("does nothing for a CSS background", () => {
    const r = record({ kind: "css-background", sizes: 8_000, quality: 0, format: "avif", avifRatio: 0.97 });
    expect(keepIfWellCompressed(r)).toBe(false);
    expect(r.fix.format).toBe("avif");
  });
});
