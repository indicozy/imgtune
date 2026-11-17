import { describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ImageRecord } from "../src/images.js";
import { applyTextFinds, expandBraces, locateByText, projectRelative, textKeysOf, textSourcePath, TEXT_LIMITS } from "../src/locate-text.js";
import { cleanRecord } from "../src/locate-join.js";

const PAGE = "http://127.0.0.1:4400/";

function record(id: string, src: string, alt = ""): ImageRecord {
  return {
    id,
    page: PAGE,
    locator: { component: [], selector: "img", classes: "", loader: "plain-img", alt, urlPattern: src },
    tunable: { width: true, quality: true },
    current: { src, srcsetCandidates: [], format: "jpeg" },
    perViewport: [{ viewport: "iphone-15", dpr: 3, renderedCssPx: 200, neededPx: 600, servedBytes: 200_000, undersized: false, loaded: true }],
    fix: { sizes: { value: "200px", basis: "layout-formula", rung: "measured-page", branches: [] }, bytes: { saved: 40_000, addedForSharpness: 0 } },
    evidence: { rung: "measured-page", notes: ["sizes: layout-formula"] },
  } as unknown as ImageRecord;
}

/** A throwaway project folder with the given files (relative path to text). */
async function project(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "imgtune-text-"));
  for (const [file, text] of Object.entries(files)) {
    const path = join(root, file);
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, text);
  }
  return root;
}

