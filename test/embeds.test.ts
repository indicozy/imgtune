// The known embed loaders (src/embeds.ts): which script URL is which vendor's loader, and which host is which vendor's iframe.
import { describe, expect, it } from "vitest";
import { EMBED_VENDORS, embedVendorOf, hostOfVendor } from "../src/embeds.js";

describe("embedVendorOf", () => {
  it("names the four known loaders by host and path", () => {
    expect(embedVendorOf("https://platform.twitter.com/widgets.js")?.vendor).toBe("x");
    expect(embedVendorOf("https://www.instagram.com/embed.js")?.vendor).toBe("instagram");
    expect(embedVendorOf("https://www.tiktok.com/embed.js")?.vendor).toBe("tiktok");
    expect(embedVendorOf("https://connect.facebook.net/en_US/sdk.js")?.vendor).toBe("facebook");
  });

  it("does not name another script on the same host, or the same path on another host", () => {
    expect(embedVendorOf("https://platform.twitter.com/widgets/tweet-button.js")).toBeUndefined();
    expect(embedVendorOf("https://cdn.example.com/widgets.js")).toBeUndefined();
    expect(embedVendorOf("https://connect.facebook.net/en_US/fbevents.js")).toBeUndefined();
    expect(embedVendorOf("not a url")).toBeUndefined();
  });

  it("takes the vendor list as an argument, so a test can inject its own loader", () => {
    const local = [{ ...EMBED_VENDORS[0], loaderHost: "127.0.0.1" }];
    expect(embedVendorOf("http://127.0.0.1:9000/widgets.js", local)?.vendor).toBe("x");
    expect(embedVendorOf("https://platform.twitter.com/widgets.js", local)).toBeUndefined();
  });
});

describe("hostOfVendor", () => {
  it("matches a frame host and its subdomains, not a host that only ends with the same letters", () => {
    const x = EMBED_VENDORS.find((v) => v.vendor === "x");
    expect(x && hostOfVendor("https://platform.twitter.com/embed/Tweet.html", x)).toBe(true);
    expect(x && hostOfVendor("https://x.com/i/embed", x)).toBe(true);
    expect(x && hostOfVendor("https://evilx.com/embed", x)).toBe(false);
    expect(x && hostOfVendor("", x)).toBe(false);
  });
});
