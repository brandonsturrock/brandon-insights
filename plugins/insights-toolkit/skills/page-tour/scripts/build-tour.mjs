#!/usr/bin/env node
// Builds the three-tab page (Waterfall / Findings & metrics / Guided tour) from a run-queries.mjs work dir.
//   node build-tour.mjs --work <dir> --print-waterfall            compact waterfall of the sampled load, for writing tour.json
//   node build-tour.mjs --work <dir> --findings <md> --tour <json> --out <page.html> [--check]
// --check opens the built page in headless Chrome and prints each opportunity's estimate.
// Exit 3: findings.md or tour.json break a rule (every problem is printed). Exit 1: anything else.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { markdownToHtml } from "./build-report.mjs";
import { CHROMIUM } from "./run-queries.mjs";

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
const reqs = data.instance.requests, sum = data.instance.summary;
const nav = reqs.find((q) => q.performanceInitiatorType === "navigation");
const origin = nav ? nav.startAbsoluteMs : sum.performanceTimeOriginMs;
const rel = (q) => q.startAbsoluteMs - origin;
// What this browser can't report reads as "nothing" in the data: say "not reported" instead.
const rbKnown = reqs.some((q) => q.renderBlockingStatus);
const ltKnown = CHROMIUM.test(sum.browserName || "") && Number(String(sum.browserVersion || "").split(".")[0]) >= 58;

if (a["print-waterfall"]) {
  const ms = (ns) => (ns == null ? "" : Math.round(ns / 1e6));
  const s = sum;
  console.log(`load: TTFB ${Math.round(s.ttfbMs)} FCP ${Math.round(s.fcpMs)} LCP ${Math.round(s.lcpMs)} · LCP element ${s.lcpElementType || "?"} ${s.lcpElementUrl || "(text)"} · ${s.browserName} ${s.browserVersion || ""} ${s.deviceType || ""}`);
  // The agent's "waiting" phase is the time before the document fetch starts (redirects, unload), not server time.
  console.log(`TTFB phases: before fetch (redirects, unload) ${Math.round(s.ttfbWaitingMs ?? 0)} dns ${Math.round(s.ttfbDnsMs ?? 0)} connect ${Math.round(s.ttfbConnectionMs ?? 0)} request (fetch start to first byte: the document's stall + wait) ${Math.round(s.ttfbRequestMs ?? 0)}`);
  console.log(`long tasks: ${(s.longTaskOccurrences || []).map((t) => `${Math.round(t.startMs)}+${Math.round(t.durationMs)}`).join(" ") || (ltKnown ? "none" : `not reported by ${sum.browserName} ${sum.browserVersion || ""}`.trim())}`);
  if (!rbKnown) console.log(`render-blocking status: not reported by ${sum.browserName} ${sum.browserVersion || ""}, so the RB column is empty and nothing can be modelled as unblocked`);
  if (nav) console.log(`document: ${nav.redirectEndNs > 0 ? `redirect ${ms(nav.redirectStartNs)}–${ms(nav.redirectEndNs)} ` : ""}responseEnd ${ms(nav.responseEndNs)} DCL ${ms(nav.domContentLoadedEventStartNs)} load ${ms(nav.loadEventStartNs)}`);
  console.log("columns: ms from navigation start; the document's dur runs to its load event end; conn = DNS+connect, stall = queued, wait = to first byte, recv = download; RB = render-blocking; decoded \"cache\" = served from the browser cache (transfer 0)");
  console.log("start\tdur\tconn\tstall\twait\trecv\ttype\tprov\tstatus\tRB\tproto\ttransfer\tdecoded\turl");
  for (const q of [...reqs].sort((x, y) => x.startAbsoluteMs - y.startAbsoluteMs)) {
    const d = (x, y) => (x != null && y != null ? ms(x - y) : "");
    console.log([Math.round(rel(q)), Math.round(q.durationMs), q.connectEndNs > 0 ? d(q.connectEndNs, q.domainLookupStartNs) : "",
      d(q.requestStartNs, Math.max(q.fetchStartNs ?? 0, q.connectEndNs ?? 0)), d(q.responseStartNs, q.requestStartNs), d(q.responseEndNs, q.responseStartNs),
      q.performanceInitiatorType, { first_party: "1p", third_party: "3p" }[q.urlProvider] || q.urlProvider || "", q.httpStatusCode ?? "",
      q.renderBlockingStatus === "blocking" ? "RB" : "", q.protocol || "", q.transferSize ?? "", q.deliveryType === "cache" ? "cache" : q.decodedBodySize ?? "",
      (q.hasFailed ? "FAILED " : "") + (q.urlDomain || "") + (q.urlPath || "")].join("\t"));
  }
  process.exit(0);
}
for (const k of ["findings", "tour", "out"]) if (!a[k]) die(`missing --${k}`);

