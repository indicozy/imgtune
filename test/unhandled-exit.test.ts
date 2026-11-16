import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const MOD = fileURLToPath(new URL("../dist/unhandled.js", import.meta.url));

function runChild(body: string) {
  const code = `import { installRejectionPolicy } from ${JSON.stringify(MOD)};\ninstallRejectionPolicy();\n${body}`;
  return spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8" });
}

describe("rejection policy exit code", () => {
  it("an internal unhandled rejection keeps running but exits 1, even when the command set 0", () => {
    const r = runChild(`Promise.reject(new Error("boom"));\nsetTimeout(() => { process.exitCode = 0; console.log("finished"); }, 50);`);
    expect(r.stdout).toContain("finished");
    expect(r.stderr).toContain("internal error");
    expect(r.status).toBe(1);
  });

  it("a navigation abort is ignored and the exit code stays 0", () => {
    const r = runChild(`const e = new Error("net::ERR_ABORTED at https://example.test/x"); e.name = "NavigationAbortedError";\nPromise.reject(e);\nsetTimeout(() => { process.exitCode = 0; }, 50);`);
    expect(r.status).toBe(0);
    expect(r.stderr).not.toContain("internal error");
  });
});
