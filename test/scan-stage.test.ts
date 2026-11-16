// The stage of a scan (src/stage.ts): a measured page is written to the out dir before the run's analysis, so an
// interrupted run is resumed without measuring its pages again, and the resumed numbers are those of a page analysed alone.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { runScan, scanOnce, type ScanOptions } from "../src/remote.js";
import { getCoverage, putCoverage, STAGE_DIR_NAME } from "../src/stage.js";
import type { CoverageRead } from "../src/js/capture.js";
import type { Viewport } from "../src/types.js";

const desktop: Viewport = { name: "desktop", width: 1280, height: 800, dpr: 1, mobile: false };
/** A string only the served /app.js holds: it must never be in a staged page's JSON (its coverage text is a blob). */
const COVERAGE_MARKER = "stage-coverage-marker-7f3a";

describe("runScan stages each measured page", () => {
  let base = "";
  let server: Server | undefined;
  /** Page document requests by path: a page measured again is counted again. */
  const hits: Record<string, number> = {};

  beforeAll(async () => {
    // A 320-px image: the /p pages draw it at 320 px, the /wide page at 80 px (so it gets a resize estimate).
    const png = await sharp({ create: { width: 320, height: 200, channels: 3, background: "#6a8" } }).png().toBuffer();
    // A noisy JPEG for the /wide page: a photo-like file, so its quality-matched resize estimate is a real saving.
    const jpg = await sharp({ create: { width: 320, height: 200, channels: 3, background: "#777", noise: { type: "gaussian", mean: 128, sigma: 40 } } })
      .jpeg({ quality: 90 })
      .toBuffer();
    // A 180 KB WebM for the /v/a page: an autoplaying <video>, so its media response is what the video record reads.
    const clip = readFileSync(fileURLToPath(new URL("./fixtures/media/clip.webm", import.meta.url)));
    const page = (body: string) =>
      `<!doctype html><html><head><meta charset="utf-8"><title>fixture</title></head><body>${body}</body></html>`;
    server = createServer((req, res) => {
      const url = req.url ?? "";
      if (url === "/pic.png") {
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(png);
      }
      if (url === "/pic.jpg") {
        res.writeHead(200, { "content-type": "image/jpeg" });
        return res.end(jpg);
      }
      if (url.startsWith("/p/")) {
        hits[url] = (hits[url] ?? 0) + 1;
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(page('<img src="/pic.png" width="320" height="200" alt="">'));
      }
      if (url === "/clip.webm") {
        // A static file's length is sent: the media bytes come from the headers, never from the body.
        res.writeHead(200, { "content-type": "video/webm", "content-length": String(clip.length) });
        return res.end(clip);
      }
      if (url === "/v/a") {
        hits[url] = (hits[url] ?? 0) + 1;
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(page('<video src="/clip.webm" autoplay muted loop playsinline width="320" height="180"></video>'));
      }
      if (url === "/wide") {
        hits[url] = (hits[url] ?? 0) + 1;
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(page('<img src="/pic.jpg" width="80" height="50" alt="">'));
      }
      if (url === "/js/a") {
        hits[url] = (hits[url] ?? 0) + 1;
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(page('<script src="/app.js"></script>'));
      }
      if (url === "/app.js") {
        // Over KEEP_MIN_BYTES, so its text is kept in the page's coverage read (see js/capture.ts).
        res.writeHead(200, { "content-type": "text/javascript" });
        return res.end(`// ${COVERAGE_MARKER}\nwindow.stageMarker = 1;\n${"/* padding */ ".repeat(600)}`);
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
    ...over,
  });

  const jsonFilesIn = (dir: string): string[] => readdirSync(dir).filter((name) => name.endsWith(".json"));

  it("does not measure a staged page again when an interrupted run is resumed, and matches a page analysed alone", async () => {
    const out = await mkdtemp(join(tmpdir(), "imgtune-stage-phase2-"));
    try {
      const urls = [`${base}/p/a`, `${base}/wide`];
      // Interrupted after both pages are measured and staged: at the start of the analysis.
      await expect(
        runScan(
          urls,
          scanOptions(out, {
            log: (message) => {
              if (message.startsWith("estimates:")) throw new Error("interrupted");
            },
          }),
        ),
      ).rejects.toThrow("interrupted");
      expect(jsonFilesIn(out)).toHaveLength(0);
      expect(readdirSync(join(out, STAGE_DIR_NAME, "blobs")).length).toBeGreaterThan(0);
      const measured = { ...hits };
      expect(measured["/p/a"]).toBe(1);

      const results = await runScan(urls, scanOptions(out, { resume: true }));
      expect(hits).toEqual(measured);
      expect(results.every((r) => r.status === "ok" && r.complete === true)).toBe(true);
      expect(jsonFilesIn(out)).toHaveLength(2);
      expect(existsSync(join(out, STAGE_DIR_NAME))).toBe(false);

      // The numbers of the resumed pages are those of each page analysed alone (no stage, all in memory).
      for (const url of urls) {
        const alone = await scanOnce(url, scanOptions(out));
        const resumed = results.find((r) => r.url === url);
        expect(resumed?.page).toEqual(alone.page);
        expect(resumed?.groups).toEqual(alone.groups);
      }
      expect(results.find((r) => r.url === `${base}/wide`)?.page?.exactEstPct).toBeGreaterThan(0);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);

  it("keeps the media responses of a staged page, so its video record is the one a page analysed alone gets", async () => {
    const out = await mkdtemp(join(tmpdir(), "imgtune-stage-media-"));
    try {
      const url = `${base}/v/a`;
      // Interrupted after the page is measured and staged: the video's media response is only in the stage.
      await expect(
        runScan(
          [url],
          scanOptions(out, {
            log: (message) => {
              if (message.startsWith("estimates:")) throw new Error("interrupted");
            },
          }),
        ),
      ).rejects.toThrow("interrupted");

      const results = await runScan([url], scanOptions(out, { resume: true }));
      // The reference is an uninterrupted runScan in its own folder: scanOnce runs no media phase, so its record has no
      // file length from the phase's Range probe, and the scan's record does.
      const freshOut = await mkdtemp(join(tmpdir(), "imgtune-stage-media-fresh-"));
      try {
        const [alone] = await runScan([url], scanOptions(freshOut));
        const videos = results.find((r) => r.url === url)?.videos;
        expect(videos).toHaveLength(1);
        // An autoplaying video costs its whole file per view, read from the staged media response.
        expect(videos?.[0].bytes.perView).toBeGreaterThanOrEqual(180_084);
        expect(videos?.[0].bytes).toEqual(alone.videos?.[0].bytes);
      } finally {
        await rm(freshOut, { recursive: true, force: true });
      }
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);

  it("measures only the pages the interrupted run did not reach", async () => {
    const out = await mkdtemp(join(tmpdir(), "imgtune-stage-phase1-"));
    try {
      const before = { ...hits };
      const urls = [`${base}/p/b`, `${base}/p/c`];
      // Interrupted in phase 1, as the second page starts: the first is staged, the second is not yet.
      await expect(
        runScan(
          urls,
          scanOptions(out, {
            log: (message) => {
              if (message.startsWith("scanning") && message.includes("/p/c")) throw new Error("interrupted");
            },
          }),
        ),
      ).rejects.toThrow("interrupted");
      expect(hits["/p/b"]).toBe((before["/p/b"] ?? 0) + 1);
      expect(hits["/p/c"] ?? 0).toBe(before["/p/c"] ?? 0);

      const results = await runScan(urls, scanOptions(out, { resume: true }));
      expect(hits["/p/b"]).toBe((before["/p/b"] ?? 0) + 1);
      expect(hits["/p/c"]).toBe((before["/p/c"] ?? 0) + 1);
      expect(results.map((r) => r.url)).toEqual(urls);
      expect(results.every((r) => r.status === "ok" && r.complete === true)).toBe(true);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);

  it("stages a page's coverage text as blobs, not inline in its JSON, and resumes from them", async () => {
    const out = await mkdtemp(join(tmpdir(), "imgtune-stage-coverage-"));
    try {
      const url = `${base}/js/a`;
      await expect(
        runScan(
          [url],
          scanOptions(out, {
            log: (message) => {
              if (message.startsWith("estimates:")) throw new Error("interrupted");
            },
          }),
        ),
      ).rejects.toThrow("interrupted");

      const stageDir = join(out, STAGE_DIR_NAME);
      const [stagedName] = jsonFilesIn(stageDir);
      const stagedText = readFileSync(join(stageDir, stagedName), "utf8");
      // The page JSON holds no file text: the marker lives only in the coverage blob.
      expect(stagedText).not.toContain(COVERAGE_MARKER);
      const staged = JSON.parse(stagedText) as { observations: { coverage?: unknown; coverageBlobs?: { js: string[] } }[] };
      expect(staged.observations.some((obs) => obs.coverage !== undefined)).toBe(false);
      expect(staged.observations.some((obs) => (obs.coverageBlobs?.js.length ?? 0) > 0)).toBe(true);

      const results = await runScan([url], scanOptions(out, { resume: true }));
      expect(results.every((r) => r.status === "ok" && r.complete === true)).toBe(true);
      const [alone] = await runScan([url], scanOptions(await mkdtemp(join(tmpdir(), "imgtune-stage-coverage-alone-"))));
      expect(results[0]?.page).toEqual(alone?.page);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);

  it("reads back the coverage entries it staged, text and ranges exactly", async () => {
    const stageDir = await mkdtemp(join(tmpdir(), "imgtune-stage-coverage-rt-"));
    try {
      const coverage: CoverageRead = {
        js: [{ url: "http://x/a.js", text: "var s = 'é\u{1F600}\"\\\n';", functions: [{ functionName: "f", isBlockCoverage: false, ranges: [{ startOffset: 0, endOffset: 5, count: 1 }] }] }],
        css: [{ url: "http://x/a.css", text: "a{color:red}", ranges: [{ start: 0, end: 5 }] }],
      };
      const staged = await putCoverage(stageDir, coverage);
      expect(staged.js).toHaveLength(1);
      expect(staged.css).toHaveLength(1);
      expect(await getCoverage(stageDir, staged)).toEqual(coverage);
    } finally {
      await rm(stageDir, { recursive: true, force: true });
    }
  });
});
