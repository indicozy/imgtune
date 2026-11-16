// A redirect that lands on a 204 aborts that navigation (ERR_ABORTED). Playwright's HAR replay starts such a navigation on the
// server with no caller to report to, so the rejection used to end the run. The CLI runs as a child process (dist/cli.js, so
// `npm run build` first): a crash shows as its exit code and its output. The fixture is a generic HAR, no real sites.
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { harKey } from "../src/replay.js";
import { isNavigationAbort } from "../src/unhandled.js";

const CLI = resolve(import.meta.dirname, "..", "dist", "cli.js");
const BUILT = existsSync(CLI);

interface Recorded {
  url: string;
  status: number;
  location?: string;
  html?: string;
}

/** A HAR file with the given responses: the replay serves each request from it and aborts any other. */
function harOf(entries: Recorded[]): string {
  return JSON.stringify({
    log: {
      version: "1.2",
      creator: { name: "fixture", version: "1" },
      entries: entries.map((e) => ({
        startedDateTime: "2026-01-01T00:00:00.000Z",
        time: 1,
        request: { method: "GET", url: e.url, httpVersion: "HTTP/1.1", headers: [], queryString: [], cookies: [], headersSize: -1, bodySize: 0 },
        response: {
          status: e.status,
          statusText: "",
          httpVersion: "HTTP/1.1",
          headers: e.location !== undefined ? [{ name: "location", value: e.location }] : [{ name: "content-type", value: "text/html; charset=utf-8" }],
          cookies: [],
          content: { size: e.html?.length ?? 0, mimeType: "text/html", text: e.html ?? "" },
          redirectURL: e.location ?? "",
          headersSize: -1,
          bodySize: e.html?.length ?? 0,
        },
        cache: {},
        timings: { send: 0, wait: 0, receive: 0 },
      })),
    },
  });
}

describe("navigation aborts do not end a scan", () => {
  let server: Server;
  let base = "";
  let scratch = "";

  beforeAll(async () => {
    if (!BUILT) return;
    scratch = await mkdtemp(join(tmpdir(), "imgtune-nav-abort-"));
    server = createServer((_req, res) => {
      res.writeHead(404).end();
    });
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolveClose) => (server ? server.close(() => resolveClose()) : resolveClose()));
    if (scratch !== "") await rm(scratch, { recursive: true, force: true });
  });

  /** Runs `imgtune scan` on the page with the HAR in `dir`, and resolves with the exit code and all output. */
  function scan(dir: string): Promise<{ code: number; output: string }> {
    return new Promise((resolveRun) => {
      execFile(
        process.execPath,
        [CLI, "scan", `${base}/`, "--viewports", "desktop", "--no-cache", "--out", join(dir, "out")],
        { env: { ...process.env, IMGTUNE_REPLAY_HAR: dir }, timeout: 170_000 },
        (error, stdout, stderr) => {
          const code = error === null ? 0 : typeof error.code === "number" ? error.code : -1;
          resolveRun({ code, output: `${stdout}${stderr}` });
        },
      );
    });
  }

  it.skipIf(!BUILT)("a cookie-sync iframe redirected into a 204 does not crash the scan", async () => {
    const dir = join(scratch, "subframe");
    await mkdir(dir, { recursive: true });
    const sync = `${base}/sync`;
    const landing = `${base}/setuid?bidder=sync&uid=OPTOUT`;
    const page = `${base}/`;
    await writeFile(
      join(dir, `${harKey(page)}-desktop.har`),
      harOf([
        {
          url: page,
          status: 200,
          html: '<!doctype html><meta charset="utf-8"><title>page</title><p>the page</p><iframe src="/sync"></iframe>',
        },
        { url: sync, status: 302, location: landing },
        { url: landing, status: 204 },
      ]),
    );
    const { code, output } = await scan(dir);
    expect(output).not.toMatch(/Node\.js v\d/);
    expect(output).not.toContain("NavigationAbortedError");
    expect(code).toBe(0);
  }, 180_000);

  it.skipIf(!BUILT)("a main document redirected into a 204 fails that page with the reason, and the run ends", async () => {
    const dir = join(scratch, "mainframe");
    await mkdir(dir, { recursive: true });
    const page = `${base}/`;
    const landing = `${base}/setuid?bidder=main&uid=OPTOUT`;
    await writeFile(join(dir, `${harKey(page)}-desktop.har`), harOf([{ url: page, status: 302, location: landing }, { url: landing, status: 204 }]));
    const { output } = await scan(dir);
    expect(output).not.toMatch(/Node\.js v\d/);
    expect(output).toContain("ERR_ABORTED");
  }, 180_000);

  it("classifies a navigation abort and nothing else", () => {
    expect(isNavigationAbort(Object.assign(new Error("net::ERR_ABORTED at https://a.test/x"), { name: "NavigationAbortedError" }))).toBe(true);
    expect(isNavigationAbort(new Error("page.goto: net::ERR_ABORTED at https://a.test/x"))).toBe(true);
    expect(isNavigationAbort(new Error("Target page, context or browser has been closed"))).toBe(false);
    expect(isNavigationAbort("net::ERR_ABORTED")).toBe(false);
  });
});
