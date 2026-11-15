import { describe, expect, it } from "vitest";
import { KNOWN_VENDORS, unusedEverywhere, vendorName, vendorOf, vendorTable } from "../../src/js/vendors.js";

const SITE = "https://www.site.test/";

describe("vendorOf", () => {
  it("returns the registrable domain of a third-party URL", () => {
    expect(vendorOf("https://www.googletagmanager.com/gtm.js?id=GTM-1", SITE)).toBe("googletagmanager.com");
    expect(vendorOf("https://cdn.vendor.co.uk/widget.js", SITE)).toBe("vendor.co.uk");
  });

  it("is undefined for a first-party URL, including a subdomain of the page's site", () => {
    expect(vendorOf("https://static.site.test/app.js", SITE)).toBeUndefined();
    expect(vendorOf("https://site.test/app.js", SITE)).toBeUndefined();
  });

  it("treats two sites on one hosting platform as different vendors", () => {
    expect(vendorOf("https://widgets.alice.github.io/x.js", "https://bob.github.io/")).toBe("alice.github.io");
  });

  it("is undefined for a non-network URL and for text that is not a URL", () => {
    expect(vendorOf("data:text/javascript,alert(1)", SITE)).toBeUndefined();
    expect(vendorOf("blob:https://other.test/1234", SITE)).toBeUndefined();
    expect(vendorOf("not a url", SITE)).toBeUndefined();
  });
});

describe("vendorName and KNOWN_VENDORS", () => {
  it("names the vendors the spec lists", () => {
    const names = new Set(Object.values(KNOWN_VENDORS));
    for (const name of [
      "Google Tag Manager",
      "Google Analytics",
      "Meta Pixel",
      "Hotjar",
      "Intercom",
      "HubSpot",
      "Segment",
      "X widgets",
      "YouTube",
      "Vimeo",
      "Google Maps",
      "Stripe",
      "reCAPTCHA",
      "Cloudflare Insights",
      "TikTok",
      "LinkedIn",
    ]) {
      expect(names.has(name), name).toBe(true);
    }
  });

  it("names a URL by its host, subdomains included, and not by a host that only ends the same way", () => {
    expect(vendorName("https://www.googletagmanager.com/gtm.js")).toBe("Google Tag Manager");
    expect(vendorName("https://www.google-analytics.com/analytics.js")).toBe("Google Analytics");
    expect(vendorName("https://connect.facebook.net/en_US/fbevents.js")).toBe("Meta Pixel");
    expect(vendorName("https://static.hotjar.com/c/hotjar.js")).toBe("Hotjar");
    expect(vendorName("https://evilhotjar.com/x.js")).toBeUndefined();
  });

  it("names a path under a shared host by its path prefix", () => {
    expect(vendorName("https://www.google.com/recaptcha/api.js")).toBe("reCAPTCHA");
    expect(vendorName("https://www.google.com/maps/embed?pb=1")).toBe("Google Maps");
    expect(vendorName("https://www.google.com/search?q=x")).toBeUndefined();
  });
});

describe("vendorTable", () => {
  const HOME = "https://www.site.test/";
  const SHOP = "https://www.site.test/shop";

  it("gives each vendor its bytes per view (over every scanned page), its pages and its used share", () => {
    const rows = vendorTable([
      { url: "https://www.googletagmanager.com/gtm.js?id=1", bytes: 100_000, usedBytes: 10_000, pageUrl: HOME },
      { url: "https://www.googletagmanager.com/gtm.js?id=1", bytes: 100_000, usedBytes: 30_000, pageUrl: SHOP },
      { url: "https://static.hotjar.com/c/hotjar.js", bytes: 40_000, usedBytes: 39_000, pageUrl: HOME },
      { url: "https://static.site.test/app.js", bytes: 500_000, usedBytes: 400_000, pageUrl: HOME },
    ]);
    expect(rows).toEqual([
      { vendor: "Google Tag Manager", domain: "googletagmanager.com", pages: 2, bytesPerView: 100_000, usedShare: 0.2 },
      { vendor: "Hotjar", domain: "hotjar.com", pages: 1, bytesPerView: 20_000, usedShare: 39_000 / 40_000 },
    ]);
  });

  it("keeps two products of one domain apart by their names, and labels an unknown vendor by its domain", () => {
    const rows = vendorTable([
      { url: "https://www.google.com/recaptcha/api.js", bytes: 1000, usedBytes: 100, pageUrl: HOME },
      { url: "https://www.google.com/maps/embed", bytes: 2000, usedBytes: 2000, pageUrl: HOME },
      { url: "https://widgets.unknown-vendor.test/w.js", bytes: 3000, usedBytes: 0, pageUrl: HOME },
    ]);
    // Sorted by bytes per view: the 3 KB unknown vendor, then the 2 KB Maps embed, then the 1 KB reCAPTCHA.
    expect(rows.map((r) => [r.vendor, r.domain])).toEqual([
      ["unknown-vendor.test", "unknown-vendor.test"],
      ["Google Maps", "google.com"],
      ["reCAPTCHA", "google.com"],
    ]);
  });

  it("is empty when every script is first-party", () => {
    expect(vendorTable([{ url: "https://www.site.test/a.js", bytes: 10, usedBytes: 1, pageUrl: HOME }])).toEqual([]);
  });
});

describe("unusedEverywhere", () => {
  const pages = (share1: number, share2: number, { missing = false } = {}) => [
    { pageUrl: "https://site.test/", items: [{ key: "https://site.test/app.js", bytes: 1000, usedBytes: share1 * 1000 }, { key: "Hotjar", bytes: 500, usedBytes: 0 }] },
    {
      pageUrl: "https://site.test/shop",
      items: missing ? [{ key: "Hotjar", bytes: 500, usedBytes: 0 }] : [{ key: "https://site.test/app.js", bytes: 1000, usedBytes: share2 * 1000 }, { key: "Hotjar", bytes: 500, usedBytes: 0 }],
    },
  ];

  it("flags a file or vendor that every page loads and under 5% of it is used on each", () => {
    const flagged = unusedEverywhere(pages(0.01, 0.04));
    expect(flagged.map((f) => f.key)).toEqual(["https://site.test/app.js", "Hotjar"]);
    expect(flagged.find((f) => f.key === "Hotjar")).toMatchObject({ pages: 2, bytesPerView: 500 });
  });

  it("does not flag at exactly 5% on one page, and flags just under it", () => {
    expect(unusedEverywhere(pages(0.05, 0.01)).map((f) => f.key)).toEqual(["Hotjar"]);
    expect(unusedEverywhere(pages(0.049, 0.01)).map((f) => f.key)).toEqual(["https://site.test/app.js", "Hotjar"]);
  });

  it("does not flag an item that a page does not load", () => {
    expect(unusedEverywhere(pages(0.0, 0.0, { missing: true })).map((f) => f.key)).toEqual(["Hotjar"]);
  });

  it("is empty for no pages", () => {
    expect(unusedEverywhere([])).toEqual([]);
  });
});
