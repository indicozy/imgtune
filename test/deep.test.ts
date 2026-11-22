// Deep-page selection (deep.ts): one page per route type, the heaviest types first, the cap, and what was left out.
import { describe, expect, it } from "vitest";
import { groupRoutes } from "../src/routes.js";
import { deepRetries, selectDeepPages } from "../src/deep.js";
import { deepSelectionNote } from "../src/run.js";
import { okPage, otherPage } from "./page-fixtures.js";

const SHOP = "https://shop.example";

/** A measured page with no images (0 KB per view). */
function noImagePage(url: string) {
  return okPage(url, 0, 0, { counts: { images: 0, qualityNA: 0, skipped: 0, blockedRequests: 0, byLoader: {} } });
}

describe("selectDeepPages", () => {
  it("takes the heaviest page of each route type, by image KB per view, with exact KB only as the tie-break", () => {
    const results = [
      okPage(`${SHOP}/ae-en/cart`, 40, 5),
      okPage(`${SHOP}/sa-ar/cart`, 90, 2),
      okPage(`${SHOP}/ae-en/faqs`, 30, 10),
      okPage(`${SHOP}/sa-ar/faqs`, 30, 60),
    ];
    const routes = groupRoutes(results.map((r) => r.url));
    const { picks } = selectDeepPages(results, routes, 10);
    expect(picks.map((p) => [p.type, p.url])).toEqual([
      ["/cart", `${SHOP}/sa-ar/cart`],
      ["/faqs", `${SHOP}/sa-ar/faqs`],
    ]);
    expect(picks[0].typePages).toBe(2);
    expect(picks[0].typeKbPerView).toBeCloseTo(130, 5);
  });

  it("orders the types by their total KB per view (pages times mean), not by the mean", () => {
    const results = [
      okPage(`${SHOP}/a/x-1`, 300, 1),
      okPage(`${SHOP}/b/y-1`, 50, 1),
      okPage(`${SHOP}/b/y-2`, 50, 1),
      okPage(`${SHOP}/b/y-3`, 50, 1),
      okPage(`${SHOP}/b/y-4`, 50, 1),
      okPage(`${SHOP}/b/y-5`, 50, 1),
      okPage(`${SHOP}/b/y-6`, 50, 1),
      okPage(`${SHOP}/b/y-7`, 50, 1),
    ];
    const routes = groupRoutes(results.map((r) => r.url));
    const { picks } = selectDeepPages(results, routes, 10);
    expect(picks.map((p) => p.type)).toEqual(["/b/*", "/a/*"]);
  });

  it("caps the picks and lists every type after the cap as left out", () => {
    const results = [okPage(`${SHOP}/cart`, 90, 1), okPage(`${SHOP}/faqs`, 60, 1), okPage(`${SHOP}/about`, 30, 1)];
    const routes = groupRoutes(results.map((r) => r.url));
    const selection = selectDeepPages(results, routes, 2);
    expect(selection.picks.map((p) => p.type)).toEqual(["/cart", "/faqs"]);
    expect(selection.leftOut).toEqual([{ type: "/about", pages: 1, typeKbPerView: 30, reason: "cap" }]);
  });

  it("leaves a type with no images out as no-images, and never picks a page that was not measured", () => {
    const results = [
      noImagePage(`${SHOP}/cart`),
      okPage(`${SHOP}/faqs`, 20, 5),
      otherPage(`${SHOP}/about`, "blocked"),
    ];
    const routes = groupRoutes(results.map((r) => r.url));
    const selection = selectDeepPages(results, routes, 5);
    expect(selection.picks.map((p) => [p.type, p.reason])).toEqual([
      ["/faqs", undefined],
      ["/cart", "js"],
    ]);
    expect(selection.leftOut).toEqual([]);
  });

  it("with one image type and two no-image types, picks the no-image type with more pages for the JS check", () => {
    const results = [
      okPage(`${SHOP}/faqs`, 20, 5),
      noImagePage(`${SHOP}/cart`),
      noImagePage(`${SHOP}/b/y-1`),
      noImagePage(`${SHOP}/b/y-7`),
    ];
    const selection = selectDeepPages(results, groupRoutes(results.map((r) => r.url)), 10);
    expect(selection.picks.map((p) => [p.type, p.url, p.kbPerView, p.typePages, p.reason])).toEqual([
      ["/faqs", `${SHOP}/faqs`, 20, 1, undefined],
      ["/b/*", `${SHOP}/b/y-1`, 0, 2, "js"],
    ]);
    expect(selection.leftOut).toEqual([{ type: "/cart", pages: 1, typeKbPerView: 0, reason: "no-images" }]);
  });

  it("with no image type, picks the two no-image types with the most pages for the JS check", () => {
    const results = [noImagePage(`${SHOP}/cart`), noImagePage(`${SHOP}/b/y-1`), noImagePage(`${SHOP}/b/y-7`)];
    const selection = selectDeepPages(results, groupRoutes(results.map((r) => r.url)), 10);
    expect(selection.picks.map((p) => [p.type, p.reason])).toEqual([
      ["/b/*", "js"],
      ["/cart", "js"],
    ]);
    expect(selection.leftOut).toEqual([]);
  });

  it("with no route type having images, picks the two types with the most pages, both for the JS check, and leaves the third out", () => {
    const results = [
      noImagePage(`${SHOP}/cart`),
      noImagePage(`${SHOP}/x/a-1`),
      noImagePage(`${SHOP}/x/a-2`),
      noImagePage(`${SHOP}/x/a-3`),
      noImagePage(`${SHOP}/y/b-1`),
      noImagePage(`${SHOP}/y/b-2`),
    ];
    const selection = selectDeepPages(results, groupRoutes(results.map((r) => r.url)), 10);
    expect(selection.picks.map((p) => [p.type, p.typePages, p.reason])).toEqual([
      ["/x/*", 3, "js"],
      ["/y/*", 2, "js"],
    ]);
    expect(selection.picks.every((p) => p.kbPerView === 0)).toBe(true);
    expect(selection.leftOut).toEqual([{ type: "/cart", pages: 1, typeKbPerView: 0, reason: "no-images" }]);
  });

  it("with two image types, adds no JS pick", () => {
    const results = [okPage(`${SHOP}/cart`, 40, 5), okPage(`${SHOP}/faqs`, 30, 5), noImagePage(`${SHOP}/about`)];
    const selection = selectDeepPages(results, groupRoutes(results.map((r) => r.url)), 10);
    expect(selection.picks.map((p) => p.reason)).toEqual([undefined, undefined]);
    expect(selection.leftOut).toEqual([{ type: "/about", pages: 1, typeKbPerView: 0, reason: "no-images" }]);
  });

  it("with a count of one, adds no JS pick", () => {
    const results = [okPage(`${SHOP}/faqs`, 20, 5), noImagePage(`${SHOP}/cart`)];
    const selection = selectDeepPages(results, groupRoutes(results.map((r) => r.url)), 1);
    expect(selection.picks.map((p) => p.type)).toEqual(["/faqs"]);
    expect(selection.leftOut).toEqual([{ type: "/cart", pages: 1, typeKbPerView: 0, reason: "no-images" }]);
  });

  it("with one route type in total, adds no JS pick", () => {
    const results = [noImagePage(`${SHOP}/cart`)];
    const selection = selectDeepPages(results, groupRoutes(results.map((r) => r.url)), 10);
    expect(selection).toEqual({ picks: [], leftOut: [{ type: "/cart", pages: 1, typeKbPerView: 0, reason: "no-images" }] });
  });

  it("uses the route map's types when a grouping is given one", () => {
    const results = [okPage(`${SHOP}/cart`, 40, 5), okPage(`${SHOP}/faqs`, 30, 5)];
    const routes = groupRoutes(results.map((r) => r.url), { routeMap: [{ pattern: "/cart", segments: ["cart"], params: [], type: "checkout flow" }] });
    expect(selectDeepPages(results, routes, 5).picks.map((p) => p.type)).toEqual(["checkout flow", "/faqs"]);
  });

  it("returns nothing for a count of zero, and for no measured pages", () => {
    expect(selectDeepPages([okPage(`${SHOP}/cart`, 1, 1)], groupRoutes([`${SHOP}/cart`]), 0).picks).toEqual([]);
    expect(selectDeepPages([], groupRoutes([]), 20)).toEqual({ picks: [], leftOut: [] });
  });
});

