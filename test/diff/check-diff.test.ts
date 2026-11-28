// The diff check end to end (check.ts with diff/run.ts): a small git repo with a Next-style tree, a local sitemap, and the
// browser step (runScan) stubbed to return measured-shaped pages. It checks which pages are scanned, the base-url scan, the
// site-wide fallback, the unmapped files, and the flag errors. The image numbers are not stubbed, so the classes are empty here;
// the mapping and the classes are tested in items.test.ts and classify.test.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { IMGTUNE_VERSION } from "../../src/version.js";

const run = promisify(execFile);

vi.mock("../../src/remote.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/remote.js")>();
  return {
    ...actual,
    runScan: vi.fn(async (urls: string[]) =>
      urls.map((url) => ({
        url,
        host: new URL(url).host,
        status: "ok",
        scannedAt: "2026-11-15T00:00:00.000Z",
        imgtuneVersion: IMGTUNE_VERSION,
        metric: "ssimulacra2",
        delta: 0,
        viewports: [],
        nextjs: false,
        perViewport: {},
        groups: [],
        counts: { images: 0, qualityNA: 0, skipped: 0, blockedRequests: 0, byLoader: {} },
      })),
    ),
  };
});

const { runScan } = await import("../../src/remote.js");
const { checkCommand } = await import("../../src/check.js");

const ORIGIN = "https://shop.example";
const SITEMAP = `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${["/", "/about", "/blog/a", "/blog/b"]
  .map((p) => `<url><loc>${ORIGIN}${p}</loc></url>`)
  .join("")}</urlset>`;

const FILES: Record<string, string> = {
  "app/layout.tsx": "export default ({ children }) => children;",
  "app/page.tsx": "export default () => null;",
  "app/about/page.tsx": 'import Card from "../../components/card";\nexport default () => Card;',
  "app/blog/[slug]/page.tsx": 'import Card from "../../../components/card";\nexport default () => Card;',
  "components/card.tsx": "export default () => null;",
  "lib/orphan.ts": "export const x = 1;",
  "package.json": "{}",
};

