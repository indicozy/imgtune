// Third-party compression (compression.ts + phase.ts labelFinding): the uncompressed files of other sites are one finding
// per vendor on the page, out of the first-party totals. First-party files keep their per-host findings.
import { describe, expect, it } from "vitest";
import type { Fetcher } from "../src/fetch.js";
import { analyzer } from "../src/resources/compression.js";
import { runPhaseWith } from "../src/resources/phase.js";
import type { ResourceRecord } from "../src/resources/types.js";

const PAGE = "https://www.site.test/";
const VIEW = { name: "desktop", width: 1440, height: 900, dpr: 1, mobile: false };
const fetcher = { get: async () => undefined } as unknown as Fetcher;

/** A text body of `kb` KB: repetitive, so brotli shrinks it a lot. */
function body(kb: number): Buffer {
  const line = "function a(){return document.querySelector('.x').textContent}\n";
  return Buffer.from(line.repeat(Math.ceil((kb * 1024) / line.length)).slice(0, kb * 1024));
}

function text(url: string, contentType: string, kb: number): ResourceRecord {
  const buffer = body(kb);
  return { url, pageUrl: PAGE, viewport: "desktop", resourceType: "script", contentType, bytes: buffer.length, status: 200, thirdParty: false, body: buffer };
}

const phase = (resources: ResourceRecord[]) => runPhaseWith([analyzer], [{ viewport: VIEW, resources }], PAGE, { fetcher, allowPrivate: true });

describe("third-party compression findings", () => {
  it("merges the uncompressed files of one vendor (all its subdomains, all types) into one finding", async () => {
    const findings = await phase([
      text("https://cdn.vendor.test/a.js", "application/javascript", 40),
      text("https://static.vendor.test/b.css", "text/css", 40),
    ]);
    const vendor = findings.filter((f) => f.details?.vendor === "vendor.test");
    expect(vendor).toHaveLength(1);
    const [finding] = vendor;
    expect(finding.title).toMatch(
      /^third-party \(ask the vendor\): vendor\.test serves 2 uncompressed file\(s\), 80 KB, brotli would save ~\d+ KB$/,
    );
    expect(finding.details).toMatchObject({ thirdParty: true, vendor: "vendor.test", files: 2 });
    expect(finding.details?.urls).toEqual(["https://cdn.vendor.test/a.js", "https://static.vendor.test/b.css"]);
    expect(finding.savedBytes).toBeGreaterThan(0);
    expect(finding.fix[0]).toContain("ask vendor.test");
    expect(finding.fix.join(" ")).not.toContain("nginx");
  });

  it("keeps one finding per vendor: a second vendor is a second line", async () => {
    const findings = await phase([
      text("https://cdn.vendor.test/a.js", "application/javascript", 40),
      text("https://fonts.other.test/c.js", "application/javascript", 40),
    ]);
    const vendors = findings.filter((f) => f.details?.vendor !== undefined).map((f) => f.details?.vendor).sort();
    expect(vendors).toEqual(["other.test", "vendor.test"]);
  });

  it("is third-party in the tier, so the first-party headline does not count it", async () => {
    const findings = await phase([text("https://cdn.vendor.test/a.js", "application/javascript", 40)]);
    expect(findings.every((f) => f.details?.thirdParty === true)).toBe(true);
  });

  it("keeps the first-party findings per host and content type, with a count in details.files", async () => {
    const findings = await phase([
      text("https://www.site.test/own.css", "text/css", 40),
      text("https://cdn.vendor.test/a.js", "application/javascript", 40),
    ]);
    const own = findings.find((f) => f.details?.host === "www.site.test");
    expect(own?.title).not.toMatch(/^third-party/);
    expect(own?.title).toContain("1 text/css file(s) from www.site.test sent uncompressed");
    expect(own?.details?.files).toBe(1);
    expect(own?.details?.thirdParty).toBeUndefined();
  });
});

describe("first-party compression of dynamic responses (val4 nuxt-com 3, 4)", () => {
  it("names a response-middleware or host fix for a JSON or HTML response, not a static-file setting", async () => {
    const findings = await phase([
      text("https://www.site.test/_payload.json", "application/json", 60),
      text("https://www.site.test/own.css", "text/css", 40),
    ]);
    const json = findings.find((f) => f.details?.contentType === "application/json");
    expect(json?.fix[0]).toMatch(/probably dynamic/);
    expect(json?.fix[0]).toMatch(/response middleware or the host's setting/);
    expect(json?.fix[0]).not.toMatch(/gzip_types/);
    const css = findings.find((f) => f.details?.contentType === "text/css");
    expect(css?.fix[0]).toMatch(/gzip_types text\/css/);
  });
});