describe("deepSelectionNote", () => {
  it("says which pick was made for the JS check, because its route type has no images", () => {
    const results = [okPage(`${SHOP}/faqs`, 20, 5), noImagePage(`${SHOP}/cart`)];
    const { picks, leftOut } = selectDeepPages(results, groupRoutes(results.map((r) => r.url)), 10);
    expect(deepSelectionNote(picks, leftOut)).toBe(
      "deep: 2 route type(s), one page each (heaviest first); 1 picked for the JS check (no images): /cart",
    );
  });
});

describe("deepRetries", () => {
  const showcase = ["site-a", "site-b", "site-c", "site-d"].map((name) => `${SHOP}/showcase/${name}`);

  it("retries a failed deep page with the next-heaviest measured page of its route type", () => {
    const survey = [okPage(showcase[0], 300, 1), okPage(showcase[1], 200, 1), okPage(showcase[2], 100, 1), okPage(showcase[3], 50, 1)];
    const routes = groupRoutes(survey.map((r) => r.url));
    const picks = selectDeepPages(survey, routes, 10).picks.map((p) => p.url);
    expect(picks).toEqual([showcase[0]]);
    expect(deepRetries([showcase[0]], survey, routes, picks)).toEqual([{ type: "/showcase/*", failed: showcase[0], replacement: showcase[1] }]);
  });

  it("skips a candidate already picked and one with no images, and takes the next", () => {
    const survey = [okPage(showcase[0], 300, 1), okPage(showcase[1], 200, 1), okPage(showcase[2], 0, 0), okPage(showcase[3], 50, 1)];
    const routes = groupRoutes(survey.map((r) => r.url));
    expect(deepRetries([showcase[0]], survey, routes, [showcase[0], showcase[1]])).toEqual([
      { type: "/showcase/*", failed: showcase[0], replacement: showcase[3] },
    ]);
  });

  it("gives no retry when the route type has no other measured page with images", () => {
    const survey = [okPage(`${SHOP}/team`, 90, 5), okPage(`${SHOP}/faqs`, 60, 5), otherPage(`${SHOP}/faqs-2`, "failed")];
    const routes = groupRoutes(survey.map((r) => r.url));
    expect(deepRetries([`${SHOP}/team`], survey, routes, [`${SHOP}/team`])).toEqual([]);
  });

  it("never retries a page that is not measured in the survey, and retries each failed page once", () => {
    const survey = [okPage(showcase[0], 300, 1), otherPage(showcase[1], "failed"), okPage(showcase[2], 100, 1), okPage(showcase[3], 50, 1)];
    const routes = groupRoutes(survey.map((r) => r.url));
    const retries = deepRetries([showcase[0]], survey, routes, [showcase[0]]);
    expect(retries.map((r) => r.replacement)).toEqual([showcase[2]]);
  });

  it("does not pick a page that varies between loads while another page of its type is stable", () => {
    const varying = { ...okPage(`${SHOP}/sa-ar/cart`, 90, 2), variesBetweenLoads: { loads: [3 * 1024 * 1024, 0], images: [] } } as never;
    const results = [varying, okPage(`${SHOP}/ae-en/cart`, 40, 5)];
    expect(selectDeepPages(results, groupRoutes(results.map((r) => r.url)), 10).picks.map((p) => p.url)).toEqual([`${SHOP}/ae-en/cart`]);
  });

  it("picks the varying page when it is the only one of its type", () => {
    const varying = { ...okPage(`${SHOP}/sa-ar/cart`, 90, 2), variesBetweenLoads: { loads: [3 * 1024 * 1024, 0], images: [] } } as never;
    expect(selectDeepPages([varying], groupRoutes([`${SHOP}/sa-ar/cart`]), 10).picks.map((p) => p.url)).toEqual([`${SHOP}/sa-ar/cart`]);
  });
});

