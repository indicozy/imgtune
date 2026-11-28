// The diff flags (flags.ts): the value of each flag, the combination rules, and the agent URL list with its reasons.
import { describe, expect, it } from "vitest";
import { agentReason, checkDiffOptions, hasDiffFlags, kbValue, newDiffOptions, parseAgentUrlList, setDiffFlag } from "../../src/diff/flags.js";

const set = (flag: string, value: string) => {
  const o = newDiffOptions();
  setDiffFlag(o, flag, value);
  return o;
};

describe("diff flag values", () => {
  it("reads --since, --changed-files and --base-scan as text", () => {
    expect(set("--since", "origin/main").since).toBe("origin/main");
    expect(set("--changed-files", "-").changedFiles).toBe("-");
    expect(set("--base-scan", ".imgtune/check/base").baseScan).toBe(".imgtune/check/base");
    expect(() => set("--since", "  ")).toThrow("--since needs a value");
  });

  it("keeps only the origin of --base-url", () => {
    expect(set("--base-url", "https://staging.shop.example/some/path").baseUrl).toBe("https://staging.shop.example");
    expect(() => set("--base-url", "ftp://x.example")).toThrow("http or https");
    expect(() => set("--base-url", "not a url")).toThrow("needs a URL");
  });

  it("takes --max-pages from 1 to 500", () => {
    expect(set("--max-pages", "30").maxPages).toBe(30);
    expect(set("--max-pages", "500").maxPages).toBe(500);
    expect(() => set("--max-pages", "0")).toThrow("from 1 to 500");
    expect(() => set("--max-pages", "501")).toThrow("from 1 to 500");
    expect(() => set("--max-pages", "3.5")).toThrow("from 1 to 500");
  });

  it("reads --fail-on-added as KB, a non-negative number", () => {
    expect(kbValue("--fail-on-added", "0")).toBe(0);
    expect(kbValue("--fail-on-added", "12.5")).toBe(12.5);
    expect(() => kbValue("--fail-on-added", "-1")).toThrow("number of KB");
    expect(() => kbValue("--fail-on-added", "lots")).toThrow("number of KB");
  });

  it("splits --diff-ignore on commas and drops empty items, adding each call", () => {
    const o = newDiffOptions();
    setDiffFlag(o, "--diff-ignore", "scripts/**, tools/*.ts,,");
    setDiffFlag(o, "--diff-ignore", "e2e/**");
    expect(o.diffIgnore).toEqual(["scripts/**", "tools/*.ts", "e2e/**"]);
  });
});

describe("diff flag combinations", () => {
  it("refuses --since with --changed-files, and --base-scan with --base-url", () => {
    const both = newDiffOptions();
    setDiffFlag(both, "--since", "main");
    setDiffFlag(both, "--changed-files", "-");
    expect(() => checkDiffOptions(both)).toThrow("--since and --changed-files cannot be used together");
    const bases = newDiffOptions();
    setDiffFlag(bases, "--since", "main");
    setDiffFlag(bases, "--base-scan", "x");
    setDiffFlag(bases, "--base-url", "https://b.example");
    expect(() => checkDiffOptions(bases)).toThrow("--base-scan and --base-url cannot be used together");
  });

  it("needs a change source for the other diff flags", () => {
    const o = set("--max-pages", "10");
    expect(() => checkDiffOptions(o)).toThrow("need --since or --changed-files");
    setDiffFlag(o, "--changed-files", "-");
    expect(() => checkDiffOptions(o)).not.toThrow();
  });

  it("reports whether any diff flag was given", () => {
    expect(hasDiffFlags(newDiffOptions())).toBe(false);
    expect(hasDiffFlags(set("--fail-on-added", "0"))).toBe(true);
  });
});

describe("agent URL lists", () => {
  it("reads each URL with its reason after #, and none for a bare line", () => {
    const list = parseAgentUrlList(["https://s.example/pricing  # new hero", "", "https://s.example/about", "  https://s.example/x  "].join("\n"));
    expect(list).toEqual([
      { url: "https://s.example/pricing", why: "new hero" },
      { url: "https://s.example/about" },
      { url: "https://s.example/x" },
    ]);
  });

  it("names the reason as agent: <why>, or agent when there is none", () => {
    expect(agentReason({ url: "https://s.example/a", why: "checkout copy" })).toBe("agent: checkout copy");
    expect(agentReason({ url: "https://s.example/a" })).toBe("agent");
  });

  it("refuses a line that is not an http URL, with its line number, and keeps the first of duplicates", () => {
    expect(() => parseAgentUrlList("https://s.example/a\nnot a url")).toThrow("line 2");
    expect(() => parseAgentUrlList("ftp://s.example/a")).toThrow("not http or https");
    expect(parseAgentUrlList("https://s.example/a # first\nhttps://s.example/a # second")).toEqual([{ url: "https://s.example/a", why: "first" }]);
  });
});

describe("check and audit take the diff flags", () => {
  it("parses them into the check's arguments, and refuses a bad combination", async () => {
    const { parseCheckFlags } = await import("../../src/check.js");
    const args = parseCheckFlags(["https://s.example", "--since", "origin/main", "--max-pages", "12", "--fail-on-added", "5", "--diff-ignore", "e2e/**"]);
    expect(args.diff).toEqual({ since: "origin/main", maxPages: 12, failOnAdded: 5, diffIgnore: ["e2e/**"] });
    expect(parseCheckFlags(["https://s.example"]).diff).toBeUndefined();
    expect(() => parseCheckFlags(["https://s.example", "--since", "a", "--changed-files", "-"])).toThrow("cannot be used together");
    expect(() => parseCheckFlags(["https://s.example", "--max-pages", "900"])).toThrow("from 1 to 500");
  });
});
