// node test-render-mockup.mjs — renders the example and checks validation and layout.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { render, validate, layout, fmt } from "./render-mockup.mjs";

const example = JSON.parse(readFileSync(new URL("../assets/example.mockup.json", import.meta.url), "utf8"));
const html = render(structuredClone(example));
for (const t of example.tiles) if (t.title) assert.ok(html.includes(t.title.replace(/&/g, "&amp;")), `missing tile ${t.title}`);
assert.ok(!/NaN|="undefined|>undefined</.test(html), "NaN or undefined leaked into the page");

// auto-layout packs left to right, wraps at 24 columns
const tiles = [{ w: 12, h: 4 }, { w: 12, h: 4 }, { w: 24, h: 2 }];
assert.deepEqual(layout(tiles), []);
assert.deepEqual(tiles.map((t) => [t.x, t.y]), [[0, 0], [12, 0], [0, 4]]);

// fixed overlap is reported
assert.equal(layout([{ x: 0, y: 0, w: 12, h: 4 }, { x: 6, y: 2, w: 12, h: 4 }]).length, 1);

// every problem reported at once
const errs = validate({ title: "x", tiles: [{ viz: "lineChart", w: 30, h: 6 }, { viz: "pie", w: 6, h: 4, title: "p", data: "d" }] });
assert.equal(errs.length, 5, errs.join("\n"));

assert.equal(fmt(2860, "ms"), "2.9 s");
assert.equal(fmt(48210), "48.2k");
assert.equal(fmt(1.8, "%"), "1.8%");
console.log("ok");
