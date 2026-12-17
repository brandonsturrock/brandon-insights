// node test-render-mockup.mjs — renders the catalogue fixture, exports it, and checks the allowlist guard.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { render, validate, lint, toDashboard, formatter } from "./render-mockup.mjs";

const example = JSON.parse(readFileSync(new URL("./fixtures/catalogue.mockup.json", import.meta.url), "utf8"));
const html = render(structuredClone(example));
for (const t of Object.values(example.content.tiles)) if (t.title) assert.ok(html.includes(t.title.replace(/&/g, "&amp;")), `missing tile ${t.title}`);
assert.ok(!/NaN|="undefined|>undefined</.test(html), "NaN or undefined leaked into the page");

// the export is the real document: no mock blocks, a data-literal query and query settings on every data tile
const dash = toDashboard(structuredClone(example));
assert.equal(dash.type, "dashboard");
for (const t of Object.values(dash.content.tiles)) {
  assert.ok(!("mock" in t));
  if (t.type === "data") assert.match(t.query, /^\/\/ Mockup sample data\. Real query: .+\ndata record\(/, t.title);
}
assert.match(dash.content.tiles["6"].query, /timeframe=timeframe\(from:now\(\)-24h, to:now\(\)\), interval=30m, `LCP`=array\(/);
assert.match(dash.content.tiles["13"].query, /summarize `loads`=sum\(__n\), by:\{`lcp`=range\(__v, 500\)\}/);

// options, values and field references no live dashboard uses are all reported at once
const bad = structuredClone(example), t = bad.content.tiles["6"];
t.visualizationSettings.chartSettings.curve = "wiggly";
t.visualizationSettings.chartSettings.glow = true;
t.visualizationSettings.unitsOverrides[0].identifier = "nope";
bad.content.tiles["10"].visualization = "bandChart";
bad.content.layouts["7"].x = 6;
bad.content.tiles["0"].content = "## Right now\n\nFirst line\n\nSecond line";
const errs = validate(bad);
for (const want of [/curve = "wiggly" isn't a real value/, /"chartSettings.glow" isn't an option/, /names field "nope"/, /bandChart can't be mocked/, /tile 7 overlaps tile 6/, /tile 0: markdown is cut off at h 2 .*make it h 3/])
  assert.ok(errs.some((e) => want.test(e)), `expected ${want} in:\n${errs.join("\n")}`);

// a typed dashboard warns about its own rules; the catalogue breaks several on purpose
assert.ok(validate({ ...structuredClone(example), mockup: {} }).some((e) => /mockup.type must be one of/.test(e)));
assert.ok(lint({ ...structuredClone(example), mockup: { type: "page-level" } }).some((w) => /^13 data tiles; a page-level dashboard has 14-28/.test(w)));
const warn = lint({ ...structuredClone(example), mockup: { type: "executive" } });
for (const want of [/tile 3 .*gauge doesn't belong/, /tile 15 .*heatmap doesn't belong/])
  assert.ok(warn.some((w) => want.test(w)), `expected ${want} in:\n${warn.join("\n")}`);
assert.match(html, /100%/, "relative barChart draws a 0-100% axis");
assert.ok(!/Mockup notes/.test(html), "the page shows only what a dashboard can");
const prose = structuredClone(example); prose.content.tiles["0"].content = "### Right now\n\n- [Errors](#): what users hit most";
assert.ok(lint(prose).some((w) => /tile 0: markdown holds content/.test(w)));

// the shipped examples follow their own type's rules exactly
const dir = new URL("../assets/examples/", import.meta.url);
for (const f of readdirSync(dir)) {
  const spec = JSON.parse(readFileSync(new URL(f, dir), "utf8"));
  assert.equal(spec.mockup.type, f.replace(".mockup.json", ""), f);
  assert.deepEqual([...validate(spec), ...lint(spec)], [], f);
}

const ms = formatter({ unitsOverrides: [{ identifier: "x", unitCategory: "time", baseUnit: "millisecond" }] }, "x");
assert.equal(ms(2860), "2.86 s");
assert.equal(ms(0), "0");
assert.equal(formatter({}, "x")(48210), "48.2k");
assert.equal(formatter({ unitsOverrides: [{ identifier: "p", unitCategory: "percentage", baseUnit: "percent", decimals: 1 }] }, "p")(1.84), "1.8%");
console.log("ok");
