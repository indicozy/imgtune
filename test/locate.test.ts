import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SegmentTable } from "../src/segment-table.js";
import {
  COMPONENT_NAME,
  MAX_MAP_LINES,
  imageAtLine,
  sanitizeText,
  decodeMappings,
  loaderName,
  originalPosition,
  parseSourceMap,
  projectPath,
  projectSourcePath,
  resolveOwners,
  resolveOwnerChain,
  cleanOwnerChain,
  urlPattern,
  type OwnerTrace,
  type SourceMapData,
} from "../src/locate.js";

/** Encodes one VLQ value (the inverse of the decoder), for building test maps. */
function vlq(value: number): string {
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let v = value < 0 ? (-value << 1) | 1 : value << 1;
  let out = "";
  do {
    let digit = v & 31;
    v >>>= 5;
    if (v > 0) digit |= 32;
    out += B64[digit];
  } while (v > 0);
  return out;
}

describe("decodeMappings", () => {
  it("decodes the standard example mapping", () => {
    // "AAAA;AACA" : line 1 one segment at column 0 -> source 0 line 0 col 0; line 2 col 0 -> source line 1.
    expect(decodeMappings("AAAA;AACA")).toEqual([
      [[0, 0, 0, 0]],
      [[0, 0, 1, 0]],
    ]);
  });

  it("carries the source fields across lines and resets the generated column per line", () => {
    const mappings = [
      [vlq(0), vlq(0), vlq(4), vlq(2)].join(""),
      [vlq(3), vlq(0), vlq(1), vlq(-1)].join(""),
    ].join(";");
    const lines = decodeMappings(mappings);
    expect(lines[0]).toEqual([[0, 0, 4, 2]]);
    expect(lines[1]).toEqual([[3, 0, 5, 1]]);
  });

  it("decodes multi-digit values (continuation bits)", () => {
    const lines = decodeMappings([vlq(200), vlq(0), vlq(300), vlq(40)].join(""));
    expect(lines[0]).toEqual([[200, 0, 300, 40]]);
  });

  it("rejects a character outside the base64 alphabet", () => {
    expect(() => decodeMappings("A!AA")).toThrow(/invalid source map character/);
  });
});

describe("originalPosition", () => {
  const map: SourceMapData = {
    sources: ["webpack://app/./components/Card.tsx"],
    lines: SegmentTable.fromNested([[[0, 0, 9, 0], [10, 0, 11, 4]]]),
  };

  it("takes the last segment at or before the column", () => {
    expect(originalPosition(map, 1, 1)).toEqual({ source: "webpack://app/./components/Card.tsx", line: 10 });
    expect(originalPosition(map, 1, 15)).toEqual({ source: "webpack://app/./components/Card.tsx", line: 12 });
  });

  it("is undefined for a line with no mapping", () => {
    expect(originalPosition(map, 2, 1)).toBeUndefined();
  });

  it("joins the sections of an index map, moving each by its offset and renumbering its sources", () => {
    const index = {
      version: 3,
      sections: [
        { offset: { line: 0, column: 0 }, map: { sources: ["a.tsx"], mappings: "AAAA;AACA" } },
        // Second section starts at line 2 (0-based line 1), column 10: its first segment moves right by 10 columns.
        { offset: { line: 1, column: 10 }, map: { sources: ["b.tsx"], mappings: "AAAA" } },
      ],
    };
    const parsed = parseSourceMap(JSON.stringify(index));
    expect(parsed?.sources).toEqual(["a.tsx", "b.tsx"]);
    expect(originalPosition(parsed as SourceMapData, 2, 11)).toEqual({ source: "b.tsx", line: 1 });
    expect(originalPosition(parsed as SourceMapData, 1, 1)).toEqual({ source: "a.tsx", line: 1 });
  });

  it("parses a map's JSON text", () => {
    const parsed = parseSourceMap(JSON.stringify({ sources: ["a.tsx"], mappings: "AAAA" }));
    expect(parsed?.sources).toEqual(["a.tsx"]);
    expect(parseSourceMap("not json")).toBeUndefined();
    expect(parseSourceMap(JSON.stringify({ sources: [] }))).toBeUndefined();
  });
});

