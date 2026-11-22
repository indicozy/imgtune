// The page context's load event and resource timing (resources/capture.ts readPageContext): a script the HTML names is requested
// before the load event, a script the page inserts after it is not.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";
import { readPageContext } from "../src/resources/capture.js";
import { loadTimingOf, requestedEarlyOf } from "../src/js/page-input.js";
import { normalizedUrlKey } from "../src/loading.js";

const PAGE_HTML = `<!doctype html><html><head><title>load event</title><script src="/early.js"></script></head><body>
<script>
window.addEventListener("load", () => {
  setTimeout(() => {
    const s = document.createElement("script");
    s.src = "/late.js";
    document.body.appendChild(s);
  }, 300);
});
</script></body></html>`;

describe("page load event timing", () => {
  let browser: Browser | undefined;
  let server: Server | undefined;
  let url = "";

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === "/early.js" || req.url === "/late.js") {
        res.writeHead(200, { "content-type": "application/javascript" });
        res.end(`window.loaded_${req.url?.slice(1, -3)} = true;`);
        return;
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(PAGE_HTML);
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", () => resolve()));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  });

  it("reads the load event, and the script requests before and after it", async () => {
    const page = await browser!.newPage();
    try {
      await page.goto(url, { waitUntil: "load" });
      await page.waitForTimeout(1000);
      const ctx = await readPageContext(page);
      expect(ctx).toBeDefined();
      expect(typeof ctx?.loadEventMs).toBe("number");
      expect(ctx?.loadEventMs).toBeGreaterThan(0);
      const loadEventMs = ctx?.loadEventMs ?? 0;

      const early = ctx?.timing?.find((t) => t.url === `${url}early.js`);
      const late = ctx?.timing?.find((t) => t.url === `${url}late.js`);
      expect(early).toBeDefined();
      expect(late).toBeDefined();
      expect(early!.start).toBeLessThan(loadEventMs);
      expect(late!.start).toBeGreaterThan(loadEventMs);

      // The prefetch split reads the same context: the HTML script counts as before the load, the inserted one does not.
      const beforeLoad = requestedEarlyOf([loadTimingOf(ctx)] as Parameters<typeof requestedEarlyOf>[0], url);
      expect(beforeLoad.has(normalizedUrlKey(`${url}early.js`, url) ?? "")).toBe(true);
      expect(beforeLoad.has(normalizedUrlKey(`${url}late.js`, url) ?? "")).toBe(false);
    } finally {
      await page.close();
    }
  });
});
