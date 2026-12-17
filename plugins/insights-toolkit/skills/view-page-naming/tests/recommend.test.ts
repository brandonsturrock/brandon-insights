import test from "node:test";
import assert from "node:assert/strict";
import { applyRules } from "../lib/rules.ts";
import { toViewFragments } from "../lib/records.ts";
import { mergeRule, placeholderRules, recommend, recommendViews, splitRule, viewMergeRules } from "../lib/recommend.ts";
import { frag } from "./test-utils.ts";

// Shapes taken from EasyTrade's real actions.
const rows = applyRules([
  ...["/credit-card/order", "/credit-card/active", "/credit-card/status"].map((v) =>
    frag({ name: `click on logoutItem on ${v}`, view: "/login", viewSources: [v], paths: ["/loginservice/api/Logout"], elements: ["logoutItem"] })),
  ...["/home", "/deposit", "/instruments"].map((view) =>
    frag({ name: "click on submitButton on /login", view, paths: ["/loginservice/api/Login"], elements: ["submitButton"] })),
  ...["/deposit", "/instruments", "/credit-card/order"].map((view, i) =>
    frag({ name: "click on span on /home", view, paths: [`/orders/${i}/status`, `/orders/${i + 7}/status`], elements: ["masked"] })),
  frag({ name: "click on span on /deposit", view: "/instruments", viewSources: ["/deposit"], elements: ["masked"] }),
  frag({ name: "Navigate to /cart", view: "/cart", elements: ["masked"] }), // already named by destination
  ...["12", "55", "6", "60"].map((id) => frag({ name: "click on div on /x", type: "same_view", view: "/x", paths: [`/broker/v1/balance/${id}/deposit`] })),
], []);
const recs = recommend(rows);

test("placeholder: ID-like sections after a shared prefix", () => {
  const p = recs.placeholders.find((r) => r.rule.prefix === "/broker/v1/balance/");
  assert.ok(p);
  assert.equal(p.rule.field, "url.path");
  assert.equal(p.rule.name, "balance_id");
  assert.equal(p.variants, 4);
});

test("merge: same meaningful trigger + shared request -> one recommendation; login is not merged", () => {
  assert.equal(recs.merges.length, 1);
  assert.deepEqual(recs.merges[0].rows.map((r) => r.name).sort(), [
    "click on logoutItem on /credit-card/active", "click on logoutItem on /credit-card/order", "click on logoutItem on /credit-card/status",
  ]);
  const rule = mergeRule(recs.merges[0], "Logout");
  assert.equal(rule.from.length, 3);
  assert.equal(rule.to, "Logout");
});

test("name by destination: generic triggers, one destination or many; login (one request) and named ones are left alone", () => {
  assert.deepEqual(recs.splits.map((r) => r.row.name).sort(), ["click on span on /deposit", "click on span on /home"]);
});

test("accepting both: navigations to the same view from different sources end up as one action", () => {
  const out = applyRules(
    [frag({ name: "click on span on /home", view: "/deposit", viewSources: ["/home"], count: 2 }), frag({ name: "click on span on /x", view: "/deposit", viewSources: ["/x"], count: 3 })],
    recommend(applyRules([frag({ name: "click on span on /home", view: "/deposit" }), frag({ name: "click on span on /x", view: "/deposit" })], [])).splits.map(splitRule),
  );
  assert.deepEqual(out.map((r) => [r.name, r.count, r.viewNavs.map((n) => n.source)]), [["Navigate to /deposit", 5, ["/home", "/x"]]]);
});

test("a url.path that fires with many different triggers (analytics beacon) is background, never merge evidence", () => {
  const beacon = "/g/collect";
  const rows2 = applyRules([
    ...["/a", "/b", "/c"].map((v) => frag({ name: `click on Sign In on ${v}`, type: "same_view", view: v, paths: [beacon], elements: ["Sign In"] })),
    ...["Help", "Contact", "Menu"].map((t) => frag({ name: `click on ${t} on /a`, type: "same_view", view: "/a", paths: [beacon], elements: [t] })),
    ...["/a", "/b"].map((v) => frag({ name: `click on logoutItem on ${v}`, type: "same_view", view: v, paths: ["/api/Logout"], elements: ["logoutItem"] })),
  ], []);
  const r = recommend(rows2);
  assert.ok(r.background.has(beacon));
  assert.ok(!r.background.has("/api/Logout"));
  assert.deepEqual(r.merges.map((m) => m.trigger), ["click on logoutItem"]);
});

test("no placeholder where real names carry the events (click on a/button/Load), even if most distinct values are IDs", () => {
  const ids = Array.from({ length: 20 }, (_, i) => frag({ name: `click on x${1000 + i}abcd on /portal`, type: "same_view", count: 1 }));
  const real = ["a", "button", "Load"].map((e) => frag({ name: `click on ${e} on /portal`, type: "same_view", count: 500 }));
  const recs2 = recommend(applyRules([...ids, ...real], []));
  assert.equal(recs2.placeholders.filter((p) => p.rule.prefix === "click on ").length, 0);
});

