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

describe.skipIf(!BUILT)("help of the commands (built CLI)", () => {
  it("prints an Options header and the -h row for every command that has options", () => {
    for (const command of ["check", "audit", "pages", "index", "scan", "hints", "image", "compare", "report", "run", "summary"]) {
      const out = cli([command, "--help"]);
      expect(out.code, command).toBe(0);
      expect(out.stdout, command).toContain("\nOptions:\n");
      expect(out.stdout, command).toContain("-h, --help");
    }
  }, 120_000);

  it("lists the opt-in checks and the diff flags in check and audit help", () => {
    for (const command of ["check", "audit"]) {
      const help = cli([command, "--help"]).stdout;
      for (const flag of ["--checks <list>", "--since <ref>", "--changed-files <file|->", "--fail-on-added <KB>", "--diff-ignore <glob,...>"]) {
        expect(help, `${command} ${flag}`).toContain(flag);
      }
    }
  }, 60_000);
});

describe.skipIf(!BUILT)("imgtune pages, usage errors (built CLI)", () => {
  it("exits 2 with a pages message naming the URL sources when no URL is given", () => {
    const out = cli(["pages", "--since", "HEAD~1"]);
    expect(out.code).toBe(2);
    expect(out.stdout).toBe("");
    expect(out.stderr).toContain("imgtune: pages needs a URL source: <origin | sitemap-url | page-url> or --urls-from <file|sitemap-url>");
    expect(out.stderr).not.toContain("usage: imgtune check");
  });
});
