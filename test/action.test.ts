import { describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

/** The `if:` of the step named `name` (the line under its `- name:`), or undefined. */
function stepIf(name: string): string | undefined {
  const lines = readFileSync(ACTION, "utf8").split("\n");
  const start = lines.findIndex((line) => line === `    - name: ${name}`);
  if (start === -1) throw new Error(`no step ${name}`);
  for (let i = start + 1; i < lines.length && !lines[i].startsWith("    - name:"); i++) {
    if (lines[i].startsWith("      if: ")) return lines[i].slice("      if: ".length);
  }
  return undefined;
}

/** The default of the input `name`, read from the inputs block. */
function inputDefault(name: string): string | undefined {
  const lines = readFileSync(ACTION, "utf8").split("\n");
  const start = lines.findIndex((line) => line === `  ${name}:`);
  if (start === -1) throw new Error(`no input ${name}`);
  const line = lines.slice(start + 1, start + 4).find((l) => l.startsWith("    default: "));
  return line?.slice("    default: ".length).replace(/^"|"$/g, "");
}

describe("action.yml diff mode: inputs", () => {
  it("declares the diff inputs with their defaults", () => {
    expect(inputDefault("mode")).toBe("full");
    expect(inputDefault("base")).toBe("");
    expect(inputDefault("base-scan")).toBe("imgtune-base");
    expect(inputDefault("max-pages")).toBe("30");
    expect(inputDefault("fail-on-added")).toBe("");
    expect(inputDefault("pages-file")).toBe("");
    expect(inputDefault("dev-command")).toBe("");
    expect(inputDefault("dev-origin")).toBe("http://localhost:3000");
    expect(inputDefault("checks")).toBe("");
  });

  it("keeps urls optional, since dev-command can be the target", () => {
    expect(readFileSync(ACTION, "utf8")).toContain("  urls:\n    description:");
    const lines = readFileSync(ACTION, "utf8").split("\n");
    const start = lines.findIndex((line) => line === "  urls:");
    expect(lines.slice(start, start + 4)).toContain("    required: false");
  });
});

describe("action.yml diff mode: which steps run in which mode", () => {
  it("runs the full scan only outside diff mode", () => {
    expect(stepIf("Scan")).toBe("inputs.mode != 'diff'");
  });

  it("runs the base walk and the diff scan on a pull request, or a deployment_status (Vercel previews), in diff mode", () => {
    const condition = "inputs.mode == 'diff' && (github.event_name == 'pull_request' || github.event_name == 'deployment_status')";
    expect(stepIf("Find the base scan (pull request)")).toBe(condition);
    expect(stepIf("Diff scan (pull request)")).toBe(condition);
  });

  it("runs the push steps only on a push to the default branch in diff mode", () => {
    const onDefault = "github.ref == format('refs/heads/{0}', github.event.repository.default_branch)";
    for (const name of ["Previous base (push)", "Full check (push)"]) {
      expect(stepIf(name)).toContain("inputs.mode == 'diff' && github.event_name == 'push'");
      expect(stepIf(name)).toContain(onDefault);
    }
    expect(stepIf("Diff since the previous head (push)")).toBe("steps.prev.outputs.found == 'true'");
    expect(stepIf("Upload the base scan (push)")).toBe("steps.push-full.conclusion == 'success'");
  });

  it("never comments on a push, so a push does not post to an open pull request of its commit", () => {
    expect(stepIf("Comment on the pull request")).toContain("github.event_name != 'push'");
  });

  it("starts the dev server only when dev-command is given, and leaves a TODO for the index step", () => {
    expect(stepIf("Start the dev server")).toBe("inputs.dev-command != ''");
    expect(readFileSync(ACTION, "utf8")).toContain("TODO(E1-index)");
  });

  it("gives the upload the artifact name imgtune-base-<sha> from the base-scan input", () => {
    expect(readFileSync(ACTION, "utf8")).toContain("name: ${{ inputs.base-scan }}-${{ github.sha }}");
  });

  it("reads the job's exit code from the step that ran", () => {
    expect(readFileSync(ACTION, "utf8")).toContain(
      "IMGTUNE_EXIT: ${{ steps.scan.outputs.exit-code || steps.diff-scan.outputs.exit-code || steps.push-full.outputs.exit-code }}",
    );
  });

  it("parses every run block as bash", () => {
    for (const name of ["Start the dev server", "Find the base scan (pull request)", "Diff scan (pull request)", "Previous base (push)", "Diff since the previous head (push)", "Full check (push)"]) {
      execFileSync("bash", ["-n", "-c", stepRun(name)]);
    }
  });
});

/** Runs the body of a step with a stub `node` that writes its arguments to a file, and returns the arguments and the exit status. */
function runDiffStep(name: string, env: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "imgtune-diff-step-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const argsFile = join(dir, "args.txt");
  writeFileSync(join(bin, "node"), `#!/bin/sh\nprintf '%s\\n' "$@" > "${argsFile}"\nexit 0\n`);
  chmodSync(join(bin, "node"), 0o755);
  const output = join(dir, "github-output");
  writeFileSync(output, "");
  const script = join(dir, "step.sh");
  writeFileSync(script, stepRun(name));
  const result = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", script], {
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      GITHUB_OUTPUT: output,
      IMGTUNE_ACTION_PATH: dir,
      IMGTUNE_RESULTS: join(dir, "results"),
      IMGTUNE_TARGET: "",
      IMGTUNE_PAGES_FILE: "",
      IMGTUNE_MERGE_BASE: "abc123",
      IMGTUNE_BASE_FOUND: "true",
      IMGTUNE_BASE_DIR: join(dir, "base"),
      IMGTUNE_MAX_PAGES: "30",
      IMGTUNE_FAIL_ON_ADDED: "",
      ...env,
    },
    encoding: "utf8",
  });
  const args = existsSync(argsFile) ? readFileSync(argsFile, "utf8").split("\n").filter((a) => a !== "") : [];
  return { status: result.status, args, stdout: result.stdout, output: readFileSync(output, "utf8") };
}

