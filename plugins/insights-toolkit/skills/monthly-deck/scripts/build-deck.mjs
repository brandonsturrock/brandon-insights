#!/usr/bin/env node
// build-deck.mjs: monthly deck. dtctl query JSON + findings.md -> one self-contained Dynatrace Pages slide deck.
//   node build-deck.mjs --data <dir> --print-tables
//   node build-deck.mjs --data <dir> --findings <findings.md> --frontend NAME --environment CTX --out <deck.html> [--style strato|brand]
// Exit 3: the findings break a slide rule (each problem is printed). Fix findings.md and rerun.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as K from "./deck-kit.mjs";
import { buildCurrentMonthData, renderTables } from "./data.mjs";

const SKILL_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// Fixed slots. Word caps are what fits the slide at full type size; the build refuses anything bigger.
export const SPEC = [
  { key: "traffic", heading: "Traffic", headline: true, maxBullets: 3, maxWords: 70 },
  { key: "cwv", heading: "Core Web Vitals", headline: true, maxBullets: 3, maxWords: 70 },
  { key: "pages", heading: "Top Pages", headline: true, maxBullets: 3, maxWords: 70 },
  { key: "errors", heading: "Errors", headline: true, maxBullets: 3, maxWords: 70 },
  { key: "next", heading: "Next Steps", headline: false, maxBullets: 3, maxWordsEach: 30 },
];
const SLIDE = { traffic: 3, cwv: 4, pages: 5, errors: 6, topErrors: 7, next: 8, method: 9 };
const W = 1128; // chart width inside a main-column card

