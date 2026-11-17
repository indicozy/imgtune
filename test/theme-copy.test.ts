// Colour-scheme copies (0.4 rc9 regression): a theme copy is loaded and kept as a record, its hint never says "remove", and only a
// system-setting copy counts in the hidden totals. A timing state (shown on a second light read) is not a copy. A srcset candidate that
// cannot be read gets a resize estimate, not a silent zero (mercury, afd20ffe0609 shape).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { hiddenFixCore, hiddenTotalsOf, type HiddenEntry, type ImageRecord } from "../src/images.js";
import { THEME_CLASS_COPY_HINT, THEME_COPY_HINT, hiddenLines } from "../src/hints.js";
import { isThemeCopy, runScan } from "../src/remote.js";
import type { Viewport } from "../src/types.js";

const desktop: Viewport = { name: "desktop", width: 1280, height: 800, dpr: 1, mobile: false };

function hiddenEntry(viewport: string, width: number, bytes: number, themeCopy?: "system" | "class"): HiddenEntry {
  return {
    viewport: { name: viewport, width },
    bytes,
    hidden: "display",
    inPanel: false,
    lazy: false,
    ...(themeCopy !== undefined ? { themeCopy } : {}),
  } as HiddenEntry;
}

describe("colour-scheme copy decision", () => {
  it("is a copy only when shown in the dark read and hidden again on the light re-read", () => {
    expect(isThemeCopy(true, false)).toBe(true);
    // Shown on the second light read as well: a crossfade or carousel slide that moved between reads, not a colour-scheme copy.
    expect(isThemeCopy(true, true)).toBe(false);
    expect(isThemeCopy(false, false)).toBe(false);
  });
});

describe("colour-scheme copy hints and totals", () => {
  it("a system copy gets the system-setting hint, never 'remove', and counts in the totals", () => {
    const fix = hiddenFixCore([hiddenEntry("desktop", 1280, 5000, "system"), hiddenEntry("iphone-15", 390, 5000, "system")], 2);
    expect(fix?.themeCopy).toBe("system");
    const lines = hiddenLines(fix!).join("\n");
    expect(lines).toContain(THEME_COPY_HINT);
    expect(lines).toContain('media="(prefers-color-scheme: dark)"');
    expect(lines.toLowerCase()).not.toContain("remove");
    const totals = hiddenTotalsOf([{ hidden: fix } as unknown as ImageRecord], 2);
    expect(totals?.images).toBe(1);
    expect(totals?.bytesPerView).toBe(fix?.perViewBytes);
  });

  it("a class copy is informational: its record stays, the totals leave it out, and it never says 'remove'", () => {
    const fix = hiddenFixCore([hiddenEntry("desktop", 1280, 7000, "class")], 1);
    expect(fix?.themeCopy).toBe("class");
    const lines = hiddenLines(fix!).join("\n");
    expect(lines).toContain(THEME_CLASS_COPY_HINT);
    expect(lines.toLowerCase()).not.toContain("remove");
    expect(hiddenTotalsOf([{ hidden: fix } as unknown as ImageRecord], 1)).toBeUndefined();
  });

  it("a hidden element without a copy mark keeps its ordinary hint", () => {
    const fix = hiddenFixCore([hiddenEntry("desktop", 1280, 3000)], 1);
    expect(fix?.themeCopy).toBeUndefined();
    expect(hiddenLines(fix!).join("\n")).not.toContain(THEME_COPY_HINT);
  });
});

describe("srcset candidate that cannot be read (mercury shape)", () => {
  let base = "";
  let server: Server | undefined;
  let served: Buffer | undefined;

  beforeAll(async () => {
    served = await sharp({ create: { width: 1320, height: 1000, channels: 3, background: "#4a7", noise: { type: "gaussian", mean: 128, sigma: 60 } } })
      .png()
      .toBuffer();
    // The page's <picture> offers four widths, but the browser fetches only the widest (sizes 1320px). The 330w candidate that the
    // 300px slot needs is never served (404), as a candidate the page advertises but no request reached.
    const page = `<!doctype html><html><head><meta charset="utf-8"><title>picture</title></head><body>
<h1>Picture fixture</h1><p>Visible text for the page context.</p>
<picture><source srcset="/w.png?d=0.25 330w, /w.png?d=0.5 660w, /w.png?d=0.75 990w, /w.png 1320w" sizes="1320px">
<img src="/w.png" alt="" width="1320" height="1000" sizes="1320px" style="width:300px;height:auto"></picture>
</body></html>`;
    server = createServer((req, res) => {
      const url = req.url ?? "";
      if (url === "/" || url === "/page") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(page);
      }
      if (url === "/w.png") {
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(served);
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

  it("books a resize estimate (approx, a resize not a quality claim) and says why, instead of a silent zero", async () => {
    const out = await mkdtemp(join(tmpdir(), "imgtune-copy-"));
    try {
      const [result] = await runScan([`${base}/page`], {
        outDir: out,
        cwd: out,
        aggressive: false,
        quality: false,
        viewports: [desktop],
        log: () => undefined,
        resources: false,
      });
      expect(result.status).toBe("ok");
      const rec = (result.images ?? []).find((r) => r.current.src === `${base}/w.png`);
      expect(rec).toBeDefined();
      expect(rec?.fix.bytes.saved ?? 0).toBeGreaterThan(0);
      expect(rec?.fix.bytes.quality ?? 0).toBe(0);
      expect(rec?.fix.bytes.resize ?? 0).toBeGreaterThan(0);
      expect(rec?.fix.quality).toBeUndefined();
      expect(rec?.evidence.notes.join("\n")).toContain("srcset candidate not readable");
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);
});

describe("a vector (SVG) background layer keeps its file (princesspolly R2)", () => {
  let base = "";
  let server: Server | undefined;

  beforeAll(async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="11" height="11"><path d="M0 0h11v11H0z" fill="#333"/></svg>';
    const page = `<!doctype html><html><head><meta charset="utf-8"><title>svg bg</title>
<style>.chev{width:24px;height:24px;background:url(/c.svg) no-repeat center/contain}</style></head>
<body><h1>SVG background fixture</h1><p>Visible text for the page context.</p><div class="chev"></div></body></html>`;
    server = createServer((req, res) => {
      const url = req.url ?? "";
      if (url === "/" || url === "/page") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(page);
      }
      if (url === "/c.svg") {
        res.writeHead(200, { "content-type": "image/svg+xml" });
        return res.end(svg);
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

  it("records the file's src and its bytes, skipped as a vector, not an empty src with no bytes", async () => {
    const out = await mkdtemp(join(tmpdir(), "imgtune-svgbg-"));
    try {
      const [result] = await runScan([`${base}/page`], {
        outDir: out,
        cwd: out,
        aggressive: false,
        quality: false,
        viewports: [desktop],
        log: () => undefined,
        resources: false,
      });
      const bg = (result.images ?? []).find((r) => r.kind === "css-background" && r.current.src === `${base}/c.svg`);
      expect(bg).toBeDefined();
      expect(bg?.perViewport[0]?.servedBytes ?? 0).toBeGreaterThan(0);
      expect(bg?.perViewport[0]?.skipped).toBe("vector");
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);
});