describe("action.yml diff mode: the diff scan's arguments", () => {
  it("checks the target since the merge base, against the base scan, with the page cap", () => {
    const { status, args, output } = runDiffStep("Diff scan (pull request)", { IMGTUNE_TARGET: "https://shop.example" });
    expect(status).toBe(0);
    expect(args.slice(1, 6)).toEqual(["check", "https://shop.example", "--since", "abc123", "--max-pages"]);
    expect(args[args.indexOf("--base-scan") + 1]).toMatch(/base$/);
    expect(args).toContain("--out");
    expect(output).toBe("exit-code=0\n");
  });

  it("passes the pages file as --urls-from in place of the target", () => {
    const { args } = runDiffStep("Diff scan (pull request)", { IMGTUNE_PAGES_FILE: "pages.txt", IMGTUNE_TARGET: "https://shop.example" });
    expect(args).toEqual(expect.arrayContaining(["--urls-from", "pages.txt"]));
    expect(args).not.toContain("https://shop.example");
  });

  it("runs without --base-scan when no base artifact was found", () => {
    const { args } = runDiffStep("Diff scan (pull request)", { IMGTUNE_TARGET: "https://shop.example", IMGTUNE_BASE_FOUND: "false" });
    expect(args).not.toContain("--base-scan");
    expect(args).toContain("--since");
  });

  it("refuses a target that is not one URL, before any scan", () => {
    const { status, stdout, args } = runDiffStep("Diff scan (pull request)", { IMGTUNE_TARGET: "https://a.example https://b.example" });
    expect(status).toBe(2);
    expect(stdout).toContain("diff mode needs one origin, sitemap or page URL");
    expect(args).toEqual([]);
  });

  it("passes --fail-on-added when it is set", () => {
    const { args } = runDiffStep("Diff scan (pull request)", { IMGTUNE_TARGET: "https://shop.example", IMGTUNE_FAIL_ON_ADDED: "12" });
    expect(args.slice(args.indexOf("--fail-on-added"), args.indexOf("--fail-on-added") + 2)).toEqual(["--fail-on-added", "12"]);
  });
});
