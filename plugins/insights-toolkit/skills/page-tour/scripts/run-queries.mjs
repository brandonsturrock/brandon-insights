#!/usr/bin/env node
// Picks one real page load near the page's LCP p75 and runs every query the tour
// needs through dtctl (no shell, no /tmp).
//   node run-queries.mjs --list-frontends [--context <ctx>]
//   node run-queries.mjs --list-pages --frontend <name> [--context <ctx>]        pages with ≥ MIN_LOADS hard navigations
//   node run-queries.mjs --list-browsers --frontend <name> --page <page> [--context <ctx>]
//   node run-queries.mjs --frontend <name> --page <page> --out <dir> [--context <ctx>] [--browser <name>] [--pick 0|1|2]
// Writes <out>/data/*.json (the full-page-analysis files) and <out>/meta.json.
// Exit 1: a query failed. Exit 2: dtctl missing. Exit 4: too few loads, or no load matched (the message says which).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const Q = path.join(HERE, "..", "references", "queries");

export function resolveDtctl(env = process.env, platform = process.platform, exists = fs.existsSync) {
  const p = platform === "win32" ? path.win32 : path.posix;
  for (const dir of (env.PATH || "").split(p.delimiter).filter(Boolean)) {
    if (exists(p.join(dir, "dtctl")) || exists(p.join(dir, "dtctl.exe"))) return "dtctl";
  }
  const fallbacks = platform === "win32"
    ? (env.LOCALAPPDATA ? [path.win32.join(env.LOCALAPPDATA, "dtctl", "dtctl.exe")] : [])
    : [path.join(os.homedir(), ".local/bin/dtctl"), "/usr/local/bin/dtctl", "/opt/homebrew/bin/dtctl"];
  return fallbacks.find((f) => exists(f)) ?? null;
}

let DTCTL = null, CONTEXT = null;
function exec(args) {
  return new Promise((resolve) => {
    let stdout = "", stderr = "";
    const child = spawn(DTCTL, args, { stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e) => resolve({ stdout, stderr: e.message }));
    child.on("close", () => resolve({ stdout, stderr }));
  });
}

// One query → { ok, rows, env, error }. A failed query is an error, never "0 rows":
// the old pipeline read a refused join as "no instance found".
const PARTIAL = /scan limit|execution was stopped after/i;
export function parseEnvelope(stdout, stderr = "") {
  let env = null;
  try { env = JSON.parse(stdout.split("\n").find((l) => l.startsWith("{")) || ""); } catch { /* below */ }
  if (env?.ok === true && env.result?.kind === "records") {
    const partial = (env.context?.warnings ?? []).find((w) => PARTIAL.test(w));
    if (partial) return { ok: false, rows: [], error: `PARTIAL result (scan limit reached): ${partial}` };
    // --agent moves columns identical in every row into result.constant.
    const rows = (env.result.records ?? []).map((r) => ({ ...(env.result.constant || {}), ...r }));
    return { ok: true, rows, env };
  }
  return { ok: false, rows: [], error: env?.error?.message ?? (stderr.split("\n")[0].trim() || "unparseable dtctl output (dtctl too old? run the setup skill)") };
}
async function query(file, params) {
  const set = Object.entries(params).flatMap(([k, v]) => ["--set", `${k}=${v}`]);
  const { stdout, stderr } = await exec(["query", "-f", path.join(Q, file), ...set, "-o", "json", "--agent", "--spill=never", ...(CONTEXT ? ["--context", CONTEXT] : [])]);
  return parseEnvelope(stdout, stderr);
}
const die = (msg, code = 1) => { console.error(msg); process.exit(code); };
const must = (r, what) => (r.ok ? r.rows : die(`${what}: FAILED ${r.error}`));