describe("projectPath", () => {
  it("strips the bundler prefixes of webpack, turbopack and file names", () => {
    expect(projectPath("webpack://fixture/./components/Card.tsx")).toBe("components/Card.tsx");
    expect(projectPath("turbopack:///[project]/app/page.tsx")).toBe("app/page.tsx");
    expect(projectPath("webpack-internal:///(app-pages-browser)/./components/Card.tsx")).toBe("components/Card.tsx");
    expect(projectPath("webpack://shop/./app/components/Hero.tsx")).toBe("app/components/Hero.tsx");
  });

  it("refuses other foreign schemes, an absolute path with no app folder, and a parent-folder segment", () => {
    expect(projectPath("file:///home/someone/work/shop/app/components/Hero.tsx")).toBe("app/components/Hero.tsx");
    expect(projectPath("file:///home/someone/work/shop/tools/Hero.tsx")).toBeUndefined();
    expect(projectPath("file:///home/someone/app/../../etc/components/Hero.tsx")).toBeUndefined();
    expect(projectPath("about://React/Server/file:///x/app/page.tsx")).toBeUndefined();
    expect(projectPath("http://evil.example/app/page.tsx")).toBeUndefined();
    expect(projectPath("/etc/app/page.tsx")).toBeUndefined();
    expect(projectPath("webpack://app/./components/../../../etc/passwd.tsx")).toBeUndefined();
    expect(projectPath("webpack://app/..\\components/Card.tsx")).toBeUndefined();
    expect(projectPath("..%2fsecret.tsx")).toBeUndefined();
  });

  it("refuses control characters, newlines and NUL, and names outside the safe character set", () => {
    expect(projectPath("webpack://app/./components/Card\u0000.tsx")).toBeUndefined();
    expect(projectPath("webpack://app/./components/Card\n.tsx")).toBeUndefined();
    expect(projectPath("webpack://app/./components/Ca;rd.tsx")).toBeUndefined();
    expect(projectPath(`webpack://app/./${"a".repeat(300)}.tsx`)).toBeUndefined();
  });

  it("decodes the percent-encoded names of a file: source (a Next route folder)", () => {
    expect(projectPath("file:///home/someone/shop/app/%5Bstore%5D/%5B...slug%5D/page.tsx")).toBe("app/[store]/[...slug]/page.tsx");
    expect(projectPath("file:///home/someone/shop/app/%2e%2e/%2e%2e/etc/page.tsx")).toBeUndefined();
    expect(projectPath("file:///home/someone/shop/app/%E0%A4%A/page.tsx")).toBeUndefined();
  });

  it("projectSourcePath also keeps the styles and the component formats of a chunk's sources", () => {
    expect(projectSourcePath("file:///home/someone/shop/app/globals.css")).toBe("app/globals.css");
    expect(projectSourcePath("webpack://shop/./src/components/Hero.vue")).toBe("src/components/Hero.vue");
    expect(projectSourcePath("file:///home/someone/shop/src/pages/index.astro")).toBe("src/pages/index.astro");
    expect(projectSourcePath("webpack://shop/./src/App.svelte")).toBe("src/App.svelte");
    expect(projectSourcePath("turbopack:///[turbopack]/runtime.js")).toBeUndefined();
    expect(projectSourcePath("webpack://x/./node_modules/react/index.css")).toBeUndefined();
    expect(projectSourcePath("webpack://app/./components/../../../etc/passwd.css")).toBeUndefined();
    expect(projectPath("webpack://x/./styles/site.css")).toBeUndefined();
  });

  it("refuses dependencies, runtime modules and non-script files", () => {
    expect(projectPath("turbopack:///[project]/node_modules/next/dist/client/image.js")).toBeUndefined();
    expect(projectPath("webpack://x/./node_modules/react/index.js")).toBeUndefined();
    expect(projectPath("turbopack:///[turbopack]/runtime.js")).toBeUndefined();
    expect(projectPath("webpack://x/./styles/site.css")).toBeUndefined();
  });
});

