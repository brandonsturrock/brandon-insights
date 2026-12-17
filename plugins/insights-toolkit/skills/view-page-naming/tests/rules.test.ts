import test from "node:test";
import assert from "node:assert/strict";
import { addRule, applyPlaceholder, applyRules, cleanFragments, viewChanges, fieldStats, madeTokens, placeholderValues, resolveTokens, normalizeRules, renameSources, parseRules, sectionShape, similarShape, type PlaceholderRule, type Rule, type SplitRule } from "../lib/rules.ts";
import { frag } from "./test-utils.ts";

const ph = (field: PlaceholderRule["field"], prefix: string, name: string, enabled = true): PlaceholderRule => ({
  id: `${field}${prefix}`, enabled, kind: "placeholder", field, prefix, name,
});
const split = (name: string, by: SplitRule["by"], to: string, type = "soft_navigation"): SplitRule => ({
  id: "s", enabled: true, kind: "split", type, name, by, to,
});

test("placeholder replaces only the section right after the prefix, anchored and case-sensitive (as DPL parse)", () => {
  const rule = ph("url.path", "/a/", "id");
  assert.equal(applyPlaceholder(rule, "/a/b/c"), "/a/:id:/c");
  assert.equal(applyPlaceholder(rule, "/a/b"), "/a/:id:");
  assert.equal(applyPlaceholder(rule, "/a/"), "/a/"); // no section after the prefix
  assert.equal(applyPlaceholder(rule, "/A/b"), "/A/b");
  assert.equal(applyPlaceholder(rule, "/x/a/b"), "/x/a/b");
  assert.equal(applyPlaceholder(ph("url.path", "/", "first"), "/a/b/c"), "/:first:/b/c"); // not every section
});

test("a shaped placeholder replaces only whole sections of that shape", () => {
  const lang = { ...ph("view.name", "/content/alc/", "lang"), shape: sectionShape("en") };
  assert.equal(applyPlaceholder(lang, "/content/alc/fr/lotto.html"), "/content/alc/:lang:/lotto.html");
  assert.equal(applyPlaceholder(lang, "/content/alc/en"), "/content/alc/:lang:");
  for (const v of ["/content/alc/common/x", "/content/alc/en.html", "/content/alc/EN/x"]) assert.equal(applyPlaceholder(lang, v), v);
  const file = { ...ph("view.name", "/a/", "f"), shape: sectionShape("lotto-649.html") };
  assert.equal(applyPlaceholder(file, "/a/jacks-12345.html"), "/a/:f:"); // digits: any length
  assert.equal(applyPlaceholder(file, "/a/keno-12.html"), "/a/keno-12.html"); // letters: same count
  const slug = { ...ph("view.name", "/g/", "game"), shape: similarShape("extravaganza-wilds.html") };
  for (const v of ["/g/robin-hood-riches.html", "/g/alc-western7x7.html/", "/g/top_prizes.html"]) assert.equal(applyPlaceholder(slug, v), v.replace(/\/g\/[^/]+/, "/g/:game:"));
  for (const v of ["/g/common", "/g/x.y.html"]) assert.equal(applyPlaceholder(slug, v), v);
});

test("a placeholder added later rewrites earlier rules through it, runs first, and collapses duplicates", () => {
  const lang: PlaceholderRule = { ...ph("view.name", "/c/", "lang"), id: "lang", shape: "aa" };
  const en = ph("view.name", "/c/en/casino/", "game"), fr = ph("view.name", "/c/fr/casino/", "game");
  const merge = { id: "m", enabled: true, kind: "viewRename" as const, field: "view.name" as const, from: ["/c/en/x+"], to: "/c/en/x" };
  const out = normalizeRules([en, fr, merge, lang]);
  assert.deepEqual(out.map((r) => r.id), ["lang", en.id, "m"]);
  assert.equal((out[1] as PlaceholderRule).prefix, "/c/:lang:/casino/");
  assert.deepEqual(out[2], { ...merge, from: ["/c/:lang:/x+"], to: "/c/:lang:/x" });
  const rows = applyRules([frag({ view: "/c/fr/casino/poker" }), frag({ view: "/c/en/x+" })], out);
  assert.deepEqual(rows[0].views.sort(), ["/c/:lang:/casino/:game:", "/c/:lang:/x"]);
});

