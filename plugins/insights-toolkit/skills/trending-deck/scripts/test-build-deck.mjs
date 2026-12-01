// node scripts/test-build-deck.mjs: builds the committed Astroshop fixture in both styles and checks the deck contract.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildDeck, SPEC } from "./build-deck.mjs";
import { buildTrendingData } from "./data.mjs";
import { parseFindings, STYLES } from "./deck-kit.mjs";
import { manifest, viewUrl } from "./push-page.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const fixture = path.join(ROOT, "assets", "fixtures");
const data = buildTrendingData(path.join(fixture, "data"), 6);
const md = fs.readFileSync(path.join(fixture, "findings.md"), "utf8");
const findings = parseFindings(md, SPEC);
const SLIDES = 7;

for (const style of STYLES) {
  const html = buildDeck({ data, findings, frontend: "Astro<shop>", environment: "demo live", generatedAt: "2026-12-01 00:00 UTC", style });
  const slides = html.match(/<section class="slide[^"]*" aria-label="[^"]+">/g) || [];
  assert.equal(slides.length, SLIDES, `${style}: every slide is a labelled section`);
  assert.ok(!/<canvas/.test(html), `${style}: charts are SVG`);
  assert.ok(html.includes("Astro&lt;shop&gt;") && !html.includes("Astro<shop>"), `${style}: frontend name escaped`);
  for (const k of ["traffic", "cwv", "browsers"]) assert.ok(html.includes(findings[k].headline), `${style}: ${k} headline placed`);
  // Executive-summary jump links point at the slide that carries that headline.
  const labels = slides.map((s) => s.match(/aria-label="([^"]+)"/)[1]);
  const gos = [...html.matchAll(/data-go="(\d+)"/g)].map((m) => labels[Number(m[1]) - 1]);
  assert.deepEqual(gos, ["Traffic", "Core Web Vitals", "Browser and device"]);
  // The metric switch has one sparkline per view in every panel.
  const panels = (html.match(/class="card bpanel"/g) || []).length;
  assert.equal(panels, 4, `${style}: one panel per shown browser`);
  for (const v of ["visits", "lcp", "inp", "cls"]) assert.equal((html.match(new RegExp(`class="v v-${v}"`, "g")) || []).length, panels);
  assert.ok(html.length < 1024 * 1024, `${style}: stays small`);
}

// Same input, same output: the deck is deterministic apart from what the caller passes.
const once = (style) => buildDeck({ data, findings, frontend: "Astroshop", environment: "demo live", generatedAt: "x", style });
assert.equal(once("strato"), once("strato"));

// Findings rules.
const broken = md.replace(/^Headline: .*\n/m, "").replace("## Browser & Device", "## Browsers");
assert.throws(() => parseFindings(broken, SPEC), (e) => e.findings && /Traffic: missing the "Headline:" line/.test(e.message) && /missing section "## Browser & Device"/.test(e.message));
const long = md.replace("- **Every measured visit is desktop.**", `- ${"word ".repeat(60)}\n- **Every measured visit is desktop.**`);
assert.throws(() => parseFindings(long, SPEC), /Traffic: \d+ words \(max 70\)/);
assert.equal(parseFindings(md.replace(/(## Traffic\nHeadline: .*\n)[\s\S]*?(?=\n## )/, "$1- No notable changes.\n"), SPEC).traffic.bullets[0], "No notable changes.");
assert.equal(parseFindings(md + "\n## Raw Data\n\n### Table\na | b\n", SPEC).next.bullets.length, 3, "raw tables appended after the slots are ignored");
// The prompt's worked example fits its own rules.
const prompt = fs.readFileSync(path.join(ROOT, "references", "findings-prompt.md"), "utf8");
const example = prompt.split("Output:")[1].match(/```\n([\s\S]*?)```/)[1];
parseFindings(example, SPEC.filter((s) => s.key === "cwv"));

// Publish helpers.
assert.deepEqual(manifest("<!DOCTYPE html>", "N", "D"), { type: "page", name: "N", description: "D", content: { version: 1, html: "<!DOCTYPE html>" } });
assert.equal(viewUrl("https://x.apps.dynatrace.com/", "ab-1"), "https://x.apps.dynatrace.com/ui/intent/dynatrace.pages/view-page#%7B%22dt.document.id%22%3A%22ab-1%22%7D");

// Shared files stay byte-identical with the sibling skill (skipped when this skill is installed on its own).
const sibling = path.join(ROOT, "..", path.basename(ROOT) === "monthly-deck" ? "trending-deck" : "monthly-deck");
if (fs.existsSync(sibling)) {
  for (const f of ["scripts/deck-kit.mjs", "scripts/push-page.mjs", "scripts/run-queries.mjs", "assets/shell.html", "assets/strato.css", "assets/brand.css"]) {
    assert.equal(fs.readFileSync(path.join(ROOT, f), "utf8"), fs.readFileSync(path.join(sibling, f), "utf8"), `${f} differs from ${path.basename(sibling)}`);
  }
}
console.log("ok");
