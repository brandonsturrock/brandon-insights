// The page tour's logic, shared by the CLI (run-queries.mjs, build-tour.mjs) and the Dynatrace Assist engine
// (dt-assist-toolkit/page-tour/pack.mjs bundles this file). Plain JavaScript: no node: modules and no I/O. Queries come in as
// q(file, params) → { ok, rows, error, scannedBytes }; a failed query is an error, never "0 rows".
export class TourError extends Error {
  constructor(message, code = 1) { super(message); this.code = code; }
}
const fail = (msg, code = 1) => { throw new TourError(msg, code); };
const must = (r, what) => (r.ok ? r.rows : fail(`${what}: FAILED ${r.error}`));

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
export const MIN_LOADS = 50;
const AGG = ["load-count", "cwv-percentiles", "ttfb-phases", "resources-agg", "thirdparty-agg", "longtasks-agg",
  "errors-agg", "browser-device", "lcp-parts", "lcp-elements", "exceptions-top"];
// Busy pages exceed Grail's join size or scan limit over 7 days; collect() retries over shorter windows.
export const TF_LABEL = { "now()-7d": "Last 7 days", "now()-1d": "Last 24 hours", "now()-2h": "Last 2 hours" };
// ponytail: scan per window relative to 2 hours, and the request aggregates' ~20× the baseline's, measured on one
// 3.7M-loads/week tenant (scans grow sub-linearly). A guess elsewhere; the fallback loop below catches misses.
const TF_SCALE = { "now()-7d": 53, "now()-1d": 8, "now()-2h": 1 };
const HEAVY = 20, SCAN_BUDGET = 400e9;
// The longest window whose heaviest query should stay well under Grail's 500 GB scan limit, from the 2-hour baseline's scan.
export function startTier(scan2h) {
  return Object.keys(TF_SCALE).find((tf) => !scan2h || scan2h * TF_SCALE[tf] * HEAVY < SCAN_BUDGET) ?? "now()-2h";
}
export const PARTIAL = /scan limit|execution was stopped after/i;
const TOO_BIG = /JOIN_RIGHT_TABLE_SIZE|right table.*(size|large)|scan limit/i;

export async function listFrontends(q) {
  return must(await q("fpa-frontends.dql", { timeframe: "now()-7d" }), "fpa-frontends").map((r) => `${r.hard_navs}\t${r["frontend.name"]}`);
}
export async function listPages(q, frontend) {
  const pages = must(await q("fpa-pages.dql", { timeframe: "now()-7d", frontend }), "fpa-pages").filter((r) => Number(r.hard_navs) >= MIN_LOADS);
  if (!pages.length) fail(`No page of ${frontend} has ${MIN_LOADS}+ hard navigations with an LCP in the last 7 days.`, 4);
  return pages.map((r) => `${r.hard_navs}\t${r["page.detected_name"]}`);
}
export async function listBrowsers(q, frontend, page) {
  return must(await q("tour-browsers.dql", { timeframe: "now()-7d", frontend, page }), "tour-browsers").map((r) => `${r.loads}\t${r["browser.name"]}`);
}

