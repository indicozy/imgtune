// `imgtune pages` (pages-command.ts): the pick printed in text or JSON, with no scan, on a small git repo with a local sitemap.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { pagesCommand, splitFormat, textOf } from "../../src/diff/pages-command.js";
import { UsageError } from "../../src/usage-error.js";

const run = promisify(execFile);
const ORIGIN = "https://shop.example";

describe("imgtune pages", () => {
  const root = join(new URL("../..", import.meta.url).pathname, ".imgtune", "test-repos");
  let repo: string;

  beforeAll(async () => {
    await mkdir(root, { recursive: true });
    repo = await mkdtemp(join(root, "pages-"));
    const files: Record<string, string> = {
      "app/page.tsx": "export default () => null;",
      "app/about/page.tsx": 'import Card from "../../components/card";\nexport default () => Card;',
      "components/card.tsx": "export default () => null;",
      "lib/orphan.ts": "export const x = 1;",
    };
    for (const [path, text] of Object.entries(files)) {
      await mkdir(join(repo, path, ".."), { recursive: true });
      await writeFile(join(repo, path), text);
    }
    await writeFile(join(repo, "sitemap.xml"), `<urlset><url><loc>${ORIGIN}/</loc></url><url><loc>${ORIGIN}/about</loc></url></urlset>`);
    await writeFile(join(repo, "changed.txt"), "components/card.tsx\nlib/orphan.ts\n");
    const git = (...args: string[]) => run("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", ...args], { cwd: repo });
    await git("init", "-q", "-b", "main");
    await git("add", "-A");
    await git("commit", "-q", "-m", "base");
  });

  afterAll(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  it("prints the pick as JSON, with the pages, unmapped files and capped pages, and exits 0", async () => {
    const out = await pagesCommand(["--urls-from", "sitemap.xml", "--changed-files", "changed.txt", "--format", "json"], repo);
    expect(out.exitCode).toBe(0);
    expect(JSON.parse(out.output)).toEqual({
      pages: [{ url: `${ORIGIN}/about`, reasons: ["imports components/card.tsx via app/about/page.tsx"] }],
      siteWide: [],
      unmapped: [{ file: "lib/orphan.ts", why: "not a page file" }],
      capped: [],
    });
  });

  it("prints the text form by default", async () => {
    const out = await pagesCommand(["--urls-from", "sitemap.xml", "--changed-files", "changed.txt"], repo);
    expect(out.output.split("\n")[0]).toBe("pages: 1 picked from 2 changed file(s)");
    expect(out.output).toContain(`  ${ORIGIN}/about  imports components/card.tsx via app/about/page.tsx`);
    expect(out.output).toContain("unmapped: lib/orphan.ts (not a page file)");
  });

  it("refuses a run without a change source, and a bad --format value", async () => {
    await expect(pagesCommand(["--urls-from", "sitemap.xml"], repo)).rejects.toThrow("pages needs --since");
    expect(() => splitFormat(["--format", "xml"])).toThrow("--format needs text or json");
  });

  it("names the URL sources pages accepts when no URL is given, as a usage error (not check's usage line)", async () => {
    const err = await pagesCommand(["--since", "HEAD~1"], repo).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UsageError);
    expect((err as Error).message).toContain("pages needs a URL source");
    expect((err as Error).message).toContain("<origin | sitemap-url | page-url> or --urls-from <file|sitemap-url>");
    expect((err as Error).message).not.toContain("usage: imgtune check");
  });

  it("names a capped page and a site-wide file in the text", () => {
    const text = textOf(
      {
        pages: [],
        siteWide: [{ file: "package.json", reason: "package.json" }],
        unmapped: [],
        capped: [{ url: `${ORIGIN}/x`, reasons: ["route file app/x/page.tsx"] }],
      },
      1,
    );
    expect(text).toContain("site-wide: package.json (package.json)");
    expect(text).toContain(`capped (over --max-pages): ${ORIGIN}/x`);
  });
});
