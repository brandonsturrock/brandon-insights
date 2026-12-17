import test from "node:test";
import assert from "node:assert/strict";
import { applyRules } from "../lib/rules.ts";
import { defaultName, mergeKey, pathLabel, ruleHits, sectionRule, tokenize, tokenizeWhole } from "../lib/shape.ts";

import { frag } from "./test-utils.ts";

const PATH = "/credit-card-order-service/v1/orders/102/status/latest";
const row = (name: string, paths: string[], views: string[] = []) =>
  views.length ? views.map((view) => frag({ name, view, paths })) : [frag({ name, paths })];
const sections = (v: string) => tokenize(v).flatMap((t) => (t.kind === "seg" ? [t.text] : []));
const segIndex = (v: string, text: string) => tokenize(v).findIndex((t) => t.text === text);

test("a value splits into the sections between delimiters", () => {
  assert.deepEqual(sections(PATH), ["credit-card-order-service", "v1", "orders", "102", "status", "latest"]);
  assert.equal(tokenize(PATH).map((t) => t.text).join(""), PATH);
});

test("default placeholder name comes from the section before it", () => {
  assert.equal(defaultName(tokenize(PATH), segIndex(PATH, "102")), "order_id");
  assert.equal(defaultName(tokenize("/status/9"), 3), "status_id");
  assert.equal(defaultName(tokenize("/123"), 1), "id");
});

test("a url.path section rule collapses every path of that shape, only in url.path, anchored at the start", () => {
  const rule = sectionRule(tokenize(PATH), segIndex(PATH, "102"), "order_id", "url.path");
  const ids = Array.from({ length: 120 }, (_, i) => PATH.replace("102", String(100 + i)));
  const rows = row(`click on ${PATH}`, [...ids, "/other/credit-card-order-service/v1/orders/9"]);
  const [out] = applyRules(rows, [rule]);
  assert.deepEqual(out.paths, ["/credit-card-order-service/v1/orders/:order_id:/status/latest", "/other/credit-card-order-service/v1/orders/9"]);
  assert.equal(out.name, `click on ${PATH}`); // user_action.name is not touched
  assert.equal(ruleHits(applyRules(rows, []), rule), 1);
});

test("a rule does not depend on the action: it rewrites the same field in every action", () => {
  const rule = sectionRule(tokenize("/product/abc"), 3, "product_id", "view.name");
  const out = applyRules([...row("a", [], ["/product/x1"]), ...row("b", [], ["/product/y2", "/cart"])], [rule]);
  assert.deepEqual(out.map((r) => [r.name, r.views]).sort(), [["a", ["/product/:product_id:"]], ["b", ["/product/:product_id:", "/cart"]]]);
});

test("a user_action.name section rule only rewrites names with the same text before the section", () => {
  const name = "click on submitButton on /instruments/123";
  const rule = sectionRule(tokenize(name), segIndex(name, "123"), "instrument_id", "user_action.name");
  const out = applyRules([...row(name, []), ...row("click on submitButton on /instruments/456", []), ...row("click on span on /instruments/789", [])], [rule]);
  assert.deepEqual(out.map((r) => r.name), ["click on submitButton on /instruments/:instrument_id:", "click on span on /instruments/789"]);
  assert.equal(out[0].count, 2);
});

test("path label: last two meaningful sections, skipping service names, versions, IDs and placeholders", () => {
  assert.equal(pathLabel("/broker-service/v1/trade/long/buy"), "Long buy");
  assert.equal(pathLabel("/broker-service/v1/trade/buy"), "Trade buy");
  assert.equal(pathLabel("/broker-service/v1/balance/:balance_id:/deposit"), "Balance deposit");
  assert.equal(pathLabel("/"), "/");
});