describe("textKeysOf", () => {
  it("keys an absolute CDN URL by its path, without the query (the source writes its own query)", () => {
    expect(textKeysOf("https://images.unsplash.com/photo-1519389950473-47ba0277781c?w=640&q=80", PAGE)).toEqual([
      { kind: "url", needle: "https://images.unsplash.com/photo-1519389950473-47ba0277781c" },
    ]);
  });

  it("keys a same-origin file by its path", () => {
    expect(textKeysOf("/images/team/john.png?v=2", PAGE)).toEqual([{ kind: "url", needle: "/images/team/john.png" }]);
  });

  it("reads the file a next/image URL resizes", () => {
    expect(textKeysOf("/_next/image?url=%2Fimages%2Fa.png&w=64&q=75", PAGE)).toEqual([{ kind: "url", needle: "/images/a.png" }]);
  });

  it("a plain static name under /assets/ is a URL, not an asset: logo-inverted.png is not logo with hash inverted", () => {
    expect(textKeysOf("/assets/logo-inverted.png", PAGE)).toEqual([{ kind: "url", needle: "/assets/logo-inverted.png" }]);
    expect(textKeysOf("/assets/logo.png", PAGE)).toEqual([{ kind: "url", needle: "/assets/logo.png" }]);
    expect(textKeysOf("/assets/tldraw_sdk_logo_light-ZH3sFs1a.png", PAGE)).toEqual([
      { kind: "url", needle: "/assets/tldraw_sdk_logo_light-ZH3sFs1a.png" },
      { kind: "asset", base: "tldraw_sdk_logo_light" },
    ]);
  });

  it("a static logo.png and logo-inverted.png are told apart: the header logo is not the inverted one", async () => {
    const root = await project({
      "src/Header.astro": "<img src=\"/assets/logo.png\" alt=\"Site\" />\n",
      "src/Footer.astro": "<img src=\"/assets/logo-inverted.png\" alt=\"Site\" />\n",
    });
    const out = await locateByText([record("inv", "/assets/logo-inverted.png")], { root, owners: () => undefined });
    expect(out.finds.get("inv")).toMatchObject({ file: "src/Footer.astro", line: 1, via: "url" });
    const header = await locateByText([record("hdr", "/assets/logo.png")], { root, owners: () => undefined });
    expect(header.finds.get("hdr")).toMatchObject({ file: "src/Header.astro", line: 1 });
    await rm(root, { recursive: true, force: true });
  });

  it("uses the sizes attribute only when the URL ties or finds nothing (review 2): a unique URL line wins", async () => {
    const sizes = "(max-width: 640px) calc(100vw - 32px), 576px";
    const root = await project({
      "src/pages/index.astro": '<Hero image="/hero.jpg" />\n',
      "src/components/Hero.astro": `<img src={image} sizes="${sizes}" alt="" />\n`,
    });
    const withSizes = { ...record("hero", "/hero.jpg"), current: { src: "/hero.jpg", sizes, srcsetCandidates: [], format: "jpeg" } } as unknown as ImageRecord;
    const out = await locateByText([withSizes], { root, owners: () => undefined });
    expect(out.finds.get("hero")).toMatchObject({ file: "src/pages/index.astro", line: 1, via: "url" });
    await rm(root, { recursive: true, force: true });
  });

  it("breaks a URL tie with the sizes attribute, and finds the line by sizes when the URL finds nothing", async () => {
    const sizes = "(max-width: 640px) calc(100vw - 32px), 576px";
    const root = await project({
      "src/a/Card.astro": `<img src="/shot.jpg" sizes="${sizes}" alt="" />\n`,
      "src/b/Tile.astro": '<img src="/shot.jpg" sizes="100vw" alt="" />\n',
      "src/c/Panel.astro": `<img src={other} sizes="${sizes}" alt="" />\n`,
    });
    const tied = { ...record("tied", "/shot.jpg"), current: { src: "/shot.jpg", sizes, srcsetCandidates: [], format: "jpeg" } } as unknown as ImageRecord;
    const out = await locateByText([tied], { root, owners: () => undefined });
    expect(out.finds.get("tied")).toMatchObject({ file: "src/a/Card.astro", line: 1, via: "sizes" });
    const unseen = { ...record("unseen", "/not-in-project.jpg"), current: { src: "/not-in-project.jpg", sizes, srcsetCandidates: [], format: "jpeg" } } as unknown as ImageRecord;
    const byNothing = await locateByText([unseen], { root, owners: () => undefined });
    // The sizes value is on two lines (Card and Panel): not one, so nothing is located.
    expect(byNothing.finds.get("unseen")).toBeUndefined();
    await rm(root, { recursive: true, force: true });
  });

  it("narrows the sizes candidates to the element's owner files, and a sizes line in a data file locates nothing", async () => {
    const sizes = "(max-width: 640px) calc(100vw - 32px), 576px";
    const root = await project({
      "src/a/Card.astro": `<img src="/pic.jpg" sizes="${sizes}" alt="" />\n`,
      "src/b/Tile.astro": `<img src="/pic.jpg" sizes="${sizes}" alt="" />\n`,
      "src/content/data.json": `{ "sizes": "${sizes}" }\n`,
    });
    const rec = { ...record("owned", "/pic.jpg"), current: { src: "/pic.jpg", sizes, srcsetCandidates: [], format: "jpeg" } } as unknown as ImageRecord;
    const owned = await locateByText([rec], { root, owners: () => ["src/b/Tile.astro"] });
    expect(owned.finds.get("owned")).toMatchObject({ file: "src/b/Tile.astro", via: "url" });
    const dataOnly = { ...record("data", "/nothing-here.jpg"), current: { src: "/nothing-here.jpg", sizes: "(max-width: 300px) 90vw, 280px", srcsetCandidates: [], format: "jpeg" } } as unknown as ImageRecord;
    await writeFile(join(root, "src/content/only.json"), '{ "x": "(max-width: 300px) 90vw, 280px" }\n');
    const out = await locateByText([dataOnly], { root, owners: () => undefined });
    expect(out.finds.get("data")).toBeUndefined();
    await rm(root, { recursive: true, force: true });
  });

  it("does not use a sizes value written on more than one line (the URL names the file then)", async () => {
    const root = await project({
      "src/a.astro": '<img sizes="100vw, 50vw" src="/x-photo.jpg" />\n',
      "src/b.astro": '<img sizes="100vw, 50vw" src="/y-photo.jpg" />\n',
      "src/c.astro": '<img sizes="100vw" src="/zebra-photo.jpg" />\n',
    });
    const two = { ...record("two", "/zebra-photo.jpg"), current: { src: "/zebra-photo.jpg", sizes: "100vw, 50vw", srcsetCandidates: [], format: "jpeg" } } as unknown as ImageRecord;
    const out = await locateByText([two], { root, owners: () => undefined });
    expect(out.finds.get("two")).toMatchObject({ file: "src/c.astro", via: "url" });
    await rm(root, { recursive: true, force: true });
  });

  it("keys an Astro and Next built name by its source base name", () => {
    expect(textKeysOf("/_astro/hero-image.DomMquzz_ZCSEAq.webp", PAGE)).toEqual([{ kind: "asset", base: "hero-image" }]);
    expect(textKeysOf("/_next/static/media/hero.0a1b2c3d4e.png", PAGE)).toEqual([{ kind: "asset", base: "hero" }]);
  });

  it("adds the Wagtail rendition of a /media/images file after its URL", () => {
    const keys = textKeysOf("/media/images/breads1.2e16d0ba.format-avif.fill-800x650.avif", PAGE);
    expect(keys).toEqual([
      { kind: "url", needle: "/media/images/breads1.2e16d0ba.format-avif.fill-800x650.avif" },
      { kind: "rendition", token: "fill-800x650" },
    ]);
  });

  it("gives no key for a data or blob URL", () => {
    expect(textKeysOf("data:image/png;base64,AAAA", PAGE)).toEqual([]);
    expect(textKeysOf("blob:http://127.0.0.1:4400/1234", PAGE)).toEqual([]);
  });
});