describe("imgtune check with a diff, end to end (browser stubbed)", () => {
  const root = join(new URL("../..", import.meta.url).pathname, ".imgtune", "test-repos");
  let repo: string;
  const scanned = () => (runScan as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0] as string[]);

  beforeAll(async () => {
    await mkdir(root, { recursive: true });
    repo = await mkdtemp(join(root, "check-diff-"));
    for (const [path, text] of Object.entries(FILES)) {
      await mkdir(join(repo, path, ".."), { recursive: true });
      await writeFile(join(repo, path), text);
    }
    await writeFile(join(repo, "sitemap.xml"), SITEMAP);
    const git = (...args: string[]) => run("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", ...args], { cwd: repo });
    await git("init", "-q", "-b", "main");
    await git("add", "-A");
    await git("commit", "-q", "-m", "base");
  });

  afterAll(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  beforeEach(() => {
    (runScan as unknown as ReturnType<typeof vi.fn>).mockClear();
  });

  it("scans only the picked pages for a shared component, and logs each page with its reasons", async () => {
    await writeFile(join(repo, "changed.txt"), "components/card.tsx\nlib/orphan.ts\n");
    const logs: string[] = [];
    const out = await checkCommand(["--urls-from", "sitemap.xml", "--changed-files", "changed.txt", "--out", join(repo, "out-1")], repo, (m) => logs.push(m));
    expect(scanned()).toEqual([[`${ORIGIN}/about`, `${ORIGIN}/blog/a`, `${ORIGIN}/blog/b`]]);
    expect(logs).toContain(`page ${ORIGIN}/about: imports components/card.tsx via app/about/page.tsx`);
    expect(logs).toContain(`unmapped: lib/orphan.ts (not a page file)`);
    expect(out.output).toContain("This change: +0.0 KB per view on 3 pages");
    const manifest = JSON.parse(await readFile(join(repo, "out-1", "run.json"), "utf8"));
    expect(manifest.diff.pages.map((p: { url: string }) => p.url)).toEqual([`${ORIGIN}/about`, `${ORIGIN}/blog/a`, `${ORIGIN}/blog/b`]);
    expect(manifest.diff.unmapped).toEqual([{ file: "lib/orphan.ts", why: "not a page file" }]);
    expect(manifest.diff.base).toBe("none");
  });

  it("scans the same pages on the base origin with --base-url, and records the base", async () => {
    await writeFile(join(repo, "changed.txt"), "components/card.tsx\n");
    await checkCommand(["--urls-from", "sitemap.xml", "--changed-files", "changed.txt", "--base-url", "https://staging.example", "--out", join(repo, "out-2")], repo, () => {});
    expect(scanned()).toEqual([
      [`${ORIGIN}/about`, `${ORIGIN}/blog/a`, `${ORIGIN}/blog/b`],
      ["https://staging.example/about", "https://staging.example/blog/a", "https://staging.example/blog/b"],
    ]);
    const manifest = JSON.parse(await readFile(join(repo, "out-2", "run.json"), "utf8"));
    expect(manifest.diff.base).toBe("base-url https://staging.example");
  });

  it("falls back to the sampled check over the whole list when a site-wide file changed and there is no base", async () => {
    await writeFile(join(repo, "changed.txt"), "package.json\n");
    const logs: string[] = [];
    await checkCommand(["--urls-from", "sitemap.xml", "--changed-files", "changed.txt", "--out", join(repo, "out-3")], repo, (m) => logs.push(m));
    expect(logs).toContain("site-wide: package.json (package.json)");
    expect(logs).toContain("site-wide change: the sampled check runs over the whole list; no per-page diff");
    const manifest = JSON.parse(await readFile(join(repo, "out-3", "run.json"), "utf8"));
    expect(manifest.diff.pages).toEqual([]);
    expect(manifest.diff.siteWide).toEqual([{ file: "package.json", reason: "package.json" }]);
  });

  it("diffs a sample of the URL list on head and base when a site-wide file changed and there is a base", async () => {
    await writeFile(join(repo, "changed.txt"), "package.json\n");
    const logs: string[] = [];
    const out = await checkCommand(
      ["--urls-from", "sitemap.xml", "--changed-files", "changed.txt", "--base-url", "https://staging.example", "--out", join(repo, "out-4")],
      repo,
      (m) => logs.push(m),
    );
    expect(logs).toContain("site-wide change: diffing a sample of 4 of 4 URL(s) on head and base");
    expect(scanned()).toHaveLength(2);
    expect(scanned()[0]).toHaveLength(4);
    expect(scanned()[1]).toHaveLength(4);
    expect(out.output).toContain("Site-wide (the pages are a sample: 4 of 4 URL(s)):");
    const manifest = JSON.parse(await readFile(join(repo, "out-4", "run.json"), "utf8"));
    expect(manifest.diff.base).toBe("base-url https://staging.example");
    expect(manifest.diff.sample).toEqual({ sampled: 4, listed: 4 });
    expect(manifest.diff.pages.map((p: { reasons: string[] }) => p.reasons)).toEqual(Array(4).fill(["site-wide sample (package.json)"]));
    expect(manifest.diff.siteWide).toEqual([{ file: "package.json", reason: "package.json" }]);
  });

  it("caps the site-wide sample at --max-pages and lists the rest as capped", async () => {
    await writeFile(join(repo, "changed.txt"), "package.json\n");
    const out = await checkCommand(
      ["--urls-from", "sitemap.xml", "--changed-files", "changed.txt", "--max-pages", "2", "--base-url", "https://staging.example", "--out", join(repo, "out-5")],
      repo,
      () => {},
    );
    expect(scanned()[0]).toHaveLength(2);
    expect(out.output).toContain("Over --max-pages (not scanned): 2");
    const manifest = JSON.parse(await readFile(join(repo, "out-5", "run.json"), "utf8"));
    expect(manifest.diff.pages).toHaveLength(2);
    expect(manifest.diff.capped).toHaveLength(2);
  });

  it("writes the diff's Markdown to --markdown, with the headline first", async () => {
    await writeFile(join(repo, "changed.txt"), "components/card.tsx\n");
    await checkCommand(["--urls-from", "sitemap.xml", "--changed-files", "changed.txt", "--out", join(repo, "out-md"), "--markdown", join(repo, "md", "comment.md")], repo, () => {});
    const md = await readFile(join(repo, "md", "comment.md"), "utf8");
    expect(md.startsWith("## This change: +0.0 KB per view on 3 pages")).toBe(true);
    expect(md).toContain("base: none");
  });

  it("writes the diff's hint lines into the run folder, for hints --diff", async () => {
    const { hintsDiffCommand } = await import("../../src/diff/pages-command.js");
    const out = await hintsDiffCommand(["--diff", join(repo, "out-1")], repo);
    expect(out.exitCode).toBe(0);
    expect(await readFile(join(repo, "out-1", "diff-hints.txt"), "utf8")).toBe(out.output);
    await expect(hintsDiffCommand(["--diff", join(repo, "no-such-run")], repo)).rejects.toThrow("has no diff");
  });

  it("refuses --since with --changed-files before any scan", async () => {
    await expect(checkCommand(["--urls-from", "sitemap.xml", "--since", "main", "--changed-files", "changed.txt"], repo, () => {})).rejects.toThrow(
      "--since and --changed-files cannot be used together",
    );
    expect(scanned()).toEqual([]);
  });
});
