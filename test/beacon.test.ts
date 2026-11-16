// Tracking beacons (isBeaconImage, remote.ts): a 2x2-or-less element whose file is a 2x2-or-less image, or has no body, is no
// page image. A real small slot or a larger element is kept.
import { describe, expect, it } from "vitest";
import { isBeaconImage, type ResponseRecord } from "../src/remote.js";

const record = (over: Partial<ResponseRecord>): ResponseRecord => ({ url: "https://beacon.example/p.gif", bytes: 43, pixels: { width: 1, height: 1 }, ...over } as ResponseRecord);

describe("isBeaconImage", () => {
  it("takes a 1x1 element whose file is a 1x1 image", () => {
    expect(isBeaconImage({ renderedWidth: 1, renderedHeight: 1 }, record({}))).toBe(true);
  });

  it("takes a hidden element whose file has no body", () => {
    expect(isBeaconImage({ renderedWidth: 0, renderedHeight: 0 }, record({ bytes: 0, pixels: undefined }))).toBe(true);
  });

  it("keeps a small slot whose file is a real picture", () => {
    expect(isBeaconImage({ renderedWidth: 1, renderedHeight: 1 }, record({ pixels: { width: 600, height: 400 } }))).toBe(false);
  });

  it("keeps an element wider than 2 css pixels, whatever its file", () => {
    expect(isBeaconImage({ renderedWidth: 300, renderedHeight: 1 }, record({}))).toBe(false);
  });

  it("takes a 2x2-or-less element whose file was never fetched (drawn nothing)", () => {
    expect(isBeaconImage({ renderedWidth: 0, renderedHeight: 0 }, undefined)).toBe(true);
  });

  it("keeps a larger element whose file was never fetched (a lazy picture not yet loaded)", () => {
    expect(isBeaconImage({ renderedWidth: 320, renderedHeight: 200 }, undefined)).toBe(false);
  });
});