// Chromium 107+ reports renderBlockingStatus and long tasks; Safari and Firefox don't.
// Chromium 107+ reports renderBlockingStatus; Chromium 58+ long tasks; Safari, Firefox and IE neither.
// Opera before 15 is Presto, which every floor here excludes.
export const CHROMIUM = /chrome|edge|opera|samsung|webview|brave|chromium|yandex|vivaldi/i;
// The order to try browsers in: each Chromium browser with full data, then with long tasks only, then any
// Chromium version (old or synthetic user agents), then the top browser whatever it reports. A forced browser is tried alone.
export function browserPlan(rows, forced) {
  if (forced) return CHROMIUM.test(forced) ? [[forced, 107], [forced, 58]] : [[forced, 0]];
  const names = rows.map((r) => r["browser.name"]).filter(Boolean), chromium = names.filter((n) => CHROMIUM.test(n));
  const plan = [107, 58, 15].flatMap((min) => chromium.map((n) => [n, min]));
  if (names[0] && !CHROMIUM.test(names[0])) plan.push([names[0], 0]);
  return plan;
}
export function browserNote(top, browser, min) {
  const parts = [];
  if (browser !== top) parts.push(CHROMIUM.test(top) ? `no ${top} load matched` : `${top} is the top browser but reports no render-blocking status or long tasks`);
  if (min === 58) parts.push("no Chromium 107+ load matched, so this sample has no render-blocking status");
  if (min === 15) parts.push(`no Chromium 58+ load matched, so this sample has no render-blocking status or long tasks`);
  if (min === 0 && !CHROMIUM.test(browser)) parts.push("no Chromium load matched, so this sample has no render-blocking status or long tasks");
  return parts.join("; ") || "top browser; reports render-blocking status and long tasks";
}

// Unattributed requests carry an absolute start_time offset by a few hundred ms;
// performance.start_time (ns from the navigation start) does not. Rebase every row on it.
export function rebase(rows) {
  const nav = rows.find((r) => r["performance.initiator_type"] === "navigation");
  if (!nav || !nav.start_time) return 0;
  const t0 = Date.parse(nav.start_time.replace(/(\.\d{3})\d*/, "$1")) - Number(nav["performance.start_time"] || 0) / 1e6;
  const iso = (ms) => {
    const w = Math.floor(ms), us = Math.min(999, Math.round((ms - w) * 1000));
    return new Date(w).toISOString().replace("Z", String(us).padStart(3, "0") + "000Z");
  };
  let n = 0;
  for (const r of rows) {
    if (r["performance.start_time"] == null || r.duration == null) continue;
    const s = t0 + Number(r["performance.start_time"]) / 1e6;
    r.start_time = iso(s); r.end_time = iso(s + Number(r.duration) / 1e6); n++;
  }
  rows.sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time));
  return n;
}

// Fewer loads than this can't give a meaningful p75 or a representative sample.
const MIN_LOADS = 50;
const AGG = ["load-count", "cwv-percentiles", "ttfb-phases", "resources-agg", "thirdparty-agg", "longtasks-agg",
  "errors-agg", "browser-device", "lcp-parts", "lcp-elements", "exceptions-top"];
// Busy pages exceed Grail's join size or scan limit over 7 days; select() retries over shorter windows.
const TF_LABEL = { "now()-7d": "Last 7 days", "now()-1d": "Last 24 hours", "now()-2h": "Last 2 hours" };
// ponytail: scan per window relative to 2 hours, and the request aggregates' ~20× the baseline's, measured on one
// 3.7M-loads/week tenant (scans grow sub-linearly). A guess elsewhere; the fallback loop below catches misses.
const TF_SCALE = { "now()-7d": 53, "now()-1d": 8, "now()-2h": 1 };
const HEAVY = 20, SCAN_BUDGET = 400e9;
// The longest window whose heaviest query should stay well under Grail's 500 GB scan limit, from the 2-hour baseline's scan.
export function startTier(scan2h) {
  return Object.keys(TF_SCALE).find((tf) => !scan2h || scan2h * TF_SCALE[tf] * HEAVY < SCAN_BUDGET) ?? "now()-2h";
}
const TOO_BIG = /JOIN_RIGHT_TABLE_SIZE|right table.*(size|large)|scan limit/i;

