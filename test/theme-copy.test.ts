// Colour-scheme copies (0.4 rc9 regression): a theme copy is loaded and kept as a record, its hint never says "remove", and only a
// system-setting copy counts in the hidden totals. A timing state (shown on a second light read) is not a copy. A srcset candidate that
// cannot be read gets a resize estimate, not a silent zero (unreadable srcset candidate shape).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { attributeHiddenBytes, hiddenFixCore, hiddenTotalsOf, type HiddenEntry, type ImageRecord } from "../src/images.js";
import { THEME_CLASS_COPY_HINT, THEME_COPY_HINT, hiddenLines } from "../src/hints.js";
import { isThemeCopy, runScan } from "../src/remote.js";
import type { Viewport } from "../src/types.js";

const desktop: Viewport = { name: "desktop", width: 1280, height: 800, dpr: 1, mobile: false };

function hiddenEntry(viewport: string, width: number, bytes: number, themeCopy?: "system" | "class"): HiddenEntry {
  return {
    viewport: { name: viewport, width },
    bytes,
    hidden: "display",
    inPanel: false,
    lazy: false,
    ...(themeCopy !== undefined ? { themeCopy } : {}),
  } as HiddenEntry;
}

describe("colour-scheme copy decision", () => {
  it("is a copy only when shown in the dark read and hidden again on the light re-read", () => {
    expect(isThemeCopy(true, false)).toBe(true);
    // Shown on the second light read as well: a crossfade or carousel slide that moved between reads, not a colour-scheme copy.
    expect(isThemeCopy(true, true)).toBe(false);
    expect(isThemeCopy(false, false)).toBe(false);
  });
});

describe("colour-scheme copy hints and totals", () => {
  it("a system copy gets the system-setting hint, never 'remove', and counts in the totals", () => {
    const fix = hiddenFixCore([hiddenEntry("desktop", 1280, 5000, "system"), hiddenEntry("iphone-15", 390, 5000, "system")], 2);
    expect(fix?.themeCopy).toBe("system");
    const lines = hiddenLines(fix!).join("\n");
    expect(lines).toContain(THEME_COPY_HINT);
    expect(lines).toContain('media="(prefers-color-scheme: dark)"');
    expect(lines.toLowerCase()).not.toContain("remove");
    const totals = hiddenTotalsOf([{ hidden: fix } as unknown as ImageRecord], 2);
    expect(totals?.images).toBe(1);
    expect(totals?.bytesPerView).toBe(fix?.perViewBytes);
  });

  it("a class copy never owns a shared file: the system copy of the same file keeps its bytes (Fable review 7)", () => {
    const entry = (id: string, src: string, copy: "system" | "class") =>
      ({
        id,
        current: { src },
        hidden: { reasons: ["display"], perViewBytes: 0, themeCopy: copy, action: "responsive", shownIn: [], viewports: ["desktop"], of: 1 },
        perViewport: [{ viewport: "desktop", servedBytes: 4000, hidden: "display" }],
      }) as unknown as ImageRecord;
    const records = [entry("class", "https://x.test/a.png", "class"), entry("system", "https://x.test/a.png", "system")];
    attributeHiddenBytes(records, 1);
    expect(records[1].hidden?.perViewBytes).toBe(4000);
    expect(records[0].hidden?.perViewBytes).toBe(0);
    expect(records[0].hidden?.sharedWith).toBe("system");
  });

  it("an unverified hidden element (a failed dark read) is never told to remove it (Fable review 9)", () => {
    const fix = hiddenFixCore([{ ...hiddenEntry("desktop", 1280, 6000), unstable: true } as HiddenEntry], 1);
    const text = hiddenLines(fix!).join("\n");
    expect(text).not.toContain("remove");
    expect(text).toContain("check it in a browser");
    // A verified never-shown element keeps its advice.
    const verified = hiddenFixCore([hiddenEntry("desktop", 1280, 6000)], 1);
    expect(hiddenLines(verified!).join("\n")).toContain("remove it");
  });

  it("a theme-copy hint prints its bytes per view, and the unstable line where it applies (Fable review 6)", () => {
    const fix = hiddenFixCore([hiddenEntry("desktop", 1280, 5120, "system")], 1);
    const text = hiddenLines(fix!).join("\n");
    expect(text).toMatch(/: [\d.,]+ KB\/view/);
    expect(text).not.toContain("unstable");
    const unstable = hiddenFixCore([{ ...hiddenEntry("desktop", 1280, 5120, "system"), unstable: true } as HiddenEntry], 1);
    expect(hiddenLines(unstable!).join("\n")).toContain("unstable: unknown");
  });

  it("a class copy is informational: its record stays, the totals leave it out, and it never says 'remove'", () => {
    const fix = hiddenFixCore([hiddenEntry("desktop", 1280, 7000, "class")], 1);
    expect(fix?.themeCopy).toBe("class");
    const lines = hiddenLines(fix!).join("\n");
    expect(lines).toContain(THEME_CLASS_COPY_HINT);
    expect(lines.toLowerCase()).not.toContain("remove");
    expect(hiddenTotalsOf([{ hidden: fix } as unknown as ImageRecord], 1)).toBeUndefined();
  });

  it("a hidden element without a copy mark keeps its ordinary hint", () => {
    const fix = hiddenFixCore([hiddenEntry("desktop", 1280, 3000)], 1);
    expect(fix?.themeCopy).toBeUndefined();
    expect(hiddenLines(fix!).join("\n")).not.toContain(THEME_COPY_HINT);
  });
});

