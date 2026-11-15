import { describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ACTION = resolve(import.meta.dirname, "../action.yml");

/** The body of the `run: |` block of the step named `name`, dedented. GitHub runs it as `bash --noprofile --norc -eo pipefail`. */
function stepRun(name: string): string {
  const lines = readFileSync(ACTION, "utf8").split("\n");
  const start = lines.findIndex((line) => line === `    - name: ${name}`);
  if (start === -1) throw new Error(`no step ${name}`);
  const run = lines.findIndex((line, i) => i > start && line === "      run: |");
  const body: string[] = [];
  for (let i = run + 1; i < lines.length && (lines[i] === "" || lines[i].startsWith("        ")); i++) {
    body.push(lines[i].slice(8));
  }
  return body.join("\n");
}

/** Runs the scan step's body with a fake `node` that exits `code`, and returns the step's exit status and GITHUB_OUTPUT. */
function runScanStep(code: number) {
  const dir = mkdtempSync(join(tmpdir(), "imgtune-action-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "node"), `#!/bin/sh\nexit ${code}\n`);
  chmodSync(join(bin, "node"), 0o755);
  const output = join(dir, "github-output");
  writeFileSync(output, "");
  const script = join(dir, "step.sh");
  writeFileSync(script, stepRun("Scan"));
  const result = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", script], {
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      GITHUB_OUTPUT: output,
      IMGTUNE_URLS: "http://localhost:3000",
      IMGTUNE_FAIL_OVER: "",
      IMGTUNE_VIEWPORTS: "",
      IMGTUNE_ACTION_PATH: dir,
      IMGTUNE_RESULTS: join(dir, "results"),
    },
    encoding: "utf8",
  });
  return { status: result.status, output: readFileSync(output, "utf8") };
}

describe("action.yml scan step", () => {
  it("parses as bash", () => {
    execFileSync("bash", ["-n", "-c", stepRun("Scan")]);
  });

  it("writes the scan's exit code to the step output and exits 0, so the last step decides", () => {
    const { status, output } = runScanStep(3);
    expect(status).toBe(0);
    expect(output).toBe("exit-code=3\n");
  });

  it("writes exit-code=0 when the scan passes", () => {
    const { status, output } = runScanStep(0);
    expect(status).toBe(0);
    expect(output).toBe("exit-code=0\n");
  });
});

describe("scripts/base-artifact.sh: the walk for a base artifact", () => {
  const SCRIPT = resolve(import.meta.dirname, "../scripts/base-artifact.sh");
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.test", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.test" };

  /**
   * A repo of four commits (shas[0] oldest, shas[3] the start), a fake gh whose artifact table names an artifact for each commit
   * index in `withArtifact`, and a zip for the download. The artifact is named imgtune-base-<sha> with the commit's real sha.
   */
  function fixture(withArtifact: number[]) {
    const dir = mkdtempSync(join(tmpdir(), "imgtune-walk-"));
    const repo = join(dir, "repo");
    mkdirSync(repo);
    const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, env, encoding: "utf8" }).trim();
    git("init", "-q", "-b", "main");
    const shas: string[] = [];
    for (let i = 1; i <= 4; i++) {
      writeFileSync(join(repo, "f.txt"), String(i));
      git("add", "f.txt");
      git("commit", "-q", "-m", `c${i}`);
      shas.push(git("rev-parse", "HEAD"));
    }
    const bin = join(dir, "bin");
    mkdirSync(bin);
    const table = join(dir, "artifacts.txt");
    writeFileSync(table, withArtifact.map((index) => `imgtune-base-${shas[index]} ${100 + index}\n`).join(""));
    const zip = join(dir, "base.zip");
    execFileSync("python3", ["-c", "import zipfile,sys; z=zipfile.ZipFile(sys.argv[1],'w'); z.writestr('check/run.json','{}'); z.close()", zip]);
    writeFileSync(
      join(bin, "gh"),
      `#!/bin/sh
case "$*" in
  *"/zip"*) cat "${zip}" ;;
  *"artifacts?name="*)
    name=$(printf '%s' "$2" | sed 's/.*name=\\([^&]*\\).*/\\1/')
    id=$(awk -v n="$name" '$1 == n { print $2 }' "${table}")
    if [ -n "$id" ]; then echo "$id"; fi ;;
  *) echo "unexpected gh call: $*" >&2; exit 9 ;;
esac
`,
    );
    chmodSync(join(bin, "gh"), 0o755);
    return { dir, repo, shas, bin };
  }

  function walk(f: ReturnType<typeof fixture>, extra: Record<string, string> = {}) {
    const dest = join(f.dir, "base");
    const result = spawnSync("bash", [SCRIPT, f.repo, "imgtune-base", f.shas[3], dest], {
      env: { ...env, PATH: `${f.bin}:${process.env.PATH}`, GITHUB_REPOSITORY: "owner/repo", GH_TOKEN: "x", ...extra },
      encoding: "utf8",
    });
    return { status: result.status, stdout: result.stdout, dest };
  }

  it("unpacks the artifact of the nearest ancestor that has one", () => {
    const f = fixture([1]);
    const result = walk(f);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(`base-sha=${f.shas[1]}\n`);
    expect(readFileSync(join(result.dest, "check", "run.json"), "utf8")).toBe("{}");
  });

  it("prefers the start commit's own artifact", () => {
    const f = fixture([2, 3]);
    expect(walk(f).stdout).toBe(`base-sha=${f.shas[3]}\n`);
  });

  it("exits 1 when no commit in the walk has an artifact, which is not an error", () => {
    const result = walk(fixture([]));
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("no imgtune-base-<sha> artifact");
  });

  it("stops at the walk limit, so an artifact older than it is not reached", () => {
    const f = fixture([0]);
    expect(walk(f, { IMGTUNE_WALK_MAX: "2" }).status).toBe(1);
    expect(walk(f, { IMGTUNE_WALK_MAX: "4" }).status).toBe(0);
  });
});
