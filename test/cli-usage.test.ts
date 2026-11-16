// The built CLI (dist/cli.js, so `npm run build` first) for the usage errors that a command prints before any work: the exit
// code is 2 (the usage code), the message goes to stderr, and nothing is written to stdout.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const CLI = resolve(import.meta.dirname, "..", "dist", "cli.js");
const BUILT = existsSync(CLI);

function cli(args: string[]) {
  const out = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
  return { code: out.status, stdout: out.stdout, stderr: out.stderr };
}

describe.skipIf(!BUILT)("imgtune pages, usage errors (built CLI)", () => {
  it("exits 2 with a pages message naming the URL sources when no URL is given", () => {
    const out = cli(["pages", "--since", "HEAD~1"]);
    expect(out.code).toBe(2);
    expect(out.stdout).toBe("");
    expect(out.stderr).toContain("imgtune: pages needs a URL source: <origin | sitemap-url | page-url> or --urls-from <file|sitemap-url>");
    expect(out.stderr).not.toContain("usage: imgtune check");
  });
});