describe("expandBraces and the result paths", () => {
  it("expands a brace group of renditions", () => {
    expect(expandBraces("fill-{250x320-c100,433x487-c100} sizes")).toEqual(["fill-250x320-c100 sizes", "fill-433x487-c100 sizes"]);
  });

  it("accepts a project source path and refuses a parent, an absolute or a non-source one", () => {
    expect(textSourcePath("components/Card.vue")).toBe("components/Card.vue");
    expect(textSourcePath("templates/includes/card/picture-card.html")).toBe("templates/includes/card/picture-card.html");
    expect(textSourcePath("../x.vue")).toBeUndefined();
    expect(textSourcePath("/etc/x.vue")).toBeUndefined();
    expect(textSourcePath("assets/logo.png")).toBeUndefined();
  });

  it("keeps a path with $ or non-ASCII characters (a SvelteKit $lib folder, an accented name)", () => {
    expect(textSourcePath("src/$lib/Hero.astro")).toBe("src/$lib/Hero.astro");
    expect(textSourcePath("src/näv/Ärtikel Karte.vue")).toBe("src/näv/Ärtikel Karte.vue");
    expect(textSourcePath("src/(group)/[slug]/page.tsx")).toBe("src/(group)/[slug]/page.tsx");
    expect(textSourcePath("src/a\\b.vue")).toBeUndefined();
    expect(textSourcePath("src/\u0007bell.vue")).toBeUndefined();
    expect(textSourcePath("src/../x.vue")).toBeUndefined();
  });

  it("makes a project-relative path of a file under the root", () => {
    expect(projectRelative("/w/app", "/w/app/src/A.vue")).toBe("src/A.vue");
    expect(projectRelative("/w/app", "/w/other/A.vue")).toBeUndefined();
  });
});

