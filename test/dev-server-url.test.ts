import { describe, expect, it } from "vitest";
import { DEV_SERVER_URL } from "../src/js/findings.js";

describe("DEV_SERVER_URL: only a dev server's own URLs (val3 review 1)", () => {
  it("does not match a production cache buster (a Shopify theme stylesheet, a date, a git sha)", () => {
    expect(DEV_SERVER_URL.test("https://cdn.shopify.com/s/files/1/0001/theme.css?v=1700000000")).toBe(false);
    expect(DEV_SERVER_URL.test("https://example.test/app.js?v=20241103")).toBe(false);
    expect(DEV_SERVER_URL.test("https://example.test/app.js?v=3f9cc1f4e2a7")).toBe(false);
  });

  it("matches the Vite and Next dev URLs", () => {
    expect(DEV_SERVER_URL.test("http://127.0.0.1:4128/@vite/client")).toBe(true);
    expect(DEV_SERVER_URL.test("http://127.0.0.1:4128/@id/virtual:foo")).toBe(true);
    expect(DEV_SERVER_URL.test("http://127.0.0.1:4128/@fs/home/x/app.js")).toBe(true);
    expect(DEV_SERVER_URL.test("http://127.0.0.1:4128/node_modules/.vite/deps/react.js?v=ab12cd34")).toBe(true);
    expect(DEV_SERVER_URL.test("http://127.0.0.1:3000/_next/static/development/pages/index.js")).toBe(true);
  });
});