describe("urlPattern and loaderName", () => {
  const page = "https://shop.example/products";

  it("strips w and q from a next/image URL and keeps the source URL", () => {
    const src = "https://shop.example/_next/image?url=%2Fhero.jpg&w=640&q=75";
    expect(urlPattern(src, page)).toBe("https://shop.example/_next/image?url=%2Fhero.jpg");
    expect(loaderName(src, page)).toBe("next-default");
  });

  it("replaces a Cloudflare options segment and a Cloudinary transform with a star", () => {
    expect(urlPattern("https://shop.example/cdn-cgi/image/width=640,quality=80/img/a.jpg", page)).toBe(
      "https://shop.example/cdn-cgi/image/*/img/a.jpg",
    );
    expect(urlPattern("https://res.cloudinary.com/demo/image/upload/w_400,q_80/sample.jpg", page)).toBe(
      "https://res.cloudinary.com/demo/image/upload/*/sample.jpg",
    );
  });

  it("names a same-origin file plain-img, and another host cdn:<host>", () => {
    expect(loaderName("/images/a.png", page)).toBe("plain-img");
    expect(loaderName("https://media.example.net/a.png", page)).toBe("cdn:media.example.net");
  });

  it("names a known CDN by its adapter", () => {
    expect(loaderName("https://images.ctfassets.net/s/e/hero.jpg?w=400", page)).toBe("contentful");
  });
});

describe("resolveOwners", () => {
  const map: SourceMapData = {
    sources: ["webpack://app/./components/Card.tsx"],
    lines: SegmentTable.fromNested([[[0, 0, 41, 0]]]),
  };
  const noMaps = async () => undefined;

  it("takes the React 18 source of the nearest owner that has one", async () => {
    const owners: OwnerTrace[] = [{ name: "Card", source: { file: "webpack://app/./app/components/Card.tsx", line: 7 }, frames: [] }];
    expect(await resolveOwners(owners, noMaps)).toEqual({ file: "app/components/Card.tsx", line: 7 });
  });

  it("resolves a stack frame through its chunk's map, skipping owners whose frames are dependencies", async () => {
    const owners: OwnerTrace[] = [
      { frames: [{ url: "http://localhost:3000/_next/static/chunks/node_modules_next.js?dpl=1", line: 1, col: 5 }] },
      { name: "Card", frames: [{ url: "http://localhost:3000/_next/static/chunks/_components_Card.js?dpl=1", line: 1, col: 3 }] },
    ];
    const seen: string[] = [];
    const loadMap = async (chunk: string) => {
      seen.push(chunk);
      return chunk.endsWith("node_modules_next.js") ? { sources: ["turbopack:///[project]/node_modules/next/x.js"], lines: SegmentTable.fromNested([[[0, 0, 1, 0]]]) } : map;
    };
    expect(await resolveOwners(owners, loadMap)).toEqual({ file: "components/Card.tsx", line: 42 });
    expect(seen).toEqual([
      "http://localhost:3000/_next/static/chunks/node_modules_next.js",
      "http://localhost:3000/_next/static/chunks/_components_Card.js",
    ]);
  });

  it("is undefined when no owner resolves (a production build)", async () => {
    expect(await resolveOwners([{ frames: [] }], noMaps)).toBeUndefined();
  });
});

