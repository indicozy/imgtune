import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { runScan } from "../src/remote.js";
import type { Viewport } from "../src/types.js";

// rc5 (shadcn-svelte-rc5 1, svelte-dev-rc5 1): a sizes value on a <picture>'s <source> is the image's current sizes. The img has none.
const DESK: Viewport = { name: "desktop", width: 1280, height: 800, dpr: 1, mobile: false };
const SOURCE_SIZES = "640px";

describe("a picture's source sizes are the image's current sizes (rc5)", () => {
  let server: Server | undefined;
  let base = "";

  beforeAll(async () => {
    const png = await sharp({ create: { width: 800, height: 500, channels: 3, background: "#4a8" } }).png().toBuffer();
    const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>pic</title></head>
      <body><main><picture><source type="image/png" sizes="${SOURCE_SIZES}" srcset="/shot.png 400w, /shot.png 800w"><img id="shot" src="/shot.png" alt="shot" width="640" height="400"></picture></main></body></html>`;
    // Two sources: the first is for another viewport (its media never holds here) and carries other sizes; the second serves the file.
    const twoPage = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>two</title></head>
      <body><main><picture><source media="(min-width: 2000px)" type="image/png" sizes="100vw" srcset="/other.png 400w"><source type="image/png" sizes="640px" srcset="/shot.png 400w, /shot.png 800w"><img id="shot2" src="/shot.png" alt="shot" width="640" height="400"></picture></main></body></html>`;
    const started = await new Promise<{ base: string; server: Server }>((resolve) => {
      const s = createServer((req, res) => {
        const url = req.url ?? "/";
        if (url.startsWith("/shot.png")) {
          res.writeHead(200, { "content-type": "image/png" });
          return res.end(png);
        }
        if (url === "/") {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          return res.end(page);
        }
        if (url === "/two") {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          return res.end(twoPage);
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

  it("reads the sizes of the source that holds the served file, not the first source with sizes (Fable review 8)", async () => {
    const out = mkdtempSync(join(tmpdir(), "imgtune-picture-"));
    const [result] = await runScan([`${base}/two`], { outDir: out, cwd: out, aggressive: false, quality: false, viewports: [DESK], log: () => {} });
    const record = (result.images ?? []).find((r) => r.locator.selector.includes("#shot2"));
    expect(record?.current.sizes).toBe("640px");
  }, 180_000);

  it("reads the source's sizes as the current sizes, so an applied proposal is not a pending change", async () => {
    const out = mkdtempSync(join(tmpdir(), "imgtune-picture-"));
    const [result] = await runScan([`${base}/`], { outDir: out, cwd: out, aggressive: false, quality: false, viewports: [DESK], log: () => {} });
    const record = (result.images ?? []).find((r) => r.locator.selector.includes("#shot"));
    expect(record).toBeDefined();
    expect(record?.current.sizes).toBe(SOURCE_SIZES);
    expect(record?.fix.sizes).toBeUndefined();
  }, 180_000);
});