describe("locateByText", () => {
  it("locates a unique URL literal, skipping node_modules, dist and build output", async () => {
    const root = await project({
      "src/Gallery.vue": "<template>\n  <img :src=\"avatar\" />\n</template>\n<script>\nconst avatar = 'https://cdn.example.com/docs/images/mice/10.png'\n</script>\n",
      "node_modules/pkg/index.js": "const a = 'https://cdn.example.com/docs/images/mice/10.png'\n",
      "dist/assets/app.js": "const b = 'https://cdn.example.com/docs/images/mice/10.png'\n",
    });
    const r = record("r1", "https://cdn.example.com/docs/images/mice/10.png?w=40");
    const out = await locateByText([r], { root, owners: () => undefined });
    expect(out.complete).toBe(true);
    expect(out.located).toBe(1);
    // The URL is a data entry (no image element on its line): located, but labelled as text, not as an image.
    expect(out.finds.get("r1")).toMatchObject({ file: "src/Gallery.vue", line: 5, via: "url", kind: "text" });
  });

  it("does not guess between two files that both write the URL, and narrows to the owner files when the dev page gives them", async () => {
    const root = await project({
      "src/Dashboard.vue": "<script>\nconst items = [\n  { avatar: 'https://cdn.example.com/mice/10.png' },\n]\n</script>\n",
      "src/examples/slot-loader.vue": "<script>\nconst x = 'https://cdn.example.com/mice/10.png'\n</script>\n",
    });
    const r = record("r2", "https://cdn.example.com/mice/10.png");
    const none = await locateByText([r], { root, owners: () => undefined });
    expect(none.located).toBe(0);
    expect(none.ambiguous).toBe(1);
    const owned = await locateByText([r], { root, owners: () => ["src/Dashboard.vue"] });
    expect(owned.finds.get("r2")).toMatchObject({ file: "src/Dashboard.vue", line: 3 });
  });

  it("uses the alt text to choose between two lines of one owner file", async () => {
    const root = await project({
      "src/Hero.astro": "<Image src='/a/one.png' alt='First' />\n<Image src='/a/one.png' alt='Second' />\n",
    });
    const r = record("r3", "https://cdn.example.com/a/one.png", "Second");
    // The URL is written on two lines of one file: the alt text picks the one with it nearby.
    const out = await locateByText([r], { root, owners: () => undefined });
    expect(out.located).toBe(0);
    const url = await locateByText([record("r4", "/a/one.png", "Second")], { root, owners: () => undefined });
    expect(url.located).toBe(1);
    expect(url.finds.get("r4")).toMatchObject({ file: "src/Hero.astro", line: 2 });
  });

  it("follows an imported asset to the line that uses its import name, not to the import", async () => {
    const root = await project({
      "src/pages/index.tsx": "import tldrawSdkLogoLight from '../../assets/tldraw_sdk_logo_light.png'\n\nexport function Page() {\n  return <img alt=\"tldraw SDK\" src={tldrawSdkLogoLight} />\n}\n",
    });
    const r = record("r5", "https://site.example/assets/tldraw_sdk_logo_light-ZH3sFs1a.png");
    const out = await locateByText([r], { root, owners: () => undefined });
    expect(out.located).toBe(1);
    expect(out.finds.get("r5")).toMatchObject({ file: "src/pages/index.tsx", line: 4, via: "asset", kind: "image" });
  });

  it("locates a Wagtail rendition written once in a template, expanding brace groups", async () => {
    const root = await project({
      "templates/includes/card.html": "{% picture page.image format-{avif,webp,jpeg} fill-{250x320-c100,433x487-c100} %}\n",
      "templates/other.html": "<p>nothing here</p>\n",
    });
    const r = record("r6", "https://site.example/media/images/breads1.2e16d0ba.format-avif.fill-433x487-c100.avif");
    const out = await locateByText([r], { root, owners: () => undefined });
    expect(out.finds.get("r6")).toMatchObject({ file: "templates/includes/card.html", line: 1, via: "rendition" });
  });

  it("a file over the size cap is skipped and named, and the rest is still searched", async () => {
    const big = "x".repeat(TEXT_LIMITS.fileBytes + 10);
    const root = await project({
      "src/Big.tsx": `const u = 'https://cdn.example.com/a/one.png'\n${big}`,
      "src/Small.tsx": "const u = 'https://cdn.example.com/a/one.png'\n",
    });
    const out = await locateByText([record("r7", "https://cdn.example.com/a/one.png")], { root, owners: () => undefined });
    expect(out.complete).toBe(true);
    expect(out.skipped).toEqual(["src/Big.tsx"]);
    expect(out.finds.get("r7")).toMatchObject({ file: "src/Small.tsx", line: 1 });
    await rm(root, { recursive: true, force: true });
  });

  it("the file-count cap stops the search and names the cap", async () => {
    const root = await project({ "src/a.tsx": "const u = 'https://cdn.example.com/a/one.png'\n", "src/b.tsx": "const v = 1\n" });
    const limits = TEXT_LIMITS as { files: number };
    const saved = limits.files;
    limits.files = 1;
    try {
      const out = await locateByText([record("r8", "https://cdn.example.com/a/one.png")], { root, owners: () => undefined });
      expect(out.complete).toBe(false);
      expect(out.stopped).toBe("the file-count cap of 1 files");
      expect(out.located).toBe(0);
    } finally {
      limits.files = saved;
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("which hits count", () => {
  it("a URL also written in a markdown page makes a code hit ambiguous, and a data-only hit is never the locate", async () => {
    const root = await project({
      "src/Card.tsx": "export const a = 'https://cdn.example.com/x/y.png'\n",
      "docs/page.md": "![x](https://cdn.example.com/x/y.png)\n",
    });
    const both = await locateByText([record("d1", "https://cdn.example.com/x/y.png")], { root, owners: () => undefined });
    expect(both.located).toBe(0);
    expect(both.ambiguous).toBe(1);
    const dataOnly = await project({ "docs/page.md": "![x](https://cdn.example.com/only/z.png)\n" });
    const none = await locateByText([record("d2", "https://cdn.example.com/only/z.png")], { root: dataOnly, owners: () => undefined });
    expect(none.located).toBe(0);
    await rm(root, { recursive: true, force: true });
    await rm(dataOnly, { recursive: true, force: true });
  });

  it("a hit in a test, a story or a commented-out line is a text match, not an image", async () => {
    const test = await project({ "src/Card.test.tsx": "const a = 'https://cdn.example.com/t/one.png'\n" });
    expect((await locateByText([record("t1", "https://cdn.example.com/t/one.png")], { root: test, owners: () => undefined })).finds.get("t1")).toMatchObject({ kind: "text" });
    const commented = await project({ "src/Old.tsx": "// <img src='https://cdn.example.com/c/two.png' />\n" });
    expect((await locateByText([record("c1", "https://cdn.example.com/c/two.png")], { root: commented, owners: () => undefined })).finds.get("c1")).toMatchObject({ kind: "text" });
    await rm(test, { recursive: true, force: true });
    await rm(commented, { recursive: true, force: true });
  });

  it("a lone hit outside the known owner files is a text match", async () => {
    const root = await project({ "src/Other.vue": "<template><img src=\"/o/p.png\" /></template>\n" });
    const out = await locateByText([record("o1", "/o/p.png")], { root, owners: () => ["src/Dashboard.vue"] });
    expect(out.finds.get("o1")).toMatchObject({ file: "src/Other.vue", kind: "text" });
    await rm(root, { recursive: true, force: true });
  });

  it("needles match on boundaries: /images/hero.jpg is not the tail of /blog/images/hero.jpg", async () => {
    const root = await project({ "src/Blog.astro": "<img src=\"/blog/images/hero.jpg\" />\n" });
    expect((await locateByText([record("b1", "/images/hero.jpg")], { root, owners: () => undefined })).located).toBe(0);
    await rm(root, { recursive: true, force: true });
  });

  it("skips build and framework output and dot-folders, but keeps a VitePress theme and drops its cache", async () => {
    const root = await project({
      ".docusaurus/gen.tsx": "const a = 'https://cdn.example.com/s/k.png'\n",
      "_site/index.html": "<img src='https://cdn.example.com/s/k.png'>\n",
      "storybook-static/x.js": "const a = 'https://cdn.example.com/s/k.png'\n",
      ".svelte-kit/out.js": "const a = 'https://cdn.example.com/s/k.png'\n",
      ".vitepress/cache/x.js": "const a = 'https://cdn.example.com/s/k.png'\n",
      ".vitepress/theme/Hero.vue": "<img src=\"https://cdn.example.com/s/k.png\" />\n",
    });
    const out = await locateByText([record("s1", "https://cdn.example.com/s/k.png")], { root, owners: () => undefined });
    expect(out.finds.get("s1")).toMatchObject({ file: ".vitepress/theme/Hero.vue", line: 1 });
    await rm(root, { recursive: true, force: true });
  });
});

describe("the time bound", () => {
  it("a large tree is searched within the bound, and a run out of time says so and locates nothing more", async () => {
    const files: Record<string, string> = {};
    for (let f = 0; f < 400; f++) {
      let body = "";
      for (let l = 0; l < 300; l++) body += `const v${l} = 'token${f}_${l} fill-{250x320-c100,433x487-c100} /images/x${l}.png'\n`;
      files[`src/gen/f${f}.tsx`] = body;
    }
    const root = await project(files);
    const targets = Array.from({ length: 150 }, (_, i) => record(`t${i}`, `https://cdn.example.com/none/${i}/pic${i}.jpg`));
    const started = Date.now();
    const full = await locateByText(targets, { root, owners: () => undefined });
    expect(full.complete).toBe(true);
    expect(Date.now() - started).toBeLessThan(TEXT_LIMITS.ms);
    const cut = await locateByText(targets, { root, owners: () => undefined, ms: 1 });
    expect(cut.complete).toBe(false);
    expect(cut.stopped).toBe("the time limit");
    expect(cut.located).toBe(0);
    expect(cut.none).toBe(targets.length);
    await rm(root, { recursive: true, force: true });
  }, 120_000);
});

describe("applyTextFinds and the round trip", () => {
  it("writes the find on the record, and a text-search result survives the saved-scan check", async () => {
    const root = await project({ "src/Gallery.vue": "<script>\nconst a = 'https://cdn.example.com/x/y.png'\n</script>\n" });
    const r = record("r8", "https://cdn.example.com/x/y.png");
    const out = await locateByText([r], { root, owners: () => undefined });
    const [located] = applyTextFinds([r], out.finds);
    expect(located.locator).toMatchObject({ file: "src/Gallery.vue", line: 2, via: "text-search", kind: "text", verified: false });
    expect(located.evidence.notes.some((n) => /found by text search/.test(n))).toBe(true);
    const kept = cleanRecord(located);
    expect(kept?.locator.file).toBe("src/Gallery.vue");
    expect(kept?.locator.via).toBe("text-search");
    expect(kept?.locator.kind).toBe("text");
    await rm(root, { recursive: true, force: true });
  });

  it("does not change a record that already has a file from the dev build", () => {
    const r = { ...record("r9", "https://cdn.example.com/x.png"), locator: { ...record("r9", "https://cdn.example.com/x.png").locator, file: "src/Dev.tsx", line: 7 } } as ImageRecord;
    expect(applyTextFinds([r], new Map([["r9", { file: "src/Other.tsx", line: 1, kind: "text", basis: "x", via: "url" }]]))[0]).toBe(r);
  });
});