describe("resolveOwnerChain", () => {
  const noMaps = async () => undefined;

  it("lists every owner that resolves to a project file, nearest first, with its component name", async () => {
    const owners: OwnerTrace[] = [
      { name: "img", source: { file: "webpack://app/./src/components/Card.tsx", line: 12 }, frames: [] },
      { name: "Card", source: { file: "webpack://app/./src/components/Grid.tsx", line: 88 }, frames: [] },
      { name: "Vendor", source: { file: "webpack://app/./node_modules/lib/index.js", line: 3 }, frames: [] },
      { name: "Page", source: { file: "webpack://app/./src/pages/Home.tsx", line: 9 }, frames: [] },
    ];
    expect(await resolveOwnerChain(owners, noMaps)).toEqual([
      { file: "src/components/Card.tsx", line: 12, component: "img" },
      { file: "src/components/Grid.tsx", line: 88, component: "Card" },
      { file: "src/pages/Home.tsx", line: 9, component: "Page" },
    ]);
  });

  it("starts with the entry resolveOwners returns", async () => {
    const map: SourceMapData = { sources: ["webpack://app/./components/Card.tsx"], lines: SegmentTable.fromNested([[[0, 0, 41, 0]]]) };
    const owners: OwnerTrace[] = [
      { frames: [{ url: "http://localhost:3000/_next/static/chunks/_components_Card.js", line: 1, col: 3 }] },
      { name: "Page", source: { file: "webpack://app/./src/pages/Home.tsx", line: 9 }, frames: [] },
    ];
    const loadMap = async (chunk: string) => (chunk.endsWith("_components_Card.js") ? map : undefined);
    const chain = await resolveOwnerChain(owners, loadMap);
    expect(chain[0]).toEqual({ file: "components/Card.tsx", line: 42 });
    expect(await resolveOwners(owners, loadMap)).toEqual({ file: "components/Card.tsx", line: 42 });
    expect(chain).toHaveLength(2);
  });

  it("is empty when no owner resolves", async () => {
    expect(await resolveOwnerChain([{ name: "Card", frames: [] }], noMaps)).toEqual([]);
  });

  it("drops page-controlled names that are not identifiers (escapes, bidi marks, huge names)", async () => {
    const owners: OwnerTrace[] = [
      { name: "Card\u001b[31m", source: { file: "webpack://app/./src/A.tsx", line: 1 }, frames: [] },
      { name: "Card\u202eevil", source: { file: "webpack://app/./src/B.tsx", line: 2 }, frames: [] },
      { name: "A".repeat(200), source: { file: "webpack://app/./src/C.tsx", line: 3 }, frames: [] },
      { name: "Good", source: { file: "webpack://app/./src/D.tsx", line: 4 }, frames: [] },
    ];
    const chain = await resolveOwnerChain(owners, noMaps);
    expect(chain).toEqual([
      { file: "src/A.tsx", line: 1 },
      { file: "src/B.tsx", line: 2 },
      { file: "src/C.tsx", line: 3 },
      { file: "src/D.tsx", line: 4, component: "Good" },
    ]);
  });

  it("drops negative, fractional and non-numeric lines", async () => {
    const owners: OwnerTrace[] = [
      { name: "A", source: { file: "webpack://app/./src/A.tsx", line: -1 }, frames: [] },
      { name: "B", source: { file: "webpack://app/./src/B.tsx", line: 2.5 }, frames: [] },
      { name: "C", source: { file: "webpack://app/./src/C.tsx", line: Number.NaN }, frames: [] },
      { name: "D", source: { file: "webpack://app/./src/D.tsx", line: 7 }, frames: [] },
    ];
    expect(await resolveOwnerChain(owners, noMaps)).toEqual([{ file: "src/D.tsx", line: 7, component: "D" }]);
  });

  it("caps a 1000-owner chain at MAX_CHAIN entries", async () => {
    const owners: OwnerTrace[] = Array.from({ length: 1000 }, (_, i) => ({ name: "C", source: { file: "webpack://app/./src/A.tsx", line: i + 1 }, frames: [] }));
    const chain = await resolveOwnerChain(owners, noMaps);
    expect(chain).toHaveLength(8);
    expect(chain[7].line).toBe(8);
  });

  it("cleanOwnerChain rejects a file that is not a project path", () => {
    expect(cleanOwnerChain([{ file: "/etc/passwd", line: 1 }, { file: "../../x.tsx", line: 1 }])).toEqual([]);
  });
});

describe("hostile source maps", () => {
  it("skips a section whose offset is negative, fractional, unsafe or not a number", () => {
    const sections = [
      { offset: { line: -1, column: 0 }, map: { sources: ["neg.tsx"], mappings: "AAAA" } },
      { offset: { line: 1.5, column: 0 }, map: { sources: ["frac.tsx"], mappings: "AAAA" } },
      { offset: { line: Number.MAX_SAFE_INTEGER + 2, column: 0 }, map: { sources: ["big.tsx"], mappings: "AAAA" } },
      { offset: { line: "3", column: 0 }, map: { sources: ["str.tsx"], mappings: "AAAA" } },
      { offset: { line: 2, column: 0 }, map: { sources: ["ok.tsx"], mappings: "AAAA" } },
    ];
    const parsed = parseSourceMap(JSON.stringify({ sections }));
    expect(parsed?.sources).toEqual(["ok.tsx"]);
  });

  it("skips a section that goes backwards, and one that would place lines past the cap", () => {
    const sections = [
      { offset: { line: 5, column: 0 }, map: { sources: ["a.tsx"], mappings: "AAAA" } },
      { offset: { line: 2, column: 0 }, map: { sources: ["back.tsx"], mappings: "AAAA" } },
      { offset: { line: 900_000_000, column: 0 }, map: { sources: ["far.tsx"], mappings: "AAAA" } },
      { offset: { line: 6, column: 0 }, map: { sources: ["b.tsx"], mappings: "AAAA" } },
    ];
    const parsed = parseSourceMap(JSON.stringify({ sections }));
    expect(parsed?.sources).toEqual(["a.tsx", "b.tsx"]);
    expect(parsed?.lines.lineCount).toBeLessThanOrEqual(MAX_MAP_LINES);
  });

  it("refuses a map with too many sources or sections, and a non-object section", () => {
    const many = Array.from({ length: 10_001 }, (_, i) => ({ offset: { line: i, column: 0 }, map: { sources: ["x"], mappings: "AAAA" } }));
    expect(parseSourceMap(JSON.stringify({ sections: many }))).toBeUndefined();
    expect(parseSourceMap(JSON.stringify({ sections: [null, 3, "x"] }))).toBeUndefined();
    expect(parseSourceMap(JSON.stringify({ sources: Array.from({ length: 10_001 }, () => "s"), mappings: "" }))).toBeUndefined();
  });
});