async function select(a, tf) {
  const P = { timeframe: tf, frontend: a.frontend, page: a.page };
  const b = await query("fpa-lcp-baseline.dql", P);
  if (!b.ok) return { error: b.error };
  const [base] = b.rows;
  const p75 = Math.round(Number(base?.p75_lcp)), loads = Number(base?.hard_navs) || 0;
  if (loads < MIN_LOADS) die(`"${a.page}" has ${loads} hard navigations with an LCP in ${TF_LABEL[tf]}; at least ${MIN_LOADS} are needed for a p75 sample. Pick a busier page.`, 4);
  const browsers = must(await query("tour-browsers.dql", P), "tour-browsers");
  const top = browsers[0]?.["browser.name"];
  for (const [browser, min] of browserPlan(browsers, a.browser)) {
    let gapped = null;
    for (const w of [0.15, 0.25, 0.4]) {
      const r = await query("tour-select.dql", { ...P, browser, p75, low_bound: Math.round(p75 * (1 - w)), high_bound: Math.round(p75 * (1 + w)), min_major: min });
      if (!r.ok) return { error: r.error };
      if (!r.rows.length) continue;
      const found = { base, p75, browser, note: a.browser ? "as requested" : browserNote(top, browser, min), w, rows: r.rows };
      // A wider window is better than a waterfall with a hole in it (see requests.late in tour-select.dql).
      if (!Number(r.rows[0]["requests.late"])) return found;
      gapped ??= found;
    }
    if (gapped) return gapped;
  }
  // Each candidate must also have a page summary, a request, a successful navigation with real timings,
  // not be a timeout, and (Chromium) be version 107+. The query can't say which of these removed them.
  const list = browsers.map((r) => `${r["browser.name"]} (${r.loads})`).join(", ");
  die(`No load within ±40% of the LCP p75 (${p75} ms) passed the sample filters (page summary, successful navigation with timings, not timed out). Browsers on this page: ${list}. Retry with --browser '<name>'.`, 4);
}