describe("srcset candidate that cannot be read (unreadable srcset candidate shape)", () => {
  let base = "";
  let server: Server | undefined;
  let served: Buffer | undefined;

  beforeAll(async () => {
    served = await sharp({ create: { width: 1320, height: 1000, channels: 3, background: "#4a7", noise: { type: "gaussian", mean: 128, sigma: 60 } } })
      .png()
      .toBuffer();
    // The page's <picture> offers four widths, but the browser fetches only the widest (sizes 1320px). The 330w candidate that the
    // 300px slot needs is never served (404), as a candidate the page advertises but no request reached.
    const page = `<!doctype html><html><head><meta charset="utf-8"><title>picture</title></head><body>
<h1>Picture fixture</h1><p>Visible text for the page context.</p>
<picture><source srcset="/w.png?d=0.25 330w, /w.png?d=0.5 660w, /w.png?d=0.75 990w, /w.png 1320w" sizes="1320px">
<img src="/w.png" alt="" width="1320" height="1000" sizes="1320px" style="width:300px;height:auto"></picture>
</body></html>`;
    server = createServer((req, res) => {
      const url = req.url ?? "";
      if (url === "/" || url === "/page") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(page);
      }
      if (url === "/w.png") {
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(served);
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server?.closeAllConnections();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  });

  it("books a resize estimate (approx, a resize not a quality claim) and says why, instead of a silent zero", async () => {
    const out = await mkdtemp(join(tmpdir(), "imgtune-copy-"));
    try {
      const [result] = await runScan([`${base}/page`], {
        outDir: out,
        cwd: out,
        aggressive: false,
        quality: false,
        viewports: [desktop],
        log: () => undefined,
        resources: false,
      });
      expect(result.status).toBe("ok");
      const rec = (result.images ?? []).find((r) => r.current.src === `${base}/w.png`);
      expect(rec).toBeDefined();
      expect(rec?.fix.bytes.saved ?? 0).toBeGreaterThan(0);
      expect(rec?.fix.bytes.quality ?? 0).toBe(0);
      expect(rec?.fix.bytes.resize ?? 0).toBeGreaterThan(0);
      expect(rec?.fix.resizeEst).toBe(true);
      expect(rec?.fix.quality).toBeUndefined();
      expect(rec?.evidence.notes.join("\n")).toContain("srcset candidate not readable");
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);
});

describe("vector background layers merge per file (Fable review 10b)", () => {
  let base = "";
  let server: Server | undefined;

  beforeAll(async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="11" height="11"><path d="M0 0h11v11H0z" fill="#333"/></svg>';
    const cells = Array.from({ length: 12 }, () => '<div class="chev"></div>').join("");
    const page = `<!doctype html><html><head><meta charset="utf-8"><title>svg merge</title>
<style>.chev{width:24px;height:24px;background:url(/shared.svg) no-repeat center/contain}</style></head>
<body><h1>SVG merge fixture</h1><p>Visible text for the page context.</p>${cells}</body></html>`;
    server = createServer((req, res) => {
      const url = req.url ?? "";
      if (url === "/" || url === "/page") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(page);
      }
      if (url === "/shared.svg") {
        res.writeHead(200, { "content-type": "image/svg+xml" });
        return res.end(svg);
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server?.closeAllConnections();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  });

  it("one SVG on twelve elements is one record", async () => {
    const out = await mkdtemp(join(tmpdir(), "imgtune-svgmerge-"));
    try {
      const [result] = await runScan([`${base}/page`], {
        outDir: out,
        cwd: out,
        aggressive: false,
        quality: false,
        viewports: [desktop],
        log: () => undefined,
        resources: false,
      });
      const records = (result.images ?? []).filter((r) => r.current.src === `${base}/shared.svg`);
      expect(records).toHaveLength(1);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);
});

describe("a vector (SVG) background layer keeps its file", () => {
  let base = "";
  let server: Server | undefined;

  beforeAll(async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="11" height="11"><path d="M0 0h11v11H0z" fill="#333"/></svg>';
    const page = `<!doctype html><html><head><meta charset="utf-8"><title>svg bg</title>
<style>.chev{width:24px;height:24px;background:url(/c.svg) no-repeat center/contain}</style></head>
<body><h1>SVG background fixture</h1><p>Visible text for the page context.</p><div class="chev"></div></body></html>`;
    server = createServer((req, res) => {
      const url = req.url ?? "";
      if (url === "/" || url === "/page") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(page);
      }
      if (url === "/c.svg") {
        res.writeHead(200, { "content-type": "image/svg+xml" });
        return res.end(svg);
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server?.closeAllConnections();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  });

  it("records the file's src and its bytes, skipped as a vector, not an empty src with no bytes", async () => {
    const out = await mkdtemp(join(tmpdir(), "imgtune-svgbg-"));
    try {
      const [result] = await runScan([`${base}/page`], {
        outDir: out,
        cwd: out,
        aggressive: false,
        quality: false,
        viewports: [desktop],
        log: () => undefined,
        resources: false,
      });
      const bg = (result.images ?? []).find((r) => r.kind === "css-background" && r.current.src === `${base}/c.svg`);
      expect(bg).toBeDefined();
      expect(bg?.perViewport[0]?.servedBytes ?? 0).toBeGreaterThan(0);
      expect(bg?.perViewport[0]?.skipped).toBe("vector");
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);
});

import { applyCdnPolicies, type Instance } from "../src/remote.js";

describe("CDN policies leave a resize estimate alone (Fable review 3)", () => {
  const instance = (over: Partial<Instance>): Instance =>
    ({ kind: "srcset", bytes: 100_000, est: 0, estAggressive: 0, exact: 0, format: "jpeg", group: "g", qualityParam: "auto", ...over }) as Instance;

  it("an f_auto jpeg with a resize estimate keeps the resize saving (the format policy only zeroes a quality claim)", () => {
    const inst = instance({ formatAuto: true, resizeEst: true, est: 40_000, estAggressive: 40_000, qualityParam: "yes" });
    applyCdnPolicies([inst], 1);
    expect(inst.est).toBe(40_000);
  });

  it("a resize estimate in a q_auto group is not relabelled as the group's handled quality, and does not count toward it", () => {
    const resized = instance({ resizeEst: true, est: 40_000, estAggressive: 40_000 });
    const plain = instance({ est: 0, estAggressive: 0 });
    applyCdnPolicies([resized, plain], 1);
    expect(resized.est).toBe(40_000);
    expect(resized.cdnQuality).toBeUndefined();
    // The plain member of the group is judged on its own quality estimate (zero, so handled), and the resize is not in its sum.
    expect(plain.cdnQuality?.saved).toBe(0);
  });
});

// The srcset resize fallback's guards (Fable review 1): no survey, no animated file, a known format, and only when the served file is
// wider than the candidate's width by the resize ratio.
describe("srcset resize fallback guards", () => {
  let base = "";
  let server: Server | undefined;
  let still: Buffer | undefined;
  let animated: Buffer | undefined;
  let narrow: Buffer | undefined;

  const picture = (file: string, sizes: string, css: string, srcset: string) =>
    `<!doctype html><html><head><meta charset="utf-8"><title>guard</title></head><body>
<h1>Guard fixture</h1><p>Visible text for the page context.</p>
<picture><source srcset="${srcset}" sizes="${sizes}"><img src="${file}" alt="" width="1320" height="1000" sizes="${sizes}" style="${css}"></picture>
</body></html>`;

  beforeAll(async () => {
    still = await sharp({ create: { width: 1320, height: 1000, channels: 3, background: "#4a7", noise: { type: "gaussian", mean: 128, sigma: 60 } } })
      .png()
      .toBuffer();
    narrow = await sharp({ create: { width: 600, height: 500, channels: 3, background: "#4a7", noise: { type: "gaussian", mean: 128, sigma: 60 } } })
      .png()
      .toBuffer();
    const frame = (color: string) => sharp({ create: { width: 480, height: 360, channels: 3, background: color } }).png().toBuffer();
    animated = await sharp([await frame("#f00"), await frame("#0f0")], { join: { animated: true } }).webp().toBuffer();
    const pages: Record<string, string> = {
      "/survey": picture("/w.png", "1320px", "width:300px;height:auto", "/w.png?d=0.5 660w, /w.png 1320w"),
      "/animated": picture("/anim.webp", "1320px", "width:300px;height:auto", "/anim.webp?d=0.5 660w, /anim.webp 1320w"),
      // The browser picks the 600w file for a 300px slot; the layout needs 900px, so the candidate it would need (990w) is unreadable.
      "/wider": picture("/wide.png", "300px", "width:900px;height:auto", "/wide.png 600w, /wide.png?d=1 990w"),
      "/picture": picture("/w.png", "1320px", "width:300px;height:auto", "/w.png?d=0.5 660w, /w.png 1320w"),
      // The sizes already match the layout (300px): the proposal is no change, so no sizes change is kept and no resize is booked (Fable 4).
      "/matched": picture("/w.png", "300px", "width:300px;height:auto", "/w.png?d=0.5 660w, /w.png 1320w"),
    };
    server = createServer((req, res) => {
      const url = req.url ?? "";
      // Exact URLs only: a variant with a query (the advertised candidate) is not served, so it is unreadable.
      if (pages[url] !== undefined) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(pages[url]);
      }
      if (url === "/w.png") {
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(still);
      }
      if (url === "/wide.png") {
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(narrow);
      }
      if (url === "/anim.webp") {
        res.writeHead(200, { "content-type": "image/webp" });
        return res.end(animated);
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server?.closeAllConnections();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  });

  const scanOne = async (path: string, over: { survey?: boolean } = {}) => {
    const out = await mkdtemp(join(tmpdir(), "imgtune-guard-"));
    try {
      const [result] = await runScan([`${base}${path}`], {
        outDir: out,
        cwd: out,
        aggressive: false,
        quality: false,
        viewports: [desktop],
        log: () => undefined,
        resources: false,
        ...over,
      });
      return result;
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  };

  it("the control page does book the resize estimate (the guards are the only difference)", async () => {
    const result = await scanOne("/picture");
    const rec = (result.images ?? []).find((r) => r.current.src === `${base}/w.png`);
    expect(rec).toBeDefined();
    expect(rec?.fix.bytes.resize ?? 0).toBeGreaterThan(0);
  }, 120_000);

  it("a survey (no estimates) books no resize estimate for an unreadable candidate", async () => {
    const result = await scanOne("/survey", { survey: true });
    const rec = (result.images ?? []).find((r) => r.current.src === `${base}/w.png`);
    expect(rec?.fix.bytes.resize ?? 0).toBe(0);
    expect(rec?.evidence.notes.join("\n") ?? "").not.toContain("srcset candidate not readable");
  }, 120_000);

  it("an animated WebP books no resize estimate (its saving is an encode)", async () => {
    const result = await scanOne("/animated");
    const rec = (result.images ?? []).find((r) => r.current.src === `${base}/anim.webp`);
    expect(rec).toBeDefined();
    expect(rec?.fix.bytes.resize ?? 0).toBe(0);
  }, 120_000);

  it("a resize estimate is booked only with a kept sizes change: a page whose sizes already match books no saving", async () => {
    const result = await scanOne("/matched");
    // No record at all (no fix to name) or a record with no saving: either way no resize is booked.
    const rec = (result.images ?? []).find((r) => r.current.src === `${base}/w.png`);
    expect(rec?.fix.resizeEst).toBeUndefined();
    expect(rec?.fix.bytes.resize ?? 0).toBe(0);
    expect(rec?.fix.bytes.saved ?? 0).toBe(0);
  }, 120_000);

  it("a served file that is not wider than the candidate by the ratio books no resize estimate", async () => {
    const result = await scanOne("/wider");
    const rec = (result.images ?? []).find((r) => r.current.src === `${base}/wide.png`);
    expect(rec).toBeDefined();
    expect(rec?.fix.bytes.resize ?? 0).toBe(0);
  }, 120_000);
});

// markThemeAtStep in a real browser (Fable review 5): a crossfading image (an opacity toggle) is never a theme copy, and a real
// prefers-color-scheme pair (display by the system setting) is one.
describe("markThemeAtStep in a real browser", () => {
  let base = "";
  let server: Server | undefined;

  beforeAll(async () => {
    const png = await sharp({ create: { width: 300, height: 200, channels: 3, background: "#4a7", noise: { type: "gaussian", mean: 128, sigma: 60 } } })
      .png()
      .toBuffer();
    const page = `<!doctype html><html><head><meta charset="utf-8"><title>theme pair</title><style>
.logo-theme{display:none}
@media (prefers-color-scheme: dark){.logo-theme{display:inline}}
.fade{width:300px;height:200px;animation:fade 400ms steps(1) infinite}
@keyframes fade{0%{opacity:0}50%{opacity:1}}
</style></head><body><h1>Theme pair fixture</h1><p>Visible text for the page context.</p>
<img class="logo-theme" src="/logo.png" alt="" width="300" height="200">
<img class="fade" src="/fade.png" alt="" width="300" height="200">
</body></html>`;
    server = createServer((req, res) => {
      const url = req.url ?? "";
      if (url === "/" || url === "/page") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(page);
      }
      if (url === "/logo.png" || url === "/fade.png") {
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(png);
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server?.closeAllConnections();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  });

  it("marks the system-setting pair as a system theme copy and never the crossfade", async () => {
    const out = await mkdtemp(join(tmpdir(), "imgtune-theme-browser-"));
    try {
      const [result] = await runScan([`${base}/page`], {
        outDir: out,
        cwd: out,
        aggressive: false,
        quality: false,
        viewports: [desktop],
        log: () => undefined,
        resources: false,
      });
      expect(result.status).toBe("ok");
      const logo = (result.images ?? []).find((r) => r.current.src === `${base}/logo.png`);
      expect(logo?.hidden?.themeCopy).toBe("system");
      const fade = (result.images ?? []).find((r) => r.current.src === `${base}/fade.png`);
      expect(fade?.hidden?.themeCopy).toBeUndefined();
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);
});
