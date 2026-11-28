// A page that reloads itself on a timer: a burst of reloads that settles (`/burst`), and one that never settles (`/forever`).
// The CLI runs as a child process (dist/cli.js, so `npm run build` first). The server is local and the page is generic.
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const CLI = resolve(import.meta.dirname, "..", "dist", "cli.js");
const BUILT = existsSync(CLI);
const SCAN_TIMEOUT_MS = 170_000;
/** The reload period: shorter than a read of the page, so every read is cut by the next reload. */
const RELOAD_MS = 10;

/** A page that reloads itself every RELOAD_MS until it has reloaded `stopAfter` times (counted in `?n=`), then shows the image. */
function burstPage(stopAfter: number): string {
  return `<!doctype html><meta charset="utf-8"><title>burst</title>
<img src="/small.png" width="200" height="200" alt="">
<script>
  var n = Number(new URLSearchParams(location.search).get("n") || 0);
  if (n < ${stopAfter}) setTimeout(function () { location.href = location.pathname + "?n=" + (n + 1); }, ${RELOAD_MS});
</script>`;
}

/** A page that reloads itself every RELOAD_MS, forever. */
const FOREVER_PAGE = `<!doctype html><meta charset="utf-8"><title>forever</title>
<img src="/small.png" width="200" height="200" alt="">
<script>setTimeout(function () { location.reload(); }, ${RELOAD_MS});</script>`;

describe("a page that keeps reloading itself (CLI scan, local server)", () => {
  let server: Server;
  let base = "";
  let scratch = "";

  beforeAll(async () => {
    if (!BUILT) return;
    scratch = await mkdtemp(join(tmpdir(), "imgtune-burst-"));
    const png = await sharp({ create: { width: 200, height: 200, channels: 3, background: "#3366cc" } }).png().toBuffer();
    server = createServer((req, res) => {
      const path = new URL(req.url ?? "/", "http://x").pathname;
      if (path === "/small.png") {
        res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" }).end(png);
      } else if (path === "/burst") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(burstPage(6));
      } else if (path === "/forever") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(FOREVER_PAGE);
      } else {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolveClose) => (server ? server.close(() => resolveClose()) : resolveClose()));
    if (scratch !== "") await rm(scratch, { recursive: true, force: true });
  });

  /** Runs `imgtune scan <url>` with the given viewports; resolves with the exit code, all output and the wall time. */
  function scan(url: string, viewports: string, name: string): Promise<{ code: number; output: string; ms: number; out: string }> {
    const out = join(scratch, name);
    const started = Date.now();
    return new Promise((resolveRun) => {
      execFile(
        process.execPath,
        [CLI, "scan", url, "--viewports", viewports, "--no-cache", "--out", out],
        { env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" }, timeout: SCAN_TIMEOUT_MS },
        (error, stdout, stderr) => {
          const code = error === null ? 0 : typeof error.code === "number" ? error.code : -1;
          resolveRun({ code, output: `${stdout}${stderr}`, ms: Date.now() - started, out });
        },
      );
    });
  }

  it.skipIf(!BUILT)("a page that reloads six times and then settles is scanned, with its image measured", async () => {
    const run = await scan(`${base}/burst`, "desktop", "burst");
    expect(run.output).not.toMatch(/Node\.js v\d/);
    expect(run.output).not.toContain("kept navigating");
    expect(run.code).toBe(0);
    const file = readdirSync(run.out).find((name) => name.endsWith(".json") && name.includes("burst"));
    expect(file).toBeDefined();
    const page = JSON.parse(await readFile(join(run.out, file!), "utf8")) as { status: string; perViewport: { desktop: { images: { url: string }[] } } };
    expect(page.status).toBe("ok");
    expect(page.perViewport.desktop.images.some((img) => img.url.endsWith("/small.png"))).toBe(true);
  }, SCAN_TIMEOUT_MS + 10_000);

  it.skipIf(!BUILT).each([
    ["one viewport", "desktop"],
    ["two viewports", "desktop,iphone-15"],
  ])("a page that reloads forever fails with the reason, within a bound (%s)", async (_label, viewports) => {
    const run = await scan(`${base}/forever`, viewports, `forever-${viewports.length}`);
    expect(run.output).not.toMatch(/Node\.js v\d/);
    expect(run.output).toContain("kept navigating");
    expect(run.ms).toBeLessThan(SCAN_TIMEOUT_MS);
  }, SCAN_TIMEOUT_MS + 10_000);
});
