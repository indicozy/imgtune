// The dev-server index end to end on the Next fixture: `imgtune index` against `next dev` (Turbopack, Server Components), then a
// diff run that changes components/Card.tsx and must pick the fixture page through the index. The fixture is copied into a git
// repository under .imgtune/test-repos (git-ignored), so the index has a commit to key it by. Needs dist/ (npm run build).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer as createNetServer, type AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { newDiffOptions } from "../src/diff/flags.js";
import { planDiff } from "../src/diff/run.js";
import type { ProjectIndex } from "../src/diff/index-file.js";

const ROOT = resolve(import.meta.dirname, "..");
const FIXTURE = resolve(import.meta.dirname, "fixtures/next-app");
const WORK = resolve(ROOT, ".imgtune/test-repos/index-e2e");
const APP = join(WORK, "next-app");
const CLI = join(ROOT, "dist/cli.js");
const MINUTE = 60_000;
const CHILD_ENV = { ...process.env, NEXT_TELEMETRY_DISABLED: "1", CI: "" };
const GIT = ["-c", "user.name=imgtune-test", "-c", "user.email=imgtune-test@example.test"];

let dev: ChildProcess | undefined;
let pageUrl = "";

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolvePort(port));
    });
  });
}

async function statusOf(url: string): Promise<number | undefined> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    await res.arrayBuffer().catch(() => undefined);
    return res.status;
  } catch {
    return undefined;
  }
}

beforeAll(async () => {
  await rm(WORK, { recursive: true, force: true });
  await mkdir(APP, { recursive: true });
  await cp(FIXTURE, APP, { recursive: true, filter: (src) => !src.split("/").some((part) => part === "node_modules" || part === ".next" || part === ".imgtune") });
  execFileSync("git", [...GIT, "init", "-q", "-b", "main"], { cwd: APP });
  execFileSync("git", [...GIT, "add", "-A"], { cwd: APP });
  execFileSync("git", [...GIT, "commit", "-q", "-m", "fixture"], { cwd: APP });
  execFileSync("pnpm", ["install", "--frozen-lockfile"], { cwd: APP, stdio: "pipe", env: CHILD_ENV, timeout: 10 * MINUTE });

  const port = await freePort();
  pageUrl = `http://127.0.0.1:${port}/ae-en/eyeglasses`;
  dev = spawn("pnpm", ["exec", "next", "dev", "-p", String(port), "--hostname", "127.0.0.1"], { cwd: APP, env: CHILD_ENV, detached: true, stdio: "ignore" });
  const deadline = Date.now() + 8 * MINUTE;
  while (Date.now() < deadline && (await statusOf(pageUrl)) !== 200) await sleep(1000);
  expect(await statusOf(pageUrl)).toBe(200);
}, 20 * MINUTE);

afterAll(async () => {
  if (dev?.pid !== undefined) {
    try {
      process.kill(-dev.pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
  await rm(WORK, { recursive: true, force: true });
});

describe("imgtune index on the Next dev server", () => {
  it("indexes the page, with its Server Component owners resolved to project files", async () => {
    const outFile = join(WORK, "index.json");
    execFileSync(process.execPath, [CLI, "index", pageUrl, "--out-index", outFile, "--out", join(WORK, "scan")], { cwd: APP, env: CHILD_ENV, stdio: "pipe", timeout: 10 * MINUTE });
    const index = JSON.parse(await readFile(outFile, "utf8")) as ProjectIndex;
    expect(index.version).toBe(1);
    const page = index.pages[pageUrl];
    expect(page).toBeDefined();
    expect(page.owners).toEqual(expect.arrayContaining(["components/Card.tsx", "app/[store]/[...slug]/page.tsx", "app/layout.tsx"]));
    expect(page.sources).toEqual({ owners: true, chunkMaps: true });
    expect(index.files["components/Card.tsx"]).toEqual([pageUrl]);
  }, 20 * MINUTE);

  it("picks the fixture page when components/Card.tsx changes, through the index written at HEAD", async () => {
    const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: APP, encoding: "utf8" }).trim();
    const indexFile = join(APP, ".imgtune/index", `${commit}.json`);
    await mkdir(join(APP, ".imgtune/index"), { recursive: true });
    execFileSync(process.execPath, [CLI, "index", pageUrl, "--out-index", indexFile, "--out", join(WORK, "scan-head")], { cwd: APP, env: CHILD_ENV, stdio: "pipe", timeout: 10 * MINUTE });
    // A change to the card, not committed: the diff run reads the working tree (CI unset).
    const card = join(APP, "components/Card.tsx");
    await writeFile(card, (await readFile(card, "utf8")).replace("quality={90}", "quality={80}"));
    const logs: string[] = [];
    const plan = await planDiff({
      cwd: APP,
      options: { ...newDiffOptions(), since: "HEAD" },
      urls: [pageUrl],
      agent: [],
      samplePerPattern: 3,
      log: (message) => logs.push(message),
      env: { ...CHILD_ENV, CI: "" },
    });
    expect(plan.pick.pages.map((p) => p.url)).toEqual([pageUrl]);
    expect(plan.pick.pages[0].reasons).toContain("indexed file components/Card.tsx");
    expect(logs.some((line) => line.startsWith("index: ") && line.includes(commit.slice(0, 12)))).toBe(true);
  }, 20 * MINUTE);
});