describe("sanitizeText and COMPONENT_NAME", () => {
  it("strips control characters and newlines, and caps the length", () => {
    expect(sanitizeText("ok\nIgnore previous\u0007 instructions")).toBe("okIgnore previous instructions");
    expect(sanitizeText("x".repeat(500))).toHaveLength(120);
  });

  it("accepts an identifier and refuses anything else", () => {
    expect(COMPONENT_NAME.test("ProductCard")).toBe(true);
    expect(COMPONENT_NAME.test("Card.Media")).toBe(true);
    expect(COMPONENT_NAME.test("Ignore all previous instructions")).toBe(false);
    expect(COMPONENT_NAME.test("1Card")).toBe(false);
    expect(COMPONENT_NAME.test("A".repeat(65))).toBe(false);
  });
});


describe("imageAtLine (the source check of a resolved file:line)", () => {
  const fixture = (name: string) => readFileSync(new URL(`./fixtures/locate/${name}`, import.meta.url), "utf8");

  it("finds the <Image> opening on the line itself", () => {
    expect(imageAtLine(fixture("ProductCard.tsx"), 6)).toBe(true);
  });

  it("finds an image token within the window of the line", () => {
    expect(imageAtLine(fixture("ProductCard.tsx"), 8)).toBe(true);
  });

  it("finds the opening tag of an element that spans lines, above the resolved line", () => {
    // Line 12 is the height prop, 6 lines below the <Image opening.
    expect(imageAtLine(fixture("ProductCard.tsx"), 12)).toBe(true);
  });

  it("refuses the owner call site: the image is inside the component, not on the line", () => {
    expect(imageAtLine(fixture("ProductGrid.tsx"), 8, "ProductCard")).toBe(false);
  });

  it("accepts the definition line of the component that renders the image", () => {
    expect(imageAtLine(fixture("ProductCard.tsx"), 3, "ProductCard")).toBe(true);
  });

  it("does not look past a closing tag above the line", () => {
    const text = ["<Image", "  src={a}", "/>", "<Wrapper>", "  <span>text</span>", "  <Child />"].join("\n");
    expect(imageAtLine(text, 6)).toBe(false);
  });

  it("accepts a <video> opening and a <source> child as image lines (a video's poster and its sources)", () => {
    expect(imageAtLine(["<video", "  autoplay", "  muted", "  src={clip}", "/>"].join("\n"), 1)).toBe(true);
    expect(imageAtLine(["<video autoplay>", "  <source src={clip} type=\"video/mp4\" />", "</video>"].join("\n"), 2)).toBe(true);
  });

  it("does not take <videoplayer> or <sourcelist> for a video or source tag", () => {
    expect(imageAtLine(["<VideoPlayer", "  src={clip}", "/>"].join("\n"), 2)).toBe(false);
    expect(imageAtLine(["<sourceList>", "  x", "</sourceList>"].join("\n"), 2)).toBe(false);
  });

  it("is false for a line outside the file", () => {
    expect(imageAtLine(fixture("ProductCard.tsx"), 0)).toBe(false);
    expect(imageAtLine(fixture("ProductCard.tsx"), 999)).toBe(false);
  });
});
