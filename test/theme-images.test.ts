// A theme logo: hidden in the light colour scheme and shown in the dark one. The scan re-reads its never-shown candidates with the
// dark scheme emulated, so the logo is not called "never shown on load", while an image hidden in both schemes still is.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import { runScan, type ScanOptions } from "../src/remote.js";
import type { Viewport } from "../src/types.js";

const desktop: Viewport = { name: "desktop", width: 1280, height: 800, dpr: 1, mobile: false };

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>themes</title>
<style>
.logo-theme{display:none}
@media (prefers-color-scheme: dark){.logo-theme{display:inline}}
.gone{display:none}
</style></head>
<body><h1>Theme fixture</h1><p>Some visible text for the page context.</p>
<img class="logo-theme" src="/logo.png" alt="" width="200" height="200">
<img class="gone" src="/gone.png" alt="" width="200" height="200">
</body></html>`;

async function noisyPng(px: number): Promise<Buffer> {
  return sharp({ create: { width: px, height: px, channels: 3, background: "#4a7", noise: { type: "gaussian", mean: 128, sigma: 60 } } })
    .png()
    .toBuffer();
}

describe("theme images in a scan", () => {
  let base = "";
  let server: Server | undefined;

  beforeAll(async () => {
    const logo = await noisyPng(200);
    const gone = await noisyPng(200);
    server = createServer((req, res) => {
      const url = req.url ?? "";
      if (url === "/" || url === "/page") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(PAGE);
      }
      if (url === "/logo.png") {
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(logo);
      }
      if (url === "/gone.png") {
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(gone);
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

  it("does not call a logo shown in the dark scheme never shown, and still calls a hidden-everywhere image never shown", async () => {
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const out = await mkdtemp(join(tmpdir(), "imgtune-theme-"));
    try {
      const [result] = await runScan([`${base}/page`], scanOptions(out));
      expect(result.status).toBe("ok");
      // Only the image hidden in both schemes is never shown on load: the logo (shown in the dark scheme) gets no "remove it" fix,
      // whether or not it still has a record.
      const neverShown = (result.images ?? []).filter((r) => r.hidden?.action === "never-shown-on-load").map((r) => r.current.src);
      expect(neverShown).toEqual([`${base}/gone.png`]);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);

  it("keeps the theme mark through a staged run that is interrupted and resumed", async () => {
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const out = await mkdtemp(join(tmpdir(), "imgtune-theme-stage-"));
    try {
      const url = `${base}/page`;
      // Interrupted after the page is measured and staged (the marks are in the stage, not in memory).
      await expect(
        runScan([url], scanOptions(out, { log: (message) => { if (message.startsWith("estimates:")) throw new Error("interrupted"); } })),
      ).rejects.toThrow("interrupted");
      const [resumed] = await runScan([url], scanOptions(out, { resume: true }));
      const neverShown = (resumed.images ?? []).filter((r) => r.hidden?.action === "never-shown-on-load").map((r) => r.current.src);
      expect(neverShown).toEqual([`${base}/gone.png`]);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);
});
