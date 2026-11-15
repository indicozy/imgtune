// The loading findings in a real scan: a local page with a lazy LCP image and a font preload no text uses. The findings are
// on the result (resources, kind loading). The embed check is covered by loading.test.ts: its vendor hosts cannot be served
// locally, so this page has no embed loader.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import { runScan, type ScanOptions } from "../src/remote.js";
import type { Viewport } from "../src/types.js";

const desktop: Viewport = { name: "desktop", width: 800, height: 600, dpr: 1, mobile: false };

describe("loading findings in a scan", () => {
  let base = "";
  let server: Server | undefined;

  beforeAll(async () => {
    const picture = await sharp({ create: { width: 600, height: 400, channels: 3, background: { r: 200, g: 60, b: 40 } } }).png().toBuffer();
    const font = Buffer.alloc(40 * 1024, 7);
    const page = `<!doctype html><html><head><meta charset="utf-8"><title>loading fixture</title>
<link rel="preload" href="/fonts/unused.woff2" as="font" type="font/woff2" crossorigin>
<style>@font-face { font-family: "Unused Face"; src: url(/fonts/unused.woff2) format("woff2"); }
body { font-family: Georgia, serif; margin: 0; }</style></head>
<body><img src="/hero.png" loading="lazy" width="600" height="400" alt="">
<p>Some visible text, set in a face that is not the preloaded one.</p></body></html>`;
    server = createServer((req, res) => {
      const url = req.url ?? "";
      if (url === "/" || url === "/page") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(page);
      }
      if (url === "/hero.png") return res.writeHead(200, { "content-type": "image/png" }).end(picture);
      if (url === "/fonts/unused.woff2") return res.writeHead(200, { "content-type": "font/woff2" }).end(font);
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server?.closeAllConnections();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  });

  it("gives no loading findings with resources off", async () => {
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const out = await mkdtemp(join(tmpdir(), "imgtune-loading-off-"));
    const options: ScanOptions = { outDir: out, cwd: out, aggressive: false, quality: false, viewports: [desktop], log: () => undefined, resources: false };
    try {
      const [result] = await runScan([`${base}/page`], options);
      expect(result.status).toBe("ok");
      expect(result.resources).toBeUndefined();
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);

  it("reports the lazy LCP image and the unused font preload, each with its check and viewport", async () => {
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const out = await mkdtemp(join(tmpdir(), "imgtune-loading-"));
    const options: ScanOptions = { outDir: out, cwd: out, aggressive: false, quality: false, viewports: [desktop], log: () => undefined };
    try {
      const [result] = await runScan([`${base}/page`], options);
      expect(result.status).toBe("ok");
      const loading = (result.resources ?? []).filter((f) => f.kind === "loading");
      const lazy = loading.find((f) => f.details?.check === "lcp-lazy");
      expect(lazy).toBeDefined();
      expect(lazy?.details).toMatchObject({ viewports: ["desktop"], lcpPath: true });
      expect(lazy?.fix[0]).toMatch(/^remove loading="lazy" and add fetchpriority="high" on the LCP image /);
      expect(lazy?.savedBytes).toBe(0);
      const preload = loading.find((f) => f.details?.check === "unused-preload");
      expect(preload?.url).toBe(`${base}/fonts/unused.woff2`);
      expect(preload?.details).toMatchObject({ viewports: ["desktop"], as: "font" });
      expect(preload?.savedBytes ?? 0).toBeGreaterThan(30 * 1024);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);
});