test("a placeholder written with :lang: before the :lang: rule exists still runs after it", () => {
  const game = ph("view.name", "/c/:lang:/casino/", "game");
  const lang = { id: "lang", enabled: true, kind: "anywhere" as const, field: "view.name" as const, values: ["en", "fr"], name: "lang" };
  const out = normalizeRules([game, lang]);
  assert.deepEqual(out.map((r) => r.id), ["lang", game.id]);
  assert.deepEqual(applyRules([frag({ name: "x", view: "/c/fr/casino/poker" })], out)[0].views, ["/c/:lang:/casino/:game:"]);
});

test("fragments of one action fold into one row: counts summed, values unioned, navs paired per destination", () => {
  const out = applyRules([
    frag({ name: "n", view: "/a", viewSources: ["/", null], paths: ["/api/x"], elements: ["Buy"], count: 2 }),
    frag({ name: "n", view: "/b", viewSources: ["/"], paths: ["/api/x", "/api/y"], count: 3 }),
  ], []);
  assert.equal(out.length, 1);
  assert.equal(out[0].count, 5);
  assert.deepEqual(out[0].viewNavs, [{ source: "/", target: "/a" }, { source: null, target: "/a" }, { source: "/", target: "/b" }]);
  assert.deepEqual(out[0].views, ["/a", "/b"]);
  assert.deepEqual(out[0].paths, ["/api/x", "/api/y"]);
  assert.deepEqual(out[0].elements, ["Buy"]);
});

test("a view.name placeholder rewrites view.source.name too and collapses the pairs", () => {
  const [out] = applyRules([
    frag({ name: "n", view: "/product/b2", viewSources: ["/product/a1"] }),
    frag({ name: "n", view: "/product/d4", viewSources: ["/product/c3"] }),
  ], [ph("view.name", "/product/", "id")]);
  assert.deepEqual(out.viewNavs, [{ source: "/product/:id:", target: "/product/:id:" }]);
  assert.deepEqual(out.views, ["/product/:id:"]);
});

test("a user_action.name placeholder merges actions of the same type only", () => {
  const out = applyRules([
    frag({ name: "click /order/1", type: "click", count: 2 }),
    frag({ name: "click /order/2", type: "click", count: 3 }),
    frag({ name: "click /order/3", type: "soft_navigation", count: 1 }),
  ], [ph("user_action.name", "click /order/", "order_id")]);
  assert.deepEqual(out.map((r) => [r.type, r.name, r.count, r.sources.length]), [
    ["click", "click /order/:order_id:", 5, 2],
    ["soft_navigation", "click /order/:order_id:", 1, 1],
  ]);
});

test("split by destination: one name per (cleaned) view.name, with each part's own count", () => {
  const rows = [
    frag({ name: "click on  on /", view: "/product/x1", count: 4 }),
    frag({ name: "click on  on /", view: "/product/y2", count: 6 }),
    frag({ name: "click on  on /", view: "/cart", count: 1 }),
    frag({ name: "click on  on /", view: null, count: 7 }), // no destination: keeps its name
    frag({ name: "other", view: "/cart", count: 2 }),
  ];
  const out = applyRules(rows, [split("click on  on /", "view.name", "Navigate to {view.name}"), ph("view.name", "/product/", "product_id")]);
  assert.deepEqual(out.map((r) => [r.name, r.count]), [
    ["Navigate to /product/:product_id:", 10],
    ["click on  on /", 7],
    ["other", 2],
    ["Navigate to /cart", 1],
  ]);
});

test("split never touches another type or another name", () => {
  const out = applyRules([frag({ name: "a", type: "same_view", view: "/x" }), frag({ name: "b", view: "/x" })], [split("a", "view.name", "Go {view.name}")]);
  assert.deepEqual(out.map((r) => r.name).sort(), ["a", "b"]);
});

