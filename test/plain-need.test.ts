// The plain image need in a real scan: an original file is its own source, so the need is capped at its width, while a
// derivative (a ?w= transform with no known original) has no known source: its need is the layout's, uncapped, and it is
// undersized when it has under 90% of that need.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import { runScan, type ScanOptions } from "../src/remote.js";
import type { Viewport } from "../src/types.js";

const desktop: Viewport = { name: "desktop", width: 1280, height: 800, dpr: 1, mobile: false };

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>needs</title>
<style>img{width:168px;height:168px}</style></head>
<body><h1>Need fixture</h1><p>Some visible text for the page context.</p>
<img class="orig" src="/o.png" alt="">
<img class="deriv" src="/d.png?w=96" alt="">
</body></html>`;

async function png(px: number): Promise<Buffer> {
  return sharp({ create: { width: px, height: px, channels: 3, background: "#4a7", noise: { type: "gaussian", mean: 128, sigma: 60 } } })
    .png()
    .toBuffer();
}

describe("the plain-image need in a scan", () => {
  let base = "";
  let server: Server | undefined;

  beforeAll(async () => {
    const original = await png(200);
    const derivative = await png(96);
    server = createServer((req, res) => {
      const url = req.url ?? "";
      if (url === "/page") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(PAGE);
      }
      if (url === "/o.png") {
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(original);
      }
      if (url === "/d.png?w=96") {
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(derivative);
      }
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

  const scanOptions = (outDir: string, over: Partial<ScanOptions> = {}): ScanOptions => ({
    outDir,
    cwd: outDir,
    aggressive: false,
    quality: false,
    viewports: [desktop],
    log: () => undefined,
    resources: false,
    ...over,
  });

  it("caps an original at its own width, and judges a derivative with no known source against the whole layout need", async () => {
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const out = await mkdtemp(join(tmpdir(), "imgtune-need-"));
    try {
      const [result] = await runScan([`${base}/page`], scanOptions(out));
      expect(result.status).toBe("ok");
      const records = result.images ?? [];
      const orig = records.find((r) => r.current.src?.endsWith("/o.png"));
      const deriv = records.find((r) => r.current.src?.includes("/d.png"));
      // The original: 200 px file, 168 device px wanted: a whole need, not undersized.
      expect(orig?.perViewport[0]).toMatchObject({ wantedPx: 168, neededPx: 168, undersized: false, servedPx: 200 });
      // The derivative: 96 px served, 168 wanted, no known source: the need is not capped, and it is undersized.
      expect(deriv?.perViewport[0]).toMatchObject({ wantedPx: 168, neededPx: 168, undersized: true, servedPx: 96 });
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);
});