async function main() {
  const { values: a } = parseArgs({ options: {
    "list-frontends": { type: "boolean" }, "list-pages": { type: "boolean" }, "list-browsers": { type: "boolean" }, help: { type: "boolean" }, frontend: { type: "string" }, page: { type: "string" },
    out: { type: "string" }, context: { type: "string" }, browser: { type: "string" }, pick: { type: "string", default: "0" } } });
  if (a.help) { console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 10).join("\n")); return; }
  DTCTL = resolveDtctl();
  if (!DTCTL) die("dtctl not found: run the setup skill (/tools:setup), then restart Claude Code", 2);
  CONTEXT = a.context || null;

  if (a["list-frontends"]) {
    for (const r of must(await query("fpa-frontends.dql", { timeframe: "now()-7d" }), "fpa-frontends")) console.log(`${r.hard_navs}\t${r["frontend.name"]}`);
    return;
  }
  if (!a.frontend) die("missing --frontend");
  if (a["list-pages"]) {
    const pages = must(await query("fpa-pages.dql", { timeframe: "now()-7d", frontend: a.frontend }), "fpa-pages").filter((r) => Number(r.hard_navs) >= MIN_LOADS);
    if (!pages.length) die(`No page of ${a.frontend} has ${MIN_LOADS}+ hard navigations with an LCP in the last 7 days.`, 4);
    for (const r of pages) console.log(`${r.hard_navs}\t${r["page.detected_name"]}`);
    return;
  }
  if (!a.page) die("missing --page");
  if (a["list-browsers"]) {
    for (const r of must(await query("tour-browsers.dql", { timeframe: "now()-7d", frontend: a.frontend, page: a.page }), "tour-browsers")) console.log(`${r.loads}\t${r["browser.name"]}`);
    return;
  }
  if (!a.out) die("missing --out");

  const tiers = Object.keys(TF_LABEL), shorter = (tf) => console.log(`Timeframe: ${TF_LABEL[tf]} exceeds a query limit on this page; trying a shorter window.`);
  const probe = await query("fpa-lcp-baseline.dql", { timeframe: "now()-2h", frontend: a.frontend, page: a.page });
  const first = startTier(probe.env?.metadata?.scannedBytes);
  if (first !== tiers[0]) console.log(`Timeframe: ${TF_LABEL[tiers[0]]} would scan more than this frontend allows; starting with ${TF_LABEL[first]}.`);
  let tf, sel, pick, results;
  for (tf of tiers.slice(tiers.indexOf(first))) {
    const last = tf === tiers.at(-1);
    sel = await select(a, tf);
    if (sel.error && TOO_BIG.test(sel.error) && !last) { shorter(tf); continue; }
    if (sel.error) die(`tour-select: FAILED ${sel.error}`);
    pick = sel.rows[Number(a.pick)] ?? die(`--pick ${a.pick}: only ${sel.rows.length} candidates`);
    const P = { timeframe: tf, frontend: a.frontend, page: a.page };
    const jobs = [
      ["instance-summary", "fpa-instance-summary.dql", { timeframe: tf, view_instance: pick["page_summary.view"] }],
      ["instance-action", "fpa-instance-action.dql", { timeframe: tf, ua_instance: pick["user_action.instance_id"] }],
      ["instance-exceptions", "fpa-instance-exceptions.dql", { timeframe: tf, ua_instance: pick["user_action.instance_id"] }],
      ["instance-requests", "tour-requests.dql", { timeframe: tf, session: pick["dt.rum.session.id"], ua_instance: pick["user_action.instance_id"], view_instance: pick["view.instance_id"] }],
      ...AGG.map((n) => [n, `fpa-${n}.dql`, P]),
    ];
    results = await Promise.all(jobs.map(async ([name, file, params]) => [name, await query(file, params)]));
    const failed = results.filter(([, r]) => !r.ok);
    // The aggregates go shorter together, so every number on the page covers one window.
    if (failed.length && !last && failed.every(([, r]) => TOO_BIG.test(r.error))) { shorter(tf); continue; }
    for (const [name, r] of failed) console.log(`${name}: FAILED ${r.error}`);
    if (failed.length) process.exit(1);
    break;
  }
  const ua = pick["user_action.instance_id"], view = pick["view.instance_id"], session = pick["dt.rum.session.id"];
  const summaryView = pick["page_summary.view"];
  console.log(`Baseline: LCP p75 ${sel.p75} ms over ${Number(sel.base.hard_navs).toLocaleString("en-US")} hard navigations (${TF_LABEL[tf]})`);
  console.log(`Browser: ${sel.browser} (${sel.note})`);
  console.log(`Instance: ${ua}: LCP ${Math.round(pick.lcp_ms)} ms, ${sel.browser} ${pick["browser.version"] ?? ""}, ${pick.lcp_kind} LCP, ${pick["user_action.complete_reason"]}, window ±${sel.w * 100}%`);
  if (Number(pick["requests.late"])) console.log(`Gap: no request was captured in the ${Math.round(pick["requests.gap_ms"])} ms after the document arrived (so did every candidate within ±40% of the p75). Files the page loaded then may be missing from the waterfall.`);

  const dataDir = path.join(a.out, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  for (const [name, r] of results) {
    if (name === "instance-requests") {
      const attributed = r.rows.filter((x) => x["user_action.instance_id"]).length;
      rebase(r.rows);
      const extra = r.rows.length - attributed;
      console.log(`Requests: ${r.rows.length}${extra ? ` (${extra} found through the page view, not attributed to the action)` : ""}`);
    }
    fs.writeFileSync(path.join(dataDir, `${name}.json`), JSON.stringify({ ok: true, result: { kind: "records", records: r.rows } }));
  }
  const empty = results.filter(([, r]) => !r.rows.length).map(([n]) => n);
  if (empty.length) console.log(`Empty: ${empty.join(", ")}`);
  fs.writeFileSync(path.join(a.out, "meta.json"), JSON.stringify({ context: CONTEXT, frontend: a.frontend, page: a.page, timeframe: tf,
    timeframeLabel: TF_LABEL[tf], p75: sel.p75, browser: sel.browser, ua, view, summaryView, session, candidates: sel.rows.length }, null, 1));
  console.log(`Timeframe: ${TF_LABEL[tf]}`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
