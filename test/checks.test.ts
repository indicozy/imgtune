// The --checks flag (checks.ts): the names, the errors, the one parser every command uses, and the --svg-budget note.
import { describe, expect, it } from "vitest";
import { OPT_IN_CHECKS, checksValueAt, parseChecks, svgBudgetNoteOf } from "../src/checks.js";
import { parseCheckFlags } from "../src/check.js";
import { parseRunArgs } from "../src/run.js";
import { parseScanArgs } from "../src/remote.js";

const URL_ARG = "https://site.test/";

describe("parseChecks", () => {
  it("names the two opt-in checks, and all is both", () => {
    expect(OPT_IN_CHECKS).toEqual(["audio", "vector"]);
    expect([...parseChecks("audio")]).toEqual(["audio"]);
    expect([...parseChecks("vector")]).toEqual(["vector"]);
    expect(new Set(parseChecks("all"))).toEqual(new Set(["audio", "vector"]));
    expect(new Set(parseChecks("audio,vector"))).toEqual(new Set(["audio", "vector"]));
  });

  it("is case-insensitive and trims the whitespace around each name", () => {
    expect(new Set(parseChecks(" Audio , VECTOR "))).toEqual(new Set(["audio", "vector"]));
    expect(new Set(parseChecks("ALL"))).toEqual(new Set(["audio", "vector"]));
  });

  it("errors on an empty value with the valid names", () => {
    expect(() => parseChecks("")).toThrow("--checks needs a value (valid: audio, vector, all)");
    expect(() => parseChecks("   ")).toThrow("--checks needs a value (valid: audio, vector, all)");
  });

  it("errors on an unknown name, and on an empty name in a list (never a scan with fewer checks)", () => {
    expect(() => parseChecks("video")).toThrow('--checks: unknown check "video" (valid: audio, vector, all)');
    expect(() => parseChecks("audio,")).toThrow('--checks: unknown check "" (valid: audio, vector, all)');
    expect(() => parseChecks("audio,,vector")).toThrow('--checks: unknown check ""');
  });
});

describe("--checks in each command's parser", () => {
  it("scan takes the list, and a missing value is the needs-a-value error", () => {
    expect(parseScanArgs([URL_ARG, "--checks", "audio,vector"]).checks).toEqual(new Set(["audio", "vector"]));
    expect(parseScanArgs([URL_ARG]).checks).toBeUndefined();
    expect(() => parseScanArgs([URL_ARG, "--checks"])).toThrow("--checks needs a value (valid: audio, vector, all)");
    expect(() => parseScanArgs([URL_ARG, "--checks", "--no-cache"])).toThrow("--checks needs a value");
    expect(() => parseScanArgs([URL_ARG, "--checks", "bogus"])).toThrow('--checks: unknown check "bogus"');
  });

  it("check and audio (through parseCheckFlags) take the list", () => {
    expect(parseCheckFlags(["--checks", "vector"]).checks).toEqual(new Set(["vector"]));
    expect(() => parseCheckFlags(["--checks", ""])).toThrow("--checks needs a value");
  });

  it("run takes the list", () => {
    expect(parseRunArgs([URL_ARG, "--checks", "all"]).checks).toEqual(new Set(["audio", "vector"]));
    expect(() => parseRunArgs([URL_ARG, "--checks", "nope"])).toThrow('--checks: unknown check "nope"');
  });

  it("the value reader gives an empty value for a missing or flag-like argument", () => {
    expect(checksValueAt(["--checks"], 0)).toBe("");
    expect(checksValueAt(["--checks", "--ignore-robots"], 0)).toBe("");
    expect(checksValueAt(["--checks", "audio"], 0)).toBe("audio");
  });
});

describe("svgBudgetNoteOf", () => {
  it("notes --svg-budget without the vector check, and nothing with it", () => {
    expect(svgBudgetNoteOf(["scan", URL_ARG, "--svg-budget", "5"])).toBe(
      "--svg-budget has no effect without --checks vector (the vector trace is opt-in)",
    );
    expect(svgBudgetNoteOf(["scan", URL_ARG, "--svg-budget", "5", "--checks", "audio"])).toBeDefined();
    expect(svgBudgetNoteOf(["scan", URL_ARG, "--svg-budget", "5", "--checks", "vector"])).toBeUndefined();
    expect(svgBudgetNoteOf(["scan", URL_ARG, "--svg-budget", "5", "--checks", "all"])).toBeUndefined();
  });

  it("says nothing without --svg-budget", () => {
    expect(svgBudgetNoteOf(["scan", URL_ARG, "--checks", "audio"])).toBeUndefined();
  });
});
