// The one path normalisation of the diff check (paths.ts): the app folder of a run, a name mapped to the repo base, the app's own
// path of a repo file, the folder a set of names fits, and an older index's keys mapped to the repo base.
import { describe, expect, it } from "vitest";
import type { ProjectIndex } from "../../src/diff/index-file.js";
import { appDirOfCwd, appPathOf, inferAppDir, indexInRepoBase, repoPathOf, resolveAppDir } from "../../src/diff/paths.js";

const TRACKED = new Set(["docs/src/lib/a.svelte", "docs/public/hero.jpg", "packages/shared/util.ts", "README.md", "src/top.ts"]);

describe("appPathOf", () => {
  it("is the path itself in the repository, the app's path inside the app folder, and undefined outside it", () => {
    expect(appPathOf("README.md", "")).toBe("README.md");
    expect(appPathOf("docs/src/lib/a.svelte", "docs")).toBe("src/lib/a.svelte");
    expect(appPathOf("docs", "docs")).toBeUndefined();
    expect(appPathOf("packages/shared/util.ts", "docs")).toBeUndefined();
    expect(appPathOf("docsite/x.ts", "docs")).toBeUndefined();
  });
});

describe("repoPathOf", () => {
  it("keeps a tracked name as it is, and joins a project-relative name to the app folder when the joined file is tracked", () => {
    expect(repoPathOf("docs/src/lib/a.svelte", "docs", TRACKED, "keep")).toBe("docs/src/lib/a.svelte");
    expect(repoPathOf("src/lib/a.svelte", "docs", TRACKED, "keep")).toBe("docs/src/lib/a.svelte");
    expect(repoPathOf("src/top.ts", "docs", TRACKED, "keep")).toBe("src/top.ts");
  });

  it("keeps an untracked name in keep mode (a deleted file) and joins it in app mode (an index key or a source name)", () => {
    expect(repoPathOf("docs/src/gone.svelte", "docs", TRACKED, "keep")).toBe("docs/src/gone.svelte");
    expect(repoPathOf("src/gone.svelte", "docs", TRACKED, "keep")).toBe("src/gone.svelte");
    expect(repoPathOf("src/gone.svelte", "docs", TRACKED, "app")).toBe("docs/src/gone.svelte");
  });

  it("maps a name that climbs out of the app to the sibling package in app mode, and never above the repository", () => {
    expect(repoPathOf("../packages/shared/util.ts", "docs", TRACKED, "app")).toBe("packages/shared/util.ts");
    expect(repoPathOf("../../../x.ts", "docs", TRACKED, "app")).toBeUndefined();
  });

  it("returns the name unchanged when the app is the repository", () => {
    expect(repoPathOf("./src/a.ts", "", TRACKED, "keep")).toBe("./src/a.ts");
  });
});

describe("appDirOfCwd", () => {
  it("is the cwd below the repository top, and empty at the top or outside it", () => {
    expect(appDirOfCwd("/repo", "/repo/docs")).toBe("docs");
    expect(appDirOfCwd("/repo", "/repo/apps/web/x")).toBe("apps/web/x");
    expect(appDirOfCwd("/repo", "/repo")).toBe("");
    expect(appDirOfCwd("/repo", "/elsewhere")).toBe("");
  });
});

describe("inferAppDir", () => {
  it("finds the folder under which the names are tracked files", () => {
    expect(inferAppDir(["src/lib/a.svelte", "public/hero.jpg"], TRACKED)).toBe("docs");
  });

  it("gives the folder with the most votes, the shorter one on a tie, and empty when no name is tracked", () => {
    const tracked = new Set(["a/x.ts", "b/c/x.ts", "b/c/y.ts", "x.ts"]);
    expect(inferAppDir(["x.ts"], tracked)).toBe("");
    expect(inferAppDir(["y.ts"], tracked)).toBe("b/c");
    expect(inferAppDir(["nope.ts", "../up.ts"], tracked)).toBe("");
  });
});

describe("resolveAppDir", () => {
  const root = "/repo";
  const legacy: ProjectIndex = {
    version: 1,
    imgtune: "0.3.0",
    commit: "c",
    createdAt: "x",
    pages: { "https://s.test/": { owners: ["src/lib/a.svelte"], chunks: [], assets: [], sources: { owners: true, chunkMaps: false } } },
    files: { "src/lib/a.svelte": ["https://s.test/"] },
  };

  it("takes the cwd below the top first, then the index's recorded root, then the folder the index's keys fit", () => {
    expect(resolveAppDir({ root, cwd: "/repo/docs", index: legacy, tracked: TRACKED })).toBe("docs");
    expect(resolveAppDir({ root, cwd: "/repo", index: { ...legacy, root: "apps/site" }, tracked: TRACKED })).toBe("apps/site");
    expect(resolveAppDir({ root, cwd: "/repo", index: legacy, tracked: TRACKED })).toBe("docs");
    expect(resolveAppDir({ root, cwd: "/repo", tracked: TRACKED })).toBe("");
  });
});

describe("indexInRepoBase", () => {
  const legacy: ProjectIndex = {
    version: 1,
    imgtune: "0.3.0",
    commit: "c",
    createdAt: "x",
    pages: {
      "https://s.test/": { owners: ["src/lib/a.svelte", "../packages/shared/util.ts"], chunks: ["x.js"], assets: [], sources: { owners: true, chunkMaps: false } },
    },
    files: { "src/lib/a.svelte": ["https://s.test/"], "../packages/shared/util.ts": ["https://s.test/"] },
  };

  it("maps a legacy index's keys to the repo base and records its root", () => {
    const mapped = indexInRepoBase(legacy, "docs", TRACKED);
    expect(mapped.root).toBe("docs");
    expect(mapped.files).toEqual({ "docs/src/lib/a.svelte": ["https://s.test/"], "packages/shared/util.ts": ["https://s.test/"] });
    expect(mapped.pages["https://s.test/"]?.owners).toEqual(["docs/src/lib/a.svelte", "packages/shared/util.ts"]);
  });

  it("leaves an index that records its root as it is", () => {
    const current = { ...legacy, root: "docs", files: { "docs/src/lib/a.svelte": ["https://s.test/"] } };
    expect(indexInRepoBase(current, "docs", TRACKED)).toBe(current);
  });
});