async function select(q, a, tf) {
  const P = { timeframe: tf, frontend: a.frontend, page: a.page };
  const b = await q("fpa-lcp-baseline.dql", P);
  if (!b.ok) return { error: b.error };
  const [base] = b.rows;
  const p75 = Math.round(Number(base?.p75_lcp)), loads = Number(base?.hard_navs) || 0;
  if (loads < MIN_LOADS) fail(`"${a.page}" has ${loads} hard navigations with an LCP in ${TF_LABEL[tf]}; at least ${MIN_LOADS} are needed for a p75 sample. Pick a busier page.`, 4);
  const browsers = must(await q("tour-browsers.dql", P), "tour-browsers");
  const top = browsers[0]?.["browser.name"];
  for (const [browser, min] of browserPlan(browsers, a.browser)) {
    let gapped = null;
    for (const w of [0.15, 0.25, 0.4]) {
      const r = await q("tour-select.dql", { ...P, browser, p75, low_bound: Math.round(p75 * (1 - w)), high_bound: Math.round(p75 * (1 + w)), min_major: min });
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
  fail(`No load within ±40% of the LCP p75 (${p75} ms) passed the sample filters (page summary, successful navigation with timings, not timed out). Browsers on this page: ${list}. Retry with another browser.`, 4);
}

// Picks one real load near the page's LCP p75 and runs every query the tour needs. log() gets the stage lines.
// a = { frontend, page, browser?, pick?, timeframe?, context? }. Returns the work: { meta, data: { <name>: envelope } }.
export async function collect(q, a, log) {
  const tiers = Object.keys(TF_LABEL), shorter = (tf) => log(`Timeframe: ${TF_LABEL[tf]} exceeds a query limit on this page; trying a shorter window.`);
  let first = a.timeframe;
  if (first && !tiers.includes(first)) fail(`timeframe must be one of ${tiers.join(", ")}`);
  if (!first) {
    const probe = await q("fpa-lcp-baseline.dql", { timeframe: "now()-2h", frontend: a.frontend, page: a.page });
    first = startTier(probe.scannedBytes);
    if (first !== tiers[0]) log(`Timeframe: ${TF_LABEL[tiers[0]]} would scan more than this frontend allows; starting with ${TF_LABEL[first]}.`);
  }
  let tf, sel, pick, results;
  for (tf of tiers.slice(tiers.indexOf(first))) {
    const last = tf === tiers.at(-1);
    sel = await select(q, a, tf);
    if (sel.error && TOO_BIG.test(sel.error) && !last) { shorter(tf); continue; }
    if (sel.error) fail(`tour-select: FAILED ${sel.error}`);
    pick = sel.rows[Number(a.pick ?? 0)] ?? fail(`pick ${a.pick}: only ${sel.rows.length} candidates`);
    const P = { timeframe: tf, frontend: a.frontend, page: a.page };
    const jobs = [
      ["instance-summary", "fpa-instance-summary.dql", { timeframe: tf, view_instance: pick["page_summary.view"] }],
      ["instance-action", "fpa-instance-action.dql", { timeframe: tf, ua_instance: pick["user_action.instance_id"] }],
      ["instance-exceptions", "fpa-instance-exceptions.dql", { timeframe: tf, ua_instance: pick["user_action.instance_id"] }],
      ["instance-requests", "tour-requests.dql", { timeframe: tf, session: pick["dt.rum.session.id"], ua_instance: pick["user_action.instance_id"], view_instance: pick["view.instance_id"] }],
      ...AGG.map((n) => [n, `fpa-${n}.dql`, P]),
      ["page-resources", "tour-page-resources.dql", P],
    ];
    results = await Promise.all(jobs.map(async ([name, file, params]) => [name, await q(file, params)]));
    const failed = results.filter(([, r]) => !r.ok);
    // The aggregates go shorter together, so every number on the page covers one window.
    if (failed.length && !last && failed.every(([, r]) => TOO_BIG.test(r.error))) { shorter(tf); continue; }
    if (failed.length) fail(failed.map(([name, r]) => `${name}: FAILED ${r.error}`).join("\n"));
    break;
  }
  const ua = pick["user_action.instance_id"], view = pick["view.instance_id"], session = pick["dt.rum.session.id"];
  log(`Baseline: LCP p75 ${sel.p75} ms over ${Number(sel.base.hard_navs).toLocaleString("en-US")} hard navigations (${TF_LABEL[tf]})`);
  log(`Browser: ${sel.browser} (${sel.note})`);
  log(`Instance: ${ua}: LCP ${Math.round(pick.lcp_ms)} ms, ${sel.browser} ${pick["browser.version"] ?? ""}, ${pick.lcp_kind} LCP, ${pick["user_action.complete_reason"]}, window ±${sel.w * 100}%`);
  if (Number(pick["requests.late"])) log(`Gap: no request was captured in the ${Math.round(pick["requests.gap_ms"])} ms after the document arrived (so did every candidate within ±40% of the p75). Files the page loaded then may be missing from the waterfall.`);
  const data = {};
  for (const [name, r] of results) {
    if (name === "instance-requests") {
      const attributed = r.rows.filter((x) => x["user_action.instance_id"]).length;
      rebase(r.rows);
      const extra = r.rows.length - attributed;
      log(`Requests: ${r.rows.length}${extra ? ` (${extra} found through the page view, not attributed to the action)` : ""}`);
    }
    data[name] = { ok: true, result: { kind: "records", records: r.rows } };
  }
  const empty = results.filter(([, r]) => !r.rows.length).map(([n]) => n);
  if (empty.length) log(`Empty: ${empty.join(", ")}`);
  log(`Timeframe: ${TF_LABEL[tf]}`);
  const meta = { context: a.context ?? null, frontend: a.frontend, page: a.page, timeframe: tf, timeframeLabel: TF_LABEL[tf], p75: sel.p75,
    browser: sel.browser, ua, view, summaryView: pick["page_summary.view"], session, candidates: sel.rows.length };
  return { meta, data };
}

// NAME (the Page's file and work name): lowercase <FRONTEND>-<PAGE>, a PAGE of "/" written "home".
export const tourName = (frontend, page) =>
  `${`${frontend}-${page === "/" ? "home" : page}`.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-+|-+$/g, "")}-page-tour`;

// The All loads tab: every resource across the page's loads (tour-page-resources.dql). Older work has none.
export function pageResources(records) {
  const TEXT = ["url.domain", "path", "performance.initiator_type", "provider", "protocols"];
  const rows = records.map((r) => ({
    ...Object.fromEntries(Object.entries(r).filter(([k]) => !TEXT.includes(k)).map(([k, v]) => [k, v == null ? null : Number(v)])),
    domain: r["url.domain"], path: r.path, type: r["performance.initiator_type"], provider: r.provider, protocols: r.protocols || [],
  }));
  // ponytail: the busiest row stands in for the page's load count (it is the document); load-count counts
  // hard navigations, which can include loads with no request captured.
  return { rows, total: Math.max(1, ...rows.map((r) => r.loads || 0)) };
}

// Facts about the sampled load that the waterfall listing, the rules and the check share.
function load(data) {
  const reqs = data.instance.requests, sum = data.instance.summary;
  const nav = reqs.find((q) => q.performanceInitiatorType === "navigation");
  const origin = nav ? nav.startAbsoluteMs : sum.performanceTimeOriginMs;
  // What this browser can't report reads as "nothing" in the data: say "not reported" instead.
  return { reqs, sum, nav, rel: (q) => q.startAbsoluteMs - origin, rbKnown: reqs.some((q) => q.renderBlockingStatus),
    ltKnown: CHROMIUM.test(sum.browserName || "") && Number(String(sum.browserVersion || "").split(".")[0]) >= 58 };
}

// The waterfall listing: every request of the sampled load, for writing tour.json.
export function waterfallText(data) {
  const { reqs, sum: s, nav, rel, rbKnown, ltKnown } = load(data);
  const ms = (ns) => (ns == null ? "" : Math.round(ns / 1e6));
  const out = [];
  out.push(`load: TTFB ${Math.round(s.ttfbMs)} FCP ${Math.round(s.fcpMs)} LCP ${Math.round(s.lcpMs)} · LCP element ${s.lcpElementType || "?"} ${s.lcpElementUrl || "(text)"} · ${s.browserName} ${s.browserVersion || ""} ${s.deviceType || ""}`);
  // The agent's "waiting" phase is the time before the document fetch starts (redirects, unload), not server time.
  out.push(`TTFB phases: before fetch (redirects, unload) ${Math.round(s.ttfbWaitingMs ?? 0)} dns ${Math.round(s.ttfbDnsMs ?? 0)} connect ${Math.round(s.ttfbConnectionMs ?? 0)} request (fetch start to first byte: the document's stall + wait) ${Math.round(s.ttfbRequestMs ?? 0)}`);
  out.push(`long tasks: ${(s.longTaskOccurrences || []).map((t) => `${Math.round(t.startMs)}+${Math.round(t.durationMs)}`).join(" ") || (ltKnown ? "none" : `not reported by ${s.browserName} ${s.browserVersion || ""}`.trim())}`);
  if (!rbKnown) out.push(`render-blocking status: not reported by ${s.browserName} ${s.browserVersion || ""}, so the RB column is empty and nothing can be modelled as unblocked`);
  if (nav) out.push(`document: ${nav.redirectEndNs > 0 ? `redirect ${ms(nav.redirectStartNs)}–${ms(nav.redirectEndNs)} ` : ""}responseEnd ${ms(nav.responseEndNs)} DCL ${ms(nav.domContentLoadedEventStartNs)} load ${ms(nav.loadEventStartNs)}`);
  out.push("columns: ms from navigation start; the document's dur runs to its load event end; conn = DNS+connect, stall = queued, wait = to first byte, recv = download; RB = render-blocking; decoded \"cache\" = served from the browser cache (transfer 0)");
  out.push("start\tdur\tconn\tstall\twait\trecv\ttype\tprov\tstatus\tRB\tproto\ttransfer\tdecoded\turl");
  for (const q of [...reqs].sort((x, y) => x.startAbsoluteMs - y.startAbsoluteMs)) {
    const d = (x, y) => (x != null && y != null ? ms(x - y) : "");
    out.push([Math.round(rel(q)), Math.round(q.durationMs), q.connectEndNs > 0 ? d(q.connectEndNs, q.domainLookupStartNs) : "",
      d(q.requestStartNs, Math.max(q.fetchStartNs ?? 0, q.connectEndNs ?? 0)), d(q.responseStartNs, q.requestStartNs), d(q.responseEndNs, q.responseStartNs),
      q.performanceInitiatorType, { first_party: "1p", third_party: "3p" }[q.urlProvider] || q.urlProvider || "", q.httpStatusCode ?? "",
      q.renderBlockingStatus === "blocking" ? "RB" : "", q.protocol || "", q.transferSize ?? "", q.deliveryType === "cache" ? "cache" : q.decodedBodySize ?? "",
      (q.hasFailed ? "FAILED " : "") + (q.urlDomain || "") + (q.urlPath || "")].join("\t"));
  }
  return out.join("\n");
}

const section = (md, key) => {
  const m = md.split(/^## /m).find((s) => s.toLowerCase().startsWith(key));
  return m ? m.slice(m.indexOf("\n") + 1).trim() : "";
};

// Checks the tour against the load it films: every `where` hits a request, every
// scenario and token names something that exists. Mirrors tourMatch() in the template.
function tourErrors(data, tour) {
  const { reqs, sum, rel } = load(data);
  const errs = [];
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
  return { errs, total };
}

// Fills the page template. tour may be the tour.json text or the parsed object. Exit 3 lists every rule broken.
export function buildPage({ tmpl, meta, data, md, tour, md2html, date }) {
  if (typeof tour === "string") try { tour = JSON.parse(tour); } catch (e) { fail(`tour.json: ${e.message}`, 3); }
  const execHtml = md2html(section(md, "executive summary")), notesHtml = md2html(section(md, "analyst notes"));
  const { errs, total } = tourErrors(data, tour);
  if (!execHtml) errs.unshift("findings.md: no ## Executive summary section");
  if (!notesHtml) errs.unshift("findings.md: no ## Analyst notes section");
  if (errs.length) fail("Fix these, then rebuild:\n  " + errs.join("\n  "), 3);
  const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const json = (v) => JSON.stringify(v).replace(/<\/script>/gi, "<\\/script>").replace(/<!--/g, "<\\!--");
  const html = tmpl
    .split("{{PAGE_TITLE}}").join(esc(meta.page))
    .split("{{APPLICATION}}").join(esc(data.instance.summary.frontendName || meta.frontend))
    .split("{{GENERATED_AT}}").join(date)
    .split("{{TF_LABEL}}").join(esc(meta.timeframeLabel))
    .split("{{EXEC_SUMMARY}}").join(execHtml)
    .split("{{ANALYST_NOTES}}").join(notesHtml)
    .replace("{{DATA_JSON}}", () => json(data))
    .replace("{{TOUR_JSON}}", () => json(tour));
  const left = html.match(/\{\{[A-Z_]+\}\}/g);
  if (left) fail(`unfilled placeholders: ${[...new Set(left)].join(", ")}`);
  return { html, total };
}

// The check: the page's own script runs against a do-nothing DOM, so the estimates are the ones the page shows,
// with no browser. run(globals) executes the script with these globals (node:vm in the CLI, a plain function in the
// engine) and must throw what the script throws. Returns the report lines.
// ponytail: catches errors in the model and the tour logic, not ones only a real DOM would raise.
export function checkTour(data, run) {
  const stub = () => {
    const own = {};
    return new Proxy(function () {}, {
      get: (_, k) => (k in own ? own[k] : k === Symbol.toPrimitive ? () => 0 : k === Symbol.iterator ? function* () {} : k === "then" ? undefined : stub()),
      set: (_, k, v) => ((own[k] = v), true),
      apply: () => stub(), construct: () => stub(),
    });
  };
  let out = null;
  const document = stub();
  document.body = stub();
  document.body.appendChild = (n) => { if (n.id === "tour-check") out = n.textContent; };
  const g = { document, location: { hash: "#check", search: "" }, navigator: stub(), ResizeObserver: stub(),
    addEventListener() {}, removeEventListener() {}, requestAnimationFrame: () => 0, cancelAnimationFrame() {}, getComputedStyle: () => stub(),
    matchMedia: () => stub(), scrollTo() {}, innerWidth: 1400, innerHeight: 900, scrollY: 0, setTimeout: () => 0, clearTimeout() {} };
  g.window = g.self = g;
  try { run(g); } catch (e) { fail(`The tour script threw: ${e.message}`); }
  if (!out) fail("The tour script did not finish; open the page and check the console.");
  const c = JSON.parse(out), { rbKnown } = load(data);
  const fmt = (v) => (v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${v} ms`);
  const lines = [`Metric: ${c.target ? `${c.target} (tour.target)` : "LCP"} today ${fmt(c.base)} · first-paint floor ${fmt(c.floor)} · ${rbKnown ? `last render-blocking file ends ${fmt(c.rbEnd)}` : "render-blocking status not reported"} · unexplained render gap ${fmt(c.resid)}`];
  if (c.scenarios.length <= 1) lines.push("  No opportunities modelled.");
  for (const s of c.scenarios.filter((s) => s.id !== "today")) {
    const flag = s.saved <= 0 ? "  ← saves nothing: drop it or change the model" : s.saved > 0.7 * c.base ? "  ← over 70% saved: check the model" : "";
    lines.push(`  ${s.id}: ${s.label} ≈ ${fmt(s.est)} (saves ${fmt(s.saved)}, ${Math.round((s.saved / c.base) * 100)}%)${flag}`);
  }
  return lines;
}
