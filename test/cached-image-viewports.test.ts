// react-dev-rc8 2: an image loaded in two viewports of one browser context. The second load can be a cache hit (no body, a 0 size). Each
// viewport must record the image's real size, and the image is not double counted (each viewport reads its own record, as before).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { runScan } from "../src/remote.js";
import type { ImageRecord } from "../src/images.js";
import type { Viewport } from "../src/types.js";

const PHONE: Viewport = { name: "iphone-15", width: 390, height: 844, dpr: 2, mobile: true };
const DESK: Viewport = { name: "desktop", width: 1280, height: 800, dpr: 1, mobile: false };

describe("a repeated image in two viewports of one context records its real size (react-dev-rc8 2)", () => {
  let server: Server | undefined;
  let base = "";
  let imageBytes = 0;

  beforeAll(async () => {
    const png = await sharp({ create: { width: 640, height: 480, channels: 3, background: "#7a4" } }).png({ compressionLevel: 0 }).toBuffer();
    imageBytes = png.length;
    const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>cached</title></head>
      <body><main><img id="photo" src="/photo.png" alt="photo" width="320" height="240"></main></body></html>`;
    const started = await new Promise<{ base: string; server: Server }>((resolve) => {
      const s = createServer((req, res) => {
        const url = req.url ?? "/";
        if (url === "/photo.png") {
          res.writeHead(200, { "content-type": "image/png", "content-length": String(png.length), "cache-control": "max-age=3600" });
          return res.end(png);
        }
        if (url === "/") {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          return res.end(page);
        }
        res.writeHead(404);
        res.end();
      });
      s.listen(0, "127.0.0.1", () => resolve({ base: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, server: s }));
    });
    server = started.server;
    base = started.base;
  });

  afterAll(async () => {
    server?.closeAllConnections();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  });

  it("gives both viewports the image's size, the cached one marked cached or read from its first fetch", async () => {
    const out = mkdtempSync(join(tmpdir(), "imgtune-cached-"));
    const [result] = await runScan([`${base}/`], { outDir: out, cwd: out, aggressive: false, quality: false, viewports: [PHONE, DESK], log: () => {} });
    const photo = (result.images ?? []).find((r: ImageRecord) => r.locator.selector.includes("#photo"));
    expect(photo).toBeDefined();
    for (const p of photo!.perViewport) {
      expect(p.loaded).toBe(true);
      expect(p.servedBytes).toBeGreaterThan(0);
      expect(p.servedBytes).toBeGreaterThanOrEqual(imageBytes * 0.9);
    }
  }, 180_000);
});