const section = (md, key) => {
  const m = md.split(/^## /m).find((s) => s.toLowerCase().startsWith(key));
  return m ? m.slice(m.indexOf("\n") + 1).trim() : "";
};
const md = fs.readFileSync(a.findings, "utf8");
const errs = [];
const execHtml = markdownToHtml(section(md, "executive summary")), notesHtml = markdownToHtml(section(md, "analyst notes"));
if (!execHtml) errs.push("findings.md: no ## Executive summary section");
if (!notesHtml) errs.push("findings.md: no ## Analyst notes section");

// Checks the tour against the load it films: every `where` hits a request, every
// scenario and token names something that exists. Mirrors tourMatch() in the template.
let tour;
try { tour = JSON.parse(fs.readFileSync(a.tour, "utf8")); } catch (e) { die(`tour.json: ${e.message}`, 3); }
const hits = (w) => {
  if (!w) return [];
  if (Array.isArray(w)) return w.every((x) => hits(x).length) ? [...new Set(w.flatMap(hits))] : [];
  const out = reqs.map((q, i) => [q, i]).filter(([q]) => {
    const url = (q.urlDomain || "") + (q.urlPath || ""), s = rel(q);
    return (w.url == null || [].concat(w.url).some((u) => url.includes(u))) &&
      (w.type == null || [].concat(w.type).includes(q.performanceInitiatorType) || [].concat(w.type).some((t) => (q.urlPath || "").toLowerCase().endsWith("." + t))) &&
      (w.provider == null || q.urlProvider === w.provider) &&
      (w.startBefore == null || s < w.startBefore) && (w.startAfter == null || s >= w.startAfter);
  }).map(([, i]) => i);
  return w.first ? out.slice(0, 1) : out;
};
const KINDS = ["intro", "replay", "focus", "whatif", "compare", "outro"];
const TOKENS = ["est", "saved", "savedPct", "lcp", "resid", "floor", "base"];
const MODEL_KEYS = ["start", "stall", "firstByte", "recv", "edits", "splitLongTasks", "paintNow", "ttfb", "htmlRatio"];
const ids = new Set(["today"]);
if (!Array.isArray(tour.beats) || !tour.beats.length) errs.push("tour.json: beats is empty");
if (tour.target && !hits(tour.target.where).length) errs.push("tour.target.where matches no request");
if (tour.target && !tour.target.label) errs.push("tour.target needs a label (the marker's name, e.g. \"App ready\")");
if (tour.lcp && !hits(tour.lcp).length) errs.push("tour.lcp matches no request (leave it out for a text LCP)");
if (tour.lcp && sum.lcpElementUrl && !/^blob:/.test(sum.lcpElementUrl)) {
  // File names only, with <masked> (URL masking, in either URL) matching anything.
  const file = (x) => (x || "").split("?")[0].split("/").pop();
  const pat = (f) => new RegExp(`^${f.split("<masked>").map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
  const same = (x, y) => pat(file(x)).test(file(y)) || pat(file(y)).test(file(x));
  const u = reqs[hits(tour.lcp)[0]];
  if (u && !same(u.urlPath, sum.lcpElementUrl)) errs.push(`tour.lcp matches ${u.urlPath}, but the load's LCP element is ${sum.lcpElementUrl}`);
}
(tour.beats || []).forEach((b, i) => {
  const at = `beat ${i + 1} (${b.chapter || b.kind})`;
  if (!KINDS.includes(b.kind)) errs.push(`${at}: kind must be one of ${KINDS.join(", ")}`);
  if (!(b.dur > 0)) errs.push(`${at}: dur must be seconds > 0`);
  const rows = b.where ? hits(b.where) : [];
  if (b.where && !rows.length) errs.push(`${at}: where ${JSON.stringify(b.where)} matches no request`);
  if (b.callout?.where) {
    const c = hits(b.callout.where);
    if (!c.length) errs.push(`${at}: callout.where matches no request`);
    // The camera fits about 25 rows; a callout on a row outside the shot points at the frame edge.
    else if (!c.every((x) => rows.includes(x)) || (!b.isolate && rows.length > 25)) errs.push(`${at}: callout.where must be one of the beat's own rows, and the beat must show ≤ 25 rows or be isolate`);
  }
  if (b.stat && b.stat.value == null) errs.push(`${at}: stat.value missing`);
  if (b.kind === "whatif") {
    const m = b.model || {};
    if (!b.id || ids.has(b.id)) errs.push(`${at}: a whatif beat needs a unique id`);
    if (b.from && !ids.has(b.from)) errs.push(`${at}: from "${b.from}" is not an earlier scenario`);
    const bad = Object.keys(m).filter((k) => !MODEL_KEYS.includes(k));
    if (bad.length) errs.push(`${at}: unknown model keys ${bad.join(", ")} (use ${MODEL_KEYS.join(", ")})`);
    if (!Object.keys(m).length) errs.push(`${at}: model is empty`);
    if (["start", "stall", "firstByte", "recv"].some((k) => m[k] != null) && !tour.lcp) errs.push(`${at}: start/stall/firstByte/recv edit the LCP request; set tour.lcp, or use edits[] for other rows`);
    for (const e of m.edits || []) if (!e.where || !hits(e.where).length) errs.push(`${at}: edits[].where ${JSON.stringify(e.where)} matches no request`);
    for (const e of [m, ...(m.edits || [])]) if (e.recv != null && !(e.recv > 0 && e.recv <= 1)) errs.push(`${at}: recv is a factor in (0, 1]`);
    if (m.htmlRatio != null && !(m.htmlRatio > 1)) errs.push(`${at}: htmlRatio must be > 1`);
    if (!b.note) errs.push(`${at}: a whatif beat needs a note stating the model's assumptions`);
    ids.add(b.id);
  }
  for (const c of b.combos || []) {
    if (!c.id || ids.has(c.id) || !c.of?.every((x) => ids.has(x))) errs.push(`${at}: combo ${c.id} needs a new id and earlier scenarios in of`);
    ids.add(c.id);
  }
  if (b.kind === "compare" && !(b.scenarios?.length >= 2 && b.scenarios.every((x) => ids.has(x)))) errs.push(`${at}: scenarios must list today and earlier whatif/combo ids`);
  // Unknown token names or ids would print as literal {braces} in the video.
  for (const [, name, ref] of JSON.stringify(b).matchAll(/\{(\w+)(?::(\w+))?\}/g)) {
    if (!TOKENS.includes(name)) errs.push(`${at}: unknown token {${name}}`);
    else if (ref && !ids.has(ref)) errs.push(`${at}: {${name}:${ref}} names no earlier scenario`);
    else if (!ref && ["est", "saved", "savedPct"].includes(name) && b.kind !== "whatif") errs.push(`${at}: {${name}} outside a whatif beat needs :id`);
  }
});
const total = (tour.beats || []).reduce((s, b) => s + (b.dur || 0), 0);
if (total < 25 || total > 90) errs.push(`tour runs ${total}s; keep it 25–90s`);
if (errs.length) die("Fix these, then rebuild:\n  " + errs.join("\n  "), 3);

const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const json = (v) => JSON.stringify(v).replace(/<\/script>/gi, "<\\/script>").replace(/<!--/g, "<\\!--");
const html = fs.readFileSync(path.join(HERE, "..", "assets", "tour.html.tmpl"), "utf8")
  .split("{{PAGE_TITLE}}").join(esc(meta.page))
  .split("{{APPLICATION}}").join(esc(sum.frontendName || meta.frontend))
  .split("{{GENERATED_AT}}").join(new Date().toISOString().slice(0, 10))
  .split("{{TF_LABEL}}").join(esc(meta.timeframeLabel))
  .split("{{EXEC_SUMMARY}}").join(execHtml)
  .split("{{ANALYST_NOTES}}").join(notesHtml)
  .replace("{{DATA_JSON}}", () => json(data))
  .replace("{{TOUR_JSON}}", () => json(tour));
const left = html.match(/\{\{[A-Z_]+\}\}/g);
if (left) die(`unfilled placeholders: ${[...new Set(left)].join(", ")}`);
fs.writeFileSync(a.out, html);
console.log(`Wrote ${a.out} (${(html.length / 1024).toFixed(0)} KB, tour ${total}s)`);

if (a.check) {
  const CHROME = process.platform === "darwin"
    ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Chromium.app/Contents/MacOS/Chromium"]
    : process.platform === "win32"
      ? [`${process.env.PROGRAMFILES}\\Google\\Chrome\\Application\\chrome.exe`, `${process.env["PROGRAMFILES(X86)"]}\\Google\\Chrome\\Application\\chrome.exe`,
         `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`, `${process.env["PROGRAMFILES(X86)"]}\\Microsoft\\Edge\\Application\\msedge.exe`, `${process.env.PROGRAMFILES}\\Microsoft\\Edge\\Application\\msedge.exe`]
      : ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium", "/usr/bin/microsoft-edge"];
  const chrome = CHROME.find((p) => fs.existsSync(p));
  if (!chrome) die("--check needs Chrome, Edge or Chromium (run /tools:setup); the page itself is built.", 1);
  const url = pathToFileURL(path.resolve(a.out)).href + "#check";
  const p = spawnSync(chrome, ["--headless", "--disable-gpu", "--virtual-time-budget=5000", "--dump-dom", url], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const dom = p.stdout || "";
  const err = dom.match(/<pre id="tour-error">([\s\S]*?)<\/pre>/);
  if (err) die(`The tour script threw: ${err[1]}`, 1);
  const m = dom.match(/<script type="application\/json" id="tour-check">([\s\S]*?)<\/script>/);
  if (!m) die("The tour script did not finish in headless Chrome; open the page and check the console.", 1);
  const c = JSON.parse(m[1]);
  const fmt = (v) => (v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${v} ms`);
  console.log(`Metric: ${c.target ? `${c.target} (tour.target)` : "LCP"} today ${fmt(c.base)} · first-paint floor ${fmt(c.floor)} · ${rbKnown ? `last render-blocking file ends ${fmt(c.rbEnd)}` : "render-blocking status not reported"} · unexplained render gap ${fmt(c.resid)}`);
  if (c.scenarios.length <= 1) console.log("  No opportunities modelled.");
  for (const s of c.scenarios.filter((s) => s.id !== "today")) {
    const flag = s.saved <= 0 ? "  ← saves nothing: drop it or change the model" : s.saved > 0.7 * c.base ? "  ← over 70% saved: check the model" : "";
    console.log(`  ${s.id}: ${s.label} ≈ ${fmt(s.est)} (saves ${fmt(s.saved)}, ${Math.round((s.saved / c.base) * 100)}%)${flag}`);
  }
}