test("a disabled rule changes nothing", () => {
  const out = applyRules([frag({ name: "x", paths: ["/a/1"] })], [ph("url.path", "/a/", "id", false)]);
  assert.deepEqual(out[0].paths, ["/a/1"]);
});

test("stored rules: malformed entries and pre-DPL regex rules are dropped, valid ones kept", () => {
  assert.deepEqual(parseRules("not json"), []);
  const good = ph("url.path", "/a/", "id");
  const legacy = { id: "x", enabled: true, kind: "placeholder", fields: ["url.path"], match: "\\d+", replace: ":id:" };
  const s = split("a", "view.name", "Go {view.name}");
  assert.deepEqual(parseRules(JSON.stringify([good, legacy, { ...good, name: "1bad" }, s])), [good, s]);
});

const ren = (from: [string, string][], to: string) => ({ id: "r", enabled: true, kind: "rename" as const, from: from.map(([type, name]) => ({ type, name })), to });

test("merge: several actions of one type become one, counts summed, raw names kept as sources", () => {
  const out = applyRules([
    frag({ name: "click on logout on /a", view: "/login", count: 2 }),
    frag({ name: "click on logout on /b", view: "/login", count: 3 }),
    frag({ name: "click on logout on /c", type: "same_view", count: 9 }), // same name pattern, other type: untouched
  ], [ren([["soft_navigation", "click on logout on /a"], ["soft_navigation", "click on logout on /b"]], "Logout")]);
  assert.deepEqual(out.map((r) => [r.type, r.name, r.count, r.sources.map((s) => s.name)]), [
    ["same_view", "click on logout on /c", 9, ["click on logout on /c"]],
    ["soft_navigation", "Logout", 5, ["click on logout on /b", "click on logout on /a"]],
  ]);
});

test("rename runs after placeholders and splits, keyed on the name they produce", () => {
  const out = applyRules([frag({ name: "click on  on /", view: "/product/x1" }), frag({ name: "click on  on /", view: "/cart" })], [
    ren([["soft_navigation", "Navigate to /product/:id:"]], "Open product"),
    split("click on  on /", "view.name", "Navigate to {view.name}"),
    ph("view.name", "/product/", "id"),
  ]);
  assert.deepEqual(out.map((r) => r.name).sort(), ["Navigate to /cart", "Open product"]);
});

test("split by url.path: listed paths get their name and their own count, others keep the name", () => {
  const name = "click on submitButton on /instruments/:id:";
  const out = applyRules([
    frag({ name, type: "same_view", paths: ["/trade/long/buy"], count: 4 }),
    frag({ name, type: "same_view", paths: ["/trade/long/sell"], count: 6 }),
    frag({ name, type: "same_view", paths: ["/trade/other"], count: 1 }),
    frag({ name, type: "same_view", count: 2 }), // no url.path
  ], [{ id: "p", enabled: true, kind: "pathSplit", type: "same_view", name, names: { "/trade/long/buy": "Long buy", "/trade/long/sell": "Long sell" } }]);
  assert.deepEqual(out.map((r) => [r.name, r.count]), [["Long sell", 6], ["Long buy", 4], [name, 3]]);
  assert.deepEqual(out[2].pathCounts, { "/trade/other": 1 });
});

test("view rename: listed views (and their sources) become one name, after placeholders and before splits", () => {
  const rules = [
    ph("view.name", "/p/", "id"),
    { id: "v", enabled: true, kind: "viewRename" as const, field: "view.name" as const, from: ["/profile+", "/Profile"], to: "/profile" },
    split("click on a on /", "view.name", "Navigate to {view.name}"),
  ];
  const out = applyRules([
    frag({ name: "click on a on /", view: "/profile+", viewSources: ["/Profile"], count: 2 }),
    frag({ name: "click on a on /", view: "/profile", count: 3 }),
    frag({ name: "click on a on /", view: "/p/7", count: 1 }),
  ], rules);
  assert.deepEqual(out.map((r) => [r.name, r.count]), [["Navigate to /profile", 5], ["Navigate to /p/:id:", 1]]);
  assert.deepEqual(out[0].viewNavs, [{ source: "/profile", target: "/profile" }, { source: null, target: "/profile" }]);
});