export function buildDeck({ data: d, findings: f, frontend, environment, generatedAt, sampling = "", style = "strato" }) {
  const ctx = { crumb: "Business Insights · Monthly Review", period: d.monthLabel, frontend };
  const mom = d.monthOverMonth;
  const vs = mom ? `vs ${mom.prevMonthLabel.split(" ")[0]}` : "";
  const momChange = (name) => { const r = mom?.rows.find((x) => x[0] === name); return r ? K.pctChange(r[2], r[1]) : null; };
  const p75 = { lcp: d.cmCwvDistribution.lcp.p75, inp: d.cmCwvDistribution.inp.p75, cls: d.cmCwvDistribution.cls.p75 };
  const devices = [["Desktop", "desktop", "s1"], ["Mobile", "mobile", "s2"]];
  const deviceSeries = (by) => devices.filter(([, k]) => by[k]).map(([name, k, cls]) => ({ name, values: by[k], cls }));
  const thresholds = (m) => [{ v: K.THRESHOLDS[m][0], cls: "r-good", label: "good" }, { v: K.THRESHOLDS[m][1], cls: "r-poor", label: "poor" }];
  const dayLabels = d.cmDailyDevice.labels.map((day) => `${d.monthLabel.split(" ")[0].slice(0, 3)} ${day}`);

  const kpi = (label, value, foot) => `<div class="kpi"><div class="kpi-l">${label}</div><div class="kpi-v">${value}</div><div class="kpi-f">${foot}</div></div>`;
  const metricKpi = (m) => `<div class="kpi m r-${K.rate(m, p75[m])}"><div class="kpi-l">${K.METRIC[m].short}<span>${K.METRIC[m].plain}</span></div><div class="kpi-v">${K.fmtMetric(m, p75[m])}</div><div class="kpi-f">${K.ratingChip(m, p75[m])}${K.delta(momChange(`${K.METRIC[m].short} p75`), { lowerIsBetter: true, vs })}</div></div>`;

  const title = `<section class="slide s-title" aria-label="Title">
  <div class="t-logo">${K.LOGO}</div>
  <div class="t-main"><div class="t-kind">Monthly Digital Experience Review</div><h1 class="t-name">${K.esc(frontend)}</h1><div class="t-period">${K.esc(d.monthLabel)}</div></div>
  <div class="t-art" aria-hidden="true">${K.lineChart({ w: 1920, h: 300, labels: dayLabels, series: deviceSeries(d.cmDailyDevice).slice(0, 1), fmt: K.fmtN, area: true, mini: true })}</div>
  <div class="t-meta"><span>Real User Monitoring · ${K.esc(environment)}</span><span>Prepared by Dynatrace Business Insights</span><span>Generated ${K.esc(generatedAt)}</span></div>
</section>`;

  const story = [["traffic", "Traffic"], ["cwv", "Core Web Vitals"], ["pages", "Top pages"], ["errors", "Errors"]];
  const summary = K.contentSlide({
    label: "Executive summary", n: 2, kicker: "Executive summary", cls: "s-summary",
    headline: `${K.esc(d.monthLabel.split(" ")[0])} at a glance`,
    body: `<div class="kpis">${kpi("Sessions", d.kpis[0].value, K.delta(d.kpis[0].change, { vs }))}${kpi("Page loads", d.kpis[1].value, K.delta(d.kpis[1].change, { vs }))}${metricKpi("lcp")}${metricKpi("inp")}${metricKpi("cls")}</div>
  <ol class="story">${story.map(([k, name]) => `<li><button class="story-i" data-go="${SLIDE[k]}"><span class="story-k">${name}</span><span class="story-h">${f[k].headline}</span><span class="story-go" aria-hidden="true">→</span></button></li>`).join("")}</ol>`,
  }, ctx);

  const sessionSeries = deviceSeries(d.cmDailyDevice);
  const totalSessions = d.deviceCompareRows.reduce((t, r) => t + (Number(r.sessions) || 0), 0);
  const traffic = K.contentSlide({
    label: "Traffic", n: SLIDE.traffic, kicker: "Traffic", headline: f.traffic.headline,
    body: `<div class="main">
    <div class="card"><div class="card-h"><h3>Daily sessions</h3>${K.legend(sessionSeries.map((s) => [s.name, s.cls]))}</div>${K.lineChart({ w: W, h: 340, labels: dayLabels, series: sessionSeries, fmt: K.fmtN, axisFmt: K.fmtCompact, area: sessionSeries.length === 1, label: "Daily sessions by device" })}</div>
    <div class="card"><div class="card-h"><h3>By device</h3></div><table class="tbl"><thead><tr><th>Device</th><th class="n">Sessions</th><th class="n">Share</th><th class="n">Page loads</th><th class="n">LCP</th><th class="n">INP</th><th class="n">CLS</th></tr></thead><tbody>${d.deviceCompareRows.map((r) => `<tr><td>${K.esc(r.deviceType)}</td><td class="n">${K.fmtN(r.sessions)}</td><td class="n">${totalSessions ? K.fmtPct((100 * r.sessions) / totalSessions) : K.NA}</td><td class="n">${K.fmtN(r.pageLoads)}</td><td class="n">${K.valueChip("lcp", r.lcpP75)}</td><td class="n">${K.valueChip("inp", r.inpP75)}</td><td class="n">${K.valueChip("cls", r.clsP75)}</td></tr>`).join("")}</tbody></table></div>
  </div>${K.notes(f.traffic)}`,
  }, ctx);

  const cwvRow = (m) => {
    const series = deviceSeries(d.cmDailyCwv[m]);
    return `<div class="card mrow r-${K.rate(m, p75[m])}">
      <div class="mrow-i"><div class="mrow-k">${K.METRIC[m].short} <span>${K.METRIC[m].name}</span></div><div class="mrow-p">${K.METRIC[m].plain}</div><div class="mrow-v">${K.fmtMetric(m, p75[m])}</div><div class="mrow-f">${K.ratingChip(m, p75[m])}${K.delta(momChange(`${K.METRIC[m].short} p75`), { lowerIsBetter: true, vs })}</div></div>
      <div class="mrow-t"><div class="mini-h">Share of page loads</div>${K.tierBar(d.cmCwvTier[m])}</div>
      <div class="mrow-c"><div class="mini-h">Daily p75${series.length > 1 ? K.legend(series.map((s) => [s.name, s.cls])) : ""}</div>${K.lineChart({ w: 460, h: 140, labels: dayLabels, series, fmt: (v) => K.fmtMetric(m, v), axisFmt: m === "cls" ? (v) => v.toFixed(2) : K.axisMs, thresholds: thresholds(m), label: `Daily ${K.METRIC[m].short} p75` })}</div>
    </div>`;
  };
  const cwv = K.contentSlide({
    label: "Core Web Vitals", n: SLIDE.cwv, kicker: "Core Web Vitals", headline: f.cwv.headline,
    body: `<div class="main">${cwvRow("lcp")}${cwvRow("inp")}${cwvRow("cls")}</div>${K.notes(f.cwv)}`,
  }, ctx);

  const perLoad = (v) => (v == null ? K.NA : Number(v).toFixed(2));
  const maxVisits = Math.max(0, ...d.topPagesRows.map((r) => r.count));
  const pages = K.contentSlide({
    label: "Top pages", n: SLIDE.pages, kicker: "Top pages", headline: f.pages.headline,
    body: `<div class="main"><div class="card"><div class="card-h"><h3>Busiest pages</h3><span class="card-note">p75 per page · errors per page load</span></div>
    <table class="tbl pages"><thead><tr><th>Page</th><th>Visits</th><th class="n">LCP</th><th class="n">INP</th><th class="n">CLS</th><th class="n">Req. errors</th><th class="n">JS errors</th></tr></thead><tbody>${d.topPagesRows.slice(0, 10).map((r) => `<tr><td class="clip" title="${K.esc(r.name)}"><code>${K.esc(r.name)}</code></td>${K.barCell(r.count, maxVisits)}<td class="n">${K.valueChip("lcp", r.lcp)}</td><td class="n">${K.valueChip("inp", r.inp)}</td><td class="n">${K.valueChip("cls", r.cls)}</td><td class="n">${perLoad(r.requestErrors)}</td><td class="n">${perLoad(r.exceptions)}</td></tr>`).join("") || `<tr><td colspan="7" class="empty">No page loads recorded.</td></tr>`}</tbody></table></div></div>${K.notes(f.pages)}`,
  }, ctx);

  const er = d.cmErrorRates, ec = d.cmErrorCounts;
  const rateSeries = [{ name: "Request error", values: er.reqErrorRate, cls: "s3" }, { name: "JS error", values: er.jsErrorRate, cls: "s4" }];
  const countSeries = Object.entries(ec.byType).map(([name, values]) => ({ name: name === "JS Error" ? "JS error" : "Request error", values, cls: name === "JS Error" ? "s4" : "s3" })).reverse();
  const errors = K.contentSlide({
    label: "Error trends", n: SLIDE.errors, kicker: "Errors", headline: f.errors.headline,
    body: `<div class="main">
    <div class="card"><div class="card-h"><h3>Sessions with an error</h3>${K.legend(rateSeries.map((s) => [s.name, s.cls]))}</div>${K.lineChart({ w: W, h: 230, labels: dayLabels, series: rateSeries, fmt: (v) => K.fmtPct(v, 2), axisFmt: (v) => `${+v.toFixed(1)}%`, label: "Share of sessions with an error, per day" })}</div>
    <div class="card"><div class="card-h"><h3>Error events per day</h3>${K.legend(countSeries.map((s) => [s.name, s.cls, "box"]))}</div>${K.barChart({ w: W, h: 210, labels: ec.labels.map((day) => `${d.monthLabel.split(" ")[0].slice(0, 3)} ${day}`), series: countSeries, fmt: K.fmtN, axisFmt: K.fmtCompact, label: "Error events per day by type" })}</div>
  </div>${K.notes(f.errors)}`,
  }, ctx);

  const exc = d.topExceptionRows.slice(0, 8), req = d.topRequestErrorRows.slice(0, 8);
  const maxOf = (rows) => Math.max(0, ...rows.map((r) => Number(r.count) || 0));
  const topErrors = K.contentSlide({
    label: "Top errors", n: SLIDE.topErrors, kicker: "Errors · detail", cls: "s-two", headline: "The errors behind the trend",
    body: `<div class="card"><div class="card-h"><h3>JavaScript exceptions</h3></div><table class="tbl"><thead><tr><th>Count</th><th>Exception</th></tr></thead><tbody>${exc.map((r) => `<tr>${K.barCell(r.count, maxOf(exc))}<td class="clip" title="${K.esc(`${r.type}: ${r.message}`)}"><b>${K.esc(r.type)}</b> ${K.esc(r.message)}</td></tr>`).join("") || `<tr><td colspan="2" class="empty">No JavaScript exceptions recorded.</td></tr>`}</tbody></table></div>
  <div class="card"><div class="card-h"><h3>Failed requests</h3></div><table class="tbl"><thead><tr><th>Count</th><th>Request</th></tr></thead><tbody>${req.map((r) => `<tr>${K.barCell(r.count, maxOf(req))}<td class="clip" title="${K.esc(`${r.method} ${r.status} ${r.host || ""}${r.path}`)}"><span class="status s${String(r.status)[0]}">${K.esc(r.status)}</span> <span class="method">${K.esc(r.method)}</span> <code>${K.esc(r.path)}</code></td></tr>`).join("") || `<tr><td colspan="2" class="empty">No failed requests recorded.</td></tr>`}</tbody></table></div>`,
  }, ctx);

  const next = K.contentSlide({
    label: "Next steps", n: SLIDE.next, kicker: "Next steps", cls: "s-next", headline: "Recommended next steps",
    body: `<ol class="steps">${f.next.bullets.map((b, i) => `<li><span class="step-n">${String(i + 1).padStart(2, "0")}</span><div class="step-t">${b}</div></li>`).join("")}</ol>`,
  }, ctx);

  const method = K.contentSlide({
    label: "Method and definitions", n: SLIDE.method, kicker: "Method", cls: "s-two", headline: "How to read this review",
    body: `<div class="card"><div class="card-h"><h3>About this review</h3></div><dl class="facts">
      <dt>Application</dt><dd>${K.esc(frontend)}</dd><dt>Period</dt><dd>${K.esc(d.monthLabel)}, full calendar month (UTC)</dd>
      <dt>Source</dt><dd>Dynatrace Real User Monitoring · ${K.esc(environment)}</dd><dt>Generated</dt><dd>${K.esc(generatedAt)}</dd>
      ${sampling ? `<dt>Sampling</dt><dd>${K.esc(sampling)}; rates and shares are unaffected</dd>` : ""}</dl>
      <p class="fine">This review is a snapshot. Figures do not update after it is generated.</p></div>
    <div class="card"><div class="card-h"><h3>Core Web Vitals</h3></div><table class="tbl defs"><thead><tr><th>Metric</th><th class="n">Good</th><th class="n">Poor</th></tr></thead><tbody>
      ${["lcp", "inp", "cls"].map((m) => `<tr><td><b>${K.METRIC[m].short}</b> ${K.METRIC[m].plain}</td><td class="n"><span class="vchip r-good">&lt; ${K.THRESHOLD_TEXT[m][0]}</span></td><td class="n"><span class="vchip r-poor">≥ ${K.THRESHOLD_TEXT[m][1]}</span></td></tr>`).join("")}</tbody></table>
      <p class="fine">Each figure is the 75th percentile (p75): three in four page loads were at least this good. These are Google’s thresholds.</p></div>`,
  }, ctx);

  return K.buildPage({ skillRoot: SKILL_ROOT, style, title: `${frontend} · Monthly Review · ${d.monthLabel}`, slides: [title, summary, traffic, cwv, pages, errors, topErrors, next, method] });
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const a = K.parseCli(process.argv.slice(2));
  if (!a.data) { console.error("Missing --data <dir>"); process.exit(1); }
  const data = buildCurrentMonthData(a.data);
  if (a["print-tables"]) { console.log(renderTables(data)); process.exit(0); }
  for (const k of ["findings", "frontend", "out"]) if (!a[k] || a[k] === true) { console.error(`Missing --${k}`); process.exit(1); }
  let findings;
  try { findings = K.parseFindings(fs.readFileSync(a.findings, "utf8"), SPEC); }
  catch (e) { if (!e.findings) throw e; console.error(e.message); process.exit(3); }
  const generatedAt = new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";
  const html = buildDeck({ data, findings, frontend: a.frontend, environment: a.environment || "", generatedAt, sampling: K.samplingNote(a.data), style: a.style || "strato" });
  fs.mkdirSync(path.dirname(path.resolve(a.out)), { recursive: true });
  fs.writeFileSync(a.out, html);
  console.log(`Wrote ${a.out} · ${data.monthLabel} · 9 slides · ${Math.round(html.length / 1024)} KB`);
}
