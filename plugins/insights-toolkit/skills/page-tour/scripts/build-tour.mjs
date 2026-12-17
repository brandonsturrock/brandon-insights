#!/usr/bin/env node
// Builds the four-tab page (Waterfall / All loads / Findings & metrics / Guided tour) from a run-queries.mjs work dir.
//   node build-tour.mjs --work <dir> --print-waterfall            compact waterfall of the sampled load, for writing tour.json
//   node build-tour.mjs --work <dir> --findings <md> --tour <json> --out <page.html> [--check]
// --check runs the built page's script (no browser needed) and prints each opportunity's estimate.
// Exit 3: findings.md or tour.json break a rule (every problem is printed). Exit 1: anything else.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { markdownToHtml } from "./build-report.mjs";
import { TourError, buildPage, checkTour, pageResources, waterfallText } from "./lib/tour.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { values: a } = parseArgs({ options: {
  work: { type: "string" }, findings: { type: "string" }, tour: { type: "string" }, out: { type: "string" },
  "print-waterfall": { type: "boolean" }, check: { type: "boolean" } } });
const die = (msg, code = 1) => { console.error(msg); process.exit(code); };
if (!a.work) die("missing --work <dir>");
const meta = JSON.parse(fs.readFileSync(path.join(a.work, "meta.json"), "utf8"));

// ponytail: DATA is lifted out of a full-page-analysis build so both reports share one
// data pipeline (build-report.mjs is a byte-identical copy from the tools plugin); an
// exported assembleData() there would remove the temp file and the regex.
const tmp = path.join(os.tmpdir(), `page-tour-${process.pid}.html`);
const r = spawnSync(process.execPath, [path.join(HERE, "build-report.mjs"), "--data", path.join(a.work, "data"), "--page-title", meta.page, "--out", tmp], { encoding: "utf8" });
if (r.status !== 0) die(r.stderr || r.stdout);
// build-report.mjs runs only when its own path matches argv (its isMain check), so a silent exit means it never ran.
if (!fs.existsSync(tmp)) die("build-report.mjs produced no output: run it directly with --print-context to see why.");
const data = JSON.parse(fs.readFileSync(tmp, "utf8").match(/^const DATA = (.*);$/m)[1]);
fs.rmSync(tmp, { force: true });
// The All loads tab (older work dirs have no page-resources.json).
const prFile = path.join(a.work, "data", "page-resources.json");
if (fs.existsSync(prFile)) data.pageResources = pageResources(JSON.parse(fs.readFileSync(prFile, "utf8")).result.records);

try {
  if (a["print-waterfall"]) { console.log(waterfallText(data)); process.exit(0); }
  for (const k of ["findings", "tour", "out"]) if (!a[k]) die(`missing --${k}`);
  const { html, total } = buildPage({ tmpl: fs.readFileSync(path.join(HERE, "..", "assets", "tour.html.tmpl"), "utf8"), meta, data,
    md: fs.readFileSync(a.findings, "utf8"), tour: fs.readFileSync(a.tour, "utf8"), md2html: markdownToHtml, date: new Date().toISOString().slice(0, 10) });
  fs.writeFileSync(a.out, html);
  console.log(`Wrote ${a.out} (${(html.length / 1024).toFixed(0)} KB, tour ${total}s)`);
  if (a.check) {
    const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
    for (const l of checkTour(data, (g) => vm.runInContext(script, vm.createContext(Object.assign(g, { console, performance, URL, Intl })), { timeout: 10000 }))) console.log(l);
  }
} catch (e) { die(e.message, e instanceof TourError ? e.code : 1); }
