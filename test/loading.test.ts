// The loading checks (src/loading.ts): the helpers first, then each check built from synthetic records.
import { describe, expect, it } from "vitest";
import { notInDocument } from "../src/loading.js";

describe("notInDocument", () => {
  const html = `<img src="/hero.png"><div data-x="/_next/image">`;

  it("is true for an image whose path the response HTML does not name", () => {
    expect(notInDocument("https://shop.example/promo/banner.jpg?w=800", html)).toBe(true);
  });

  it("is false for an image the HTML names, whatever its query", () => {
    expect(notInDocument("https://shop.example/hero.png?v=2", html)).toBe(false);
  });

  it("is false for data:, blob: and unparsable URLs and for the root path", () => {
    expect(notInDocument("data:image/png;base64,AAAA", html)).toBe(false);
    expect(notInDocument("blob:https://shop.example/1234", html)).toBe(false);
    expect(notInDocument("", html)).toBe(false);
    expect(notInDocument("https://shop.example/", html)).toBe(false);
  });
});