test("field stats: distinct views after the rules with events and actions", () => {
  const stats = fieldStats([frag({ name: "a", view: "/x+", count: 2 }), frag({ name: "b", view: "/x", count: 3 }), frag({ name: "b", view: "/y", count: 1 })],
    [{ id: "v", enabled: true, kind: "viewRename", field: "view.name", from: ["/x+"], to: "/x" }], "view.name");
  assert.deepEqual(stats, [{ value: "/x", events: 5, actions: 2 }, { value: "/y", events: 1, actions: 1 }]);
});

test("capture must be a plain name: invalid ones drop the rule on load", () => {
  const base = { id: "p", enabled: true, kind: "placeholder", field: "view.name", prefix: "/a/", name: "x" };
  assert.equal(parseRules(JSON.stringify([{ ...base, capture: "language" }, { ...base, id: "q", capture: "bad name" }])).map((r) => r.id).join(), "p");
  // Query/fragment view splits were removed: saved ones drop on load too.
  assert.deepEqual(parseRules(JSON.stringify([{ id: "s", enabled: true, kind: "viewSplit", view: "/portal", param: "action", values: ["A"] }])), []);
});

test("placeholder values: what each :name: stood for, with views, through stacked rules and IDs inside a section", () => {
  const rules: Rule[] = [
    { id: "l", enabled: true, kind: "anywhere", field: "view.name", values: ["en", "fr"], name: "lang" },
    { id: "g", enabled: true, kind: "placeholder", field: "view.name", prefix: "/c/:lang:/casino/", name: "game", except: ["game.html"] },
    { id: "d", enabled: true, kind: "placeholder", field: "view.name", prefix: "/c/:lang:/lotto-", name: "id", digits: "0" },
  ];
  const out = placeholderValues([
    frag({ name: "a", view: "/c/en/casino/wild.html", count: 5 }),
    frag({ name: "b", view: "/c/fr/casino/wild.html", count: 2 }),
    frag({ name: "c", view: "/c/en/casino/game.html", count: 9 }),
    frag({ name: "d", view: "/c/en/lotto-649.html", count: 1 }),
  ], rules);
  assert.deepEqual(Object.fromEntries([...out].map(([k, m]) => [k, Object.fromEntries(m)])), {
    ":lang:": { en: 15, fr: 2 },
    ":game:": { "wild.html": 7 },
    ":id:": { "649": 1 },
  });
});

test("a removed placeholder is written out in the rules using it; one still made by another rule stays", () => {
  const lang: Rule = { id: "l", enabled: true, kind: "anywhere", field: "view.name", values: ["en", "fr"], name: "lang" };
  const later: Rule[] = [
    { id: "g", enabled: true, kind: "placeholder", field: "view.name", prefix: "/c/:lang:/casino/", name: "game" },
    { id: "r", enabled: true, kind: "viewRename", field: "view.name", from: ["/c/:lang:/a.html.html"], to: "/c/:lang:/a.html" },
  ];
  const out = resolveTokens(later, madeTokens(later), new Map([[":lang:", lang.values]]));
  assert.deepEqual(out.map((r) => (r.kind === "placeholder" ? r.prefix : r.kind === "viewRename" ? [r.from, r.to] : "")),
    ["/c/en/casino/", "/c/fr/casino/", [["/c/en/a.html.html"], "/c/en/a.html"], [["/c/fr/a.html.html"], "/c/fr/a.html"]]);
  assert.equal(new Set(out.map((r) => r.id)).size, out.length);
  assert.deepEqual(resolveTokens(later, madeTokens([lang, ...later]), new Map([[":lang:", lang.values]])), later);
  assert.deepEqual(resolveTokens(later, madeTokens([{ ...lang, enabled: false }, ...later]), new Map([[":lang:", lang.values]])), later);
});

