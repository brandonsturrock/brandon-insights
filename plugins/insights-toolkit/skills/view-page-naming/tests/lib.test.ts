// Run with `npm test` (Node's built-in runner; Node 22.18+ strips the TS types).
import test from "node:test";
import assert from "node:assert/strict";
import { actionsQuery, dqlString, lastDaysTimeframe } from "../lib/queries.ts";
import { filterActions, toFragments, toFrontends } from "../lib/records.ts";

test("frontend name with quote and backslash is escaped in the actions query", () => {
  assert.equal(dqlString('a"b\\c'), '"a\\"b\\\\c"');
  assert.match(actionsQuery('My "App" \\ x'), /\| filter frontend\.name == "My \\"App\\" \\\\ x"\n/);
  assert.match(actionsQuery("x"), /\| fieldsAdd url\.path = if\(url\.provider == "first_party", url\.path\)\n\| summarize/);
});

test("records with string counts and missing fields are narrowed", () => {
  assert.deepEqual(toFrontends([{ "frontend.name": "Astroshop", count: "12" }, { count: "3" }]), [
    { name: "Astroshop", count: 12 },
  ]);
  assert.deepEqual(
    toFragments([{ "user_action.name": "Load /", "user_action.type": "hard_navigation", "view.name": "/p/1", "page.name": "/", "url.path": null, viewSources: [null, "/", "/"], pageSources: null, elements: [null, "submitButton"], count: "5" }]),
    [{ name: "Load /", type: "hard_navigation", view: "/p/1", page: "/", viewSources: [null, "/"], pageSources: [], paths: [], elements: ["submitButton"], count: 5 }],
  );
});

test("filter matches name, view, page, path or element case-insensitively", () => {
  const base = { viewNavs: [], pageNavs: [], pages: [], pathCounts: {}, elements: [], count: 1 };
  const rows = [
    { ...base, name: "Load /", type: "hard_navigation", views: ["/"], paths: [] },
    { ...base, name: "click on on /", type: "soft_navigation", views: ["/", "/product/ABC"], paths: [] },
    { ...base, name: "click", type: "same_view", views: ["/cart"], paths: ["/api/cart"], elements: ["Buy"] },
  ];
  assert.deepEqual(filterActions(rows, "abc").map((r) => r.name), ["click on on /"]);
  assert.deepEqual(filterActions(rows, "API/CART").map((r) => r.name), ["click"]);
  assert.deepEqual(filterActions(rows, "buy").map((r) => r.name), ["click"]);
  assert.equal(filterActions(rows, "  ").length, 3);
});

test("default timeframe is last 7 days as ISO timestamps (the query API rejects now()-7d)", () => {
  const tf = lastDaysTimeframe(7, new Date("2026-11-06T12:00:00.000Z"));
  assert.deepEqual(tf.query, { from: "2026-10-30T12:00:00.000Z", to: "2026-11-06T12:00:00.000Z" });
  assert.deepEqual(tf.selector, { from: "now()-7d", to: "now()" });
});