test("IDs inside element names are found as one placeholder by shape", () => {
  const sel = ["1039448_6398358", "1051704_6470199", "1002211_6187979", "1037756_6389529"].map((s) => frag({ name: `click on Seln_${s} on /portal`, type: "same_view" }));
  const p = recommend(applyRules(sel, [])).placeholders.find((x) => x.rule.prefix === "click on Seln_");
  assert.ok(p);
  assert.equal(p.rule.digits, "0_0");
  assert.equal(p.after, 1);
});

test("only the leftmost ID of a section is recommended; the next one comes after accepting it", () => {
  const sel = ["a_101_b_201", "a_102_b_202", "a_103_b_203"].map((s) => frag({ name: `click on ${s} on /x`, type: "same_view" }));
  assert.deepEqual(recommend(applyRules(sel, [])).placeholders.map((p) => p.rule.prefix), ["click on a_"]);
  const rule = recommend(applyRules(sel, [])).placeholders[0].rule;
  assert.deepEqual(recommend(applyRules(sel, [rule])).placeholders.map((p) => p.rule.prefix), ["click on a_:a_id:_b_"]);
});

test("same page: only trailing slashes make the same page (case and other trailing characters may be a 404); the plain spelling is kept", () => {
  const r = recommend(applyRules([
    frag({ name: "a", view: "/my-profile/", count: 40 }), frag({ name: "b", view: "/my-profile", count: 3 }), frag({ name: "d", view: "/my-profile//", count: 1 }),
    frag({ name: "f", view: "/My-Profile", count: 5 }), frag({ name: "g", view: "/my-profile+", count: 5 }),
    frag({ name: "c", view: "/other", count: 9 }), frag({ name: "e", view: "/", count: 9 }),
  ], []));
  assert.equal(r.viewMerges.length, 1);
  assert.equal(r.viewMerges[0].to, "/my-profile");
  assert.deepEqual(viewMergeRules(r.viewMerges[0], "/my-profile").map((x) => [x.field, x.from]), [["view.name", ["/my-profile/", "/my-profile//"]]]);
});

test("view.name and page.name twins become one recommendation with one rule (it covers both)", () => {
  const rows = ["/p/1001", "/p/1002", "/p/1003"].map((v) => frag({ name: `Load ${v}`, type: "hard_navigation", view: v, page: v, viewSources: [null], pageSources: [null] }));
  const r = recommend(applyRules([...rows, frag({ name: "x", view: "/a/", page: "/a/" }), frag({ name: "y", view: "/a", page: "/a" })], []));
  const p = r.placeholders.filter((x) => x.rule.prefix === "/p/");
  assert.equal(p.length, 1);
  assert.deepEqual(placeholderRules(p[0], "pid").map((x) => [x.field, x.name]), [["view.name", "pid"]]);
  assert.equal(r.viewMerges.length, 1);
  assert.deepEqual(viewMergeRules(r.viewMerges[0], "/a").map((x) => x.field), ["view.name"]);
});

test("language codes sharing a position -> one :lang: rule for anywhere; common, go and a lone /id/ are left", () => {
  const views = ["/c/en/a", "/c/fr/a", "/c/common/x", "/c/go/y", "/d/en/b", "/users/id/1", "/shop/en_CA/z", "/shop/fr_CA/z"];
  const { placeholders } = recommend(applyRules(views.map((v) => frag({ name: `click on ${v}`, view: v, page: v })), []));
  const lang = placeholders.find((r) => r.rule.kind === "anywhere" && r.rule.name === "lang");
  assert.deepEqual(lang?.rule.kind === "anywhere" && [lang.rule.field, lang.rule.values], ["view.name", ["en", "fr"]]);
  assert.ok(placeholders.some((r) => r.rule.kind === "anywhere" && r.rule.name === "locale"));
  const out = applyRules(views.map((v) => frag({ name: v, view: v })), [lang!.rule]).flatMap((r) => r.views).sort();
  assert.deepEqual(out.filter((v) => v.includes(":lang:")), ["/c/:lang:/a", "/c/:lang:/a", "/d/:lang:/b"]);
});

test("views query rows -> one fragment per view x page; dtctl's nulls for absent keys", () => {
  const frags = toViewFragments([
    { "view.name": "/portal", "page.name": "/portal", count: "100" },
    { "view.name": "/portal", "page.name": null, count: "5" },
  ]);
  assert.deepEqual(frags.map((x) => [x.view, x.page, x.count]), [["/portal", "/portal", 100], ["/portal", null, 5]]);
  assert.equal(applyRules(frags, []).length, 2); // pairs never fold together
});

test("a position Dynatrace already holds a placeholder at (:uuid:) keeps that name for the values it missed", () => {
  const rows = ["/doc/a1b2c3d4e5", "/doc/f6e5d4c3b2", "/doc/9a8b7c6d5e", "/doc/:uuid:"].map((v, i) => frag({ name: `n${i}`, view: v, page: v }));
  const p = recommend(applyRules(rows, [])).placeholders.filter((x) => x.rule.kind === "placeholder" && x.rule.prefix === "/doc/");
  assert.deepEqual(p.map((x) => x.rule.name), ["uuid"]);
});