test("adding a rule that is already there switches it on instead of dropping it; trimSlash is added once", () => {
  const on = addRule([ph("view.name", "/p/", "id", false)], ph("view.name", "/p/", "id"));
  assert.equal(on.length, 1);
  assert.equal(on[0].enabled, true);
  const ts: Rule = { id: "t", enabled: true, kind: "trimSlash" };
  assert.equal(addRule(addRule([], ts), { ...ts, id: "t2" }).length, 1);
});

test("a placeholder added later leaves a prefix that ends mid-section alone", () => {
  const ids: PlaceholderRule = { ...ph("view.name", "/docs/en", "x"), digits: "0" };
  const lang: Rule = { id: "l", enabled: true, kind: "anywhere", field: "view.name", values: ["en", "fr"], name: "lang" };
  const out = normalizeRules([ids, lang]);
  const kept = out.find((r) => r.id === ids.id);
  assert.equal(kept?.kind === "placeholder" ? kept.prefix : undefined, "/docs/en");
  assert.equal(cleanFragments([frag({ name: "a", view: "/docs/en123" })], out)[0].view, "/docs/en:x:");
});

test("a merge lists names as they read before trimSlash", () => {
  const frags = [frag({ name: "a", view: "/Offers/", count: 2 }), frag({ name: "b", view: "/offers", count: 3 })];
  const rules: Rule[] = [{ id: "t", enabled: true, kind: "trimSlash" }];
  const from = renameSources(frags, rules, "view.name", ["/Offers"], "/offers");
  assert.deepEqual(from, ["/Offers/"]);
  const next = addRule(rules, { id: "m", enabled: true, kind: "viewRename", field: "view.name", from, to: "/offers" });
  assert.deepEqual(fieldStats(frags, next, "view.name"), [{ value: "/offers", events: 5, actions: 2 }]);
});

test("viewChanges: view and page names a rule changes -> what they become, and their views", () => {
  const fs = [
    frag({ name: "a", view: "/p/shoe", page: "/p/shoe", count: 5 }),
    frag({ name: "b", view: "/p/hat", page: "/p", count: 3 }),
    frag({ name: "c", view: "/home", page: "/home", count: 9 }),
  ];
  const rule: Rule = { id: "r", enabled: false, kind: "placeholder", field: "view.name", prefix: "/p/", name: "product" }; // counted even while off
  const c = viewChanges(fs, [rule]);
  assert.deepEqual([[...c.view.from].sort(), [...c.view.into], [...c.page.from], [...c.page.into], c.views], [["/p/hat", "/p/shoe"], ["/p/:product:"], ["/p/shoe"], ["/p/:product:"], 8]);
});

test("view.name and page.name sections end only at / and space: & = ? are part of a name (queries live in view.url.query)", () => {
  assert.equal(applyPlaceholder(ph("view.name", "/guide/episode/", "episode"), "/guide/episode/law-&-order-123"), "/guide/episode/:episode:");
  assert.equal(applyPlaceholder(ph("url.path", "/guide/episode/", "episode"), "/guide/episode/law-&-order-123"), "/guide/episode/:episode:&-order-123");
});

test("trimSlash: trailing slashes come off every view and page name after the other rules; the root stays", () => {
  const fs = ["/offers/", "/offers", "/tv-plans//", "/", "/p/123/"].map((v, i) => frag({ name: `n${i}`, view: v, page: v }));
  const rules: Rule[] = [{ id: "p", enabled: true, kind: "placeholder", field: "view.name", prefix: "/p/", name: "id" }, { id: "t", enabled: true, kind: "trimSlash" }];
  assert.deepEqual(cleanFragments(fs, rules).map((f) => [f.view, f.page]), [["/offers", "/offers"], ["/offers", "/offers"], ["/tv-plans", "/tv-plans"], ["/", "/"], ["/p/:id:", "/p/:id:"]]);
});