test("IDs inside a section become one digit section by shape; names with short numbers stay whole", () => {
  const t = tokenize("click on Seln_1039448_6398358 on /portal");
  assert.deepEqual(t.filter((x) => x.kind !== "delim").map((x) => [x.kind, x.text]), [
    ["seg", "click"], ["seg", "on"], ["text", "Seln_"], ["seg", "1039448_6398358"], ["seg", "on"], ["seg", "portal"],
  ]);
  assert.equal(t.map((x) => x.text).join(""), "click on Seln_1039448_6398358 on /portal");
  const date = tokenize("/corporate-releases/2026-10-29.html").filter((x) => x.kind !== "delim");
  assert.deepEqual(date.map((x) => [x.kind, x.text]), [["seg", "corporate-releases"], ["seg", "2026-10-29"], ["text", ".html"]]);
  assert.deepEqual(tokenize("/x/lotto-6-49.html/88-fortunes/credit-card-order-service").filter((x) => x.kind === "seg").map((x) => x.text), ["x", "lotto-6-49.html", "88-fortunes", "credit-card-order-service"]);
});

test("a date placeholder captures the whole date, only for values of the same shape", () => {
  const v = "/corporate-releases/2026-10-29.html";
  const tokens = tokenize(v);
  const i = tokens.findIndex((x) => x.digits);
  const rule = sectionRule(tokens, i, defaultName(tokens, i), "view.name");
  assert.equal(rule.digits, "0-0-0");
  assert.equal(rule.name, "release_id");
  const out = applyRules([frag({ name: "n", view: v }), frag({ name: "n", view: "/corporate-releases/2025-01-07.html" }), frag({ name: "n", view: "/corporate-releases/2026.html" })], [rule]);
  assert.deepEqual(out[0].views.sort(), ["/corporate-releases/2026.html", "/corporate-releases/:release_id:.html"]);
});

test("Seln_<market>_<selection> collapses with one rule", () => {
  const name = "click on Seln_1039448_6398358 on /portal";
  const tokens = tokenize(name);
  const i = tokens.findIndex((x) => x.digits);
  const rule = sectionRule(tokens, i, defaultName(tokens, i), "user_action.name");
  assert.deepEqual([rule.prefix, rule.digits, rule.name], ["click on Seln_", "0_0", "seln_id"]);
  const out = applyRules([frag({ name }), frag({ name: "click on Seln_1051704_6470199 on /portal" }), frag({ name: "click on Seln_abc on /portal" })], [rule]);
  assert.deepEqual(out.map((r) => [r.name, r.count]).sort(), [["click on Seln_:seln_id: on /portal", 2], ["click on Seln_abc on /portal", 1]]);
});

test("default names come from the nearest word: jsessionid stays, Seln -> seln_id", () => {
  const t = tokenize("/game.jsp;jsessionid=1ec33cf3d8aac7bbaf1969a93eef55e2");
  assert.equal(defaultName(t, t.length - 1), "jsessionid");
});

test("a section with an ID can still be picked whole: its pieces point at the whole section", () => {
  const v = "/content/alc/en/game-configurator/lotto-649.html";
  const fine = tokenize(v);
  const piece = fine.find((t) => t.text === "lotto-");
  assert.ok(piece?.section !== undefined);
  const whole = tokenizeWhole(v);
  assert.equal(whole[piece.section].text, "lotto-649.html");
  const rule = sectionRule(whole, piece.section, defaultName(whole, piece.section), "view.name");
  assert.equal(rule.digits, undefined);
  const [out] = applyRules([frag({ name: "n", view: v }), frag({ name: "n", view: "/content/alc/en/game-configurator/lottomax.html" })], [rule]);
  assert.deepEqual(out.views, ["/content/alc/en/game-configurator/:configurator_id:"]);
});

test("mergeKey: case, encoding, extensions, index pages and trailing junk fold; different pages don't", () => {
  const same = ["/Help/FAQ", "/help/faq.html", "/help/faq.html.html", "/help/faq/index.html", "/help/faq%20", "/help/faq/"];
  assert.deepEqual(new Set(same.map(mergeKey)), new Set(["/help/faq"]));
  assert.equal(mergeKey("/index.html"), "/");
  assert.notEqual(mergeKey("/help/faq"), mergeKey("/help/faqs"));
  assert.equal(mergeKey("/bad%zz"), "/bad%zz");
});
