// The base side of a diff check (base.ts): reading a base scan folder, refusing another imgtune version or other settings,
// and making the base URL of a head URL. Fixtures are written under the worktree's ignored .imgtune folder.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PageResult } from "../../src/remote.js";
import { differingOptionKeys, readBaseScan, refuseMismatchedOptions, withOrigin } from "../../src/diff/base.js";
import { IMGTUNE_VERSION } from "../../src/version.js";

const OPTIONS = { imgtuneVersion: IMGTUNE_VERSION, aggressive: false, quality: true, viewports: ["desktop"], ignoreRobots: false, thirdParty: "allowed" };

const page = (url: string, extra: Partial<PageResult> = {}) => ({ url, complete: true, imgtuneVersion: IMGTUNE_VERSION, options: OPTIONS, ...extra }) as unknown as PageResult;

describe("readBaseScan", () => {
  const root = join(new URL("../..", import.meta.url).pathname, ".imgtune", "test-repos");
  let dir: string;

  beforeAll(async () => {
    await mkdir(root, { recursive: true });
    dir = await mkdtemp(join(root, "base-"));
    await mkdir(join(dir, "deep"));
    await mkdir(join(dir, "survey"));
    await writeFile(join(dir, "run.json"), JSON.stringify({ tool: "imgtune", mode: "check", version: IMGTUNE_VERSION }));
    await writeFile(join(dir, "deep", "a.json"), JSON.stringify(page("https://s.example/a")));
    await writeFile(join(dir, "deep", "interrupted.json"), JSON.stringify({ ...page("https://s.example/b"), complete: undefined }));
    await writeFile(join(dir, "survey", "c.json"), JSON.stringify(page("https://s.example/c")));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("keeps the complete deep pages by URL, and not the survey or interrupted ones", async () => {
    const base = await readBaseScan(dir, "/");
    expect([...base.pages.keys()]).toEqual(["https://s.example/a"]);
    expect(base.version).toBe(IMGTUNE_VERSION);
  });

  it("refuses a folder that is not an imgtune check, with the reason", async () => {
    await expect(readBaseScan(join(dir, "survey"), "/")).rejects.toThrow("has no run.json");
    const other = join(dir, "other");
    await mkdir(other, { recursive: true });
    await writeFile(join(other, "run.json"), JSON.stringify({ tool: "something", mode: "check", version: IMGTUNE_VERSION }));
    await expect(readBaseScan(other, "/")).rejects.toThrow("is not an imgtune check or audit folder");
  });

  it("refuses a base scan made by another imgtune version", async () => {
    const old = join(dir, "old");
    await mkdir(old, { recursive: true });
    await writeFile(join(old, "run.json"), JSON.stringify({ tool: "imgtune", mode: "check", version: "0.1.0" }));
    await expect(readBaseScan(old, "/")).rejects.toThrow("was made by imgtune 0.1.0; this is");
  });

  it("refuses a page of another imgtune version", async () => {
    const mixed = join(dir, "mixed");
    await mkdir(join(mixed, "deep"), { recursive: true });
    await writeFile(join(mixed, "run.json"), JSON.stringify({ tool: "imgtune", mode: "check", version: IMGTUNE_VERSION }));
    await writeFile(join(mixed, "deep", "x.json"), JSON.stringify({ ...page("https://s.example/x"), imgtuneVersion: "0.1.0" }));
    await expect(readBaseScan(mixed, "/")).rejects.toThrow("refused");
  });
});

describe("base settings and URLs", () => {
  it("names the scan options that differ between a base page and a head page", () => {
    const head = page("https://s.example/a", { options: { ...OPTIONS, viewports: ["mobile"], checks: ["audio"] } as never });
    expect(differingOptionKeys(page("https://s.example/a"), head)).toEqual(["checks", "viewports"]);
    expect(differingOptionKeys(page("https://s.example/a"), page("https://s.example/a"))).toEqual([]);
  });

  it("refuses a head page whose base page was scanned with other settings, naming the setting", () => {
    const base = { dir: "/base", version: IMGTUNE_VERSION, pages: new Map([["https://s.example/a", page("https://s.example/a", { options: { ...OPTIONS, quality: false } as never })]]) };
    expect(() => refuseMismatchedOptions(base, page("https://s.example/a"))).toThrow("other settings (quality)");
    expect(() => refuseMismatchedOptions(base, page("https://s.example/unknown"))).not.toThrow();
  });

  it("makes the base URL of a head URL by swapping the origin, keeping the path, query and fragment", () => {
    expect(withOrigin("https://shop.example/blog/a?x=1#top", "https://staging.example")).toBe("https://staging.example/blog/a?x=1#top");
    expect(withOrigin("https://shop.example", "http://localhost:3000")).toBe("http://localhost:3000/");
  });
});
