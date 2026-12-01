#!/usr/bin/env node
// build-deck.mjs: six-month trending deck. dtctl query JSON + findings.md -> one self-contained Dynatrace Pages slide deck.
//   node build-deck.mjs --data <dir> --print-tables
//   node build-deck.mjs --data <dir> --findings <findings.md> --frontend NAME --environment CTX --out <deck.html> [--style strato|brand]
// Exit 3: the findings break a slide rule (each problem is printed). Fix findings.md and rerun.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as K from "./deck-kit.mjs";
import { buildTrendingData, renderTables } from "./data.mjs";

const SKILL_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// Fixed slots. Word caps are what fits the slide at full type size; the build refuses anything bigger.
export const SPEC = [
  { key: "traffic", heading: "Traffic", headline: true, maxBullets: 3, maxWords: 70 },
  { key: "cwv", heading: "Core Web Vitals", headline: true, maxBullets: 3, maxWords: 70 },
  { key: "browsers", heading: "Browser & Device", headline: true, maxBullets: 3, maxWords: 70 },
  { key: "next", heading: "Next Steps", headline: false, maxBullets: 3, maxWordsEach: 30 },
];
const SLIDE = { traffic: 3, cwv: 4, browsers: 5, next: 6, method: 7 };
const W = 1128; // chart width inside a main-column card
const MAX_PANELS = 6;

export function buildDeck({ data: d, findings: f, frontend, environment, generatedAt, style = "strato" }) {
  const tm = d.trafficMonthly, cm = d.cwvMonthly;
  const months = tm.labels;
  const last = months.length - 1;
  const [firstM, firstY] = (months[0] || "").split(" "), lastLabel = months[last] || "";
  const period = firstY && lastLabel.endsWith(firstY) ? `${firstM} – ${lastLabel}` : `${months[0]} – ${lastLabel}`;
  const ctx = { crumb: "Business Insights · Six-Month Trend", period, frontend };
  const short = (label) => (label || "").split(" ")[0];
  const latest = { lcp: cm.lcp[cm.lcp.length - 1], inp: cm.inp[cm.inp.length - 1], cls: cm.cls[cm.cls.length - 1] };
  const thresholds = (m) => [{ v: K.THRESHOLDS[m][0], cls: "r-good", label: "good" }, { v: K.THRESHOLDS[m][1], cls: "r-poor", label: "poor" }];
  const weekly = d.trafficWeekly;

  const kpi = (label, value, foot) => `<div class="kpi"><div class="kpi-l">${label}</div><div class="kpi-v">${value}</div><div class="kpi-f">${foot}</div></div>`;
  // Six-month sparkline rather than a % change: a % on CLS-sized numbers reads as alarming while the rating is good.
  const metricKpi = (m) => `<div class="kpi m r-${K.rate(m, latest[m])}"><div class="kpi-l">${K.METRIC[m].short}<span>${K.METRIC[m].plain}</span></div><div class="kpi-v">${K.fmtMetric(m, latest[m])}</div><div class="kpi-f">${K.ratingChip(m, latest[m])}${K.lineChart({ w: 150, h: 40, labels: cm.labels, series: [{ name: K.METRIC[m].short, values: cm[m], cls: "s1" }], fmt: (v) => K.fmtMetric(m, v), thresholds: thresholds(m).slice(0, 1), mini: true, label: `${K.METRIC[m].short} by month` })}</div></div>`;
  const vsPrev = `vs ${short(months[last - 1])}`;

  const title = `<section class="slide s-title" aria-label="Title">
  <div class="t-logo">${K.LOGO}</div>
  <div class="t-main"><div class="t-kind">Six-Month Digital Experience Trend</div><h1 class="t-name">${K.esc(frontend)}</h1><div class="t-period">${K.esc(period)}</div></div>
  <div class="t-art" aria-hidden="true">${weekly ? K.lineChart({ w: 1920, h: 300, labels: weekly.labels, series: [{ name: "Sessions", values: weekly.sessions, cls: "s1" }], fmt: K.fmtN, area: true, mini: true }) : ""}</div>
  <div class="t-meta"><span>Real User Monitoring · ${K.esc(environment)}</span><span>Prepared by Dynatrace Business Insights</span><span>Generated ${K.esc(generatedAt)}</span></div>
</section>`;

  const story = [["traffic", "Traffic"], ["cwv", "Core Web Vitals"], ["browsers", "Browser & device"]];
  const summary = K.contentSlide({
    label: "Executive summary", n: 2, kicker: "Executive summary", cls: "s-summary",
    headline: `Six months at a glance`,
    body: `<div class="kpis">${kpi(`Sessions <span>${K.esc(lastLabel)}</span>`, d.kpis[0].value, K.delta(d.kpis[0].change, { vs: vsPrev }))}${kpi(`Navigations <span>${K.esc(lastLabel)}</span>`, d.kpis[2].value, K.delta(d.kpis[2].change, { vs: vsPrev }))}${metricKpi("lcp")}${metricKpi("inp")}${metricKpi("cls")}</div>
  <ol class="story">${story.map(([k, name]) => `<li><button class="story-i" data-go="${SLIDE[k]}"><span class="story-k">${name}</span><span class="story-h">${f[k].headline}</span><span class="story-go" aria-hidden="true">→</span></button></li>`).join("")}</ol>`,
  }, ctx);

  const monthTiles = months.map((m, i) => `<div class="mtile"><div class="mtile-m">${K.esc(short(m))}</div><div class="mtile-v">${K.fmtCompact(tm.sessions[i])}</div><div class="mtile-d">${i ? K.delta(K.pctChange(tm.sessions[i], tm.sessions[i - 1])) : `<span class="vs">sessions</span>`}</div><div class="mtile-s">${tm.pctDesktop[i] == null ? K.NA : `${K.fmtPct(tm.pctDesktop[i], 0)} desktop`}</div></div>`).join("");
  const traffic = K.contentSlide({
    label: "Traffic", n: SLIDE.traffic, kicker: "Traffic", headline: f.traffic.headline,
    body: `<div class="main">
    <div class="card"><div class="card-h"><h3>Weekly sessions</h3></div>${weekly ? K.lineChart({ w: W, h: 300, labels: weekly.labels, series: [{ name: "Sessions", values: weekly.sessions, cls: "s1" }], fmt: K.fmtN, axisFmt: K.fmtCompact, area: true, label: "Weekly sessions" }) : `<p class="fine">Weekly traffic was not collected for this period.</p>`}</div>
    <div class="card"><div class="card-h"><h3>By month</h3><span class="card-note">sessions · change on the month before · desktop share</span></div><div class="mtiles">${monthTiles}</div></div>
  </div>${K.notes(f.traffic)}`,
  }, ctx);

  const cwvRow = (m) => {
    const wk = d.cwvWeekly;
    return `<div class="card mrow r-${K.rate(m, latest[m])}">
      <div class="mrow-i"><div class="mrow-k">${K.METRIC[m].short} <span>${K.METRIC[m].name}</span></div><div class="mrow-p">${K.METRIC[m].plain}</div><div class="mrow-v">${K.fmtMetric(m, latest[m])}</div><div class="mrow-f">${K.ratingChip(m, latest[m])}<span class="vs">${K.esc(lastLabel)}</span></div></div>
      <div class="mrow-t"><div class="mini-h">Monthly p75</div><div class="mstrip">${cm.labels.map((l, i) => `<div><span>${K.esc(short(l))}</span>${K.valueChip(m, cm[m][i])}</div>`).join("")}</div></div>
      <div class="mrow-c"><div class="mini-h">Weekly p75</div>${K.lineChart({ w: 460, h: 140, labels: wk.labels, series: [{ name: K.METRIC[m].short, values: wk[m], cls: "s1" }], fmt: (v) => K.fmtMetric(m, v), axisFmt: m === "cls" ? (v) => v.toFixed(2) : K.axisMs, thresholds: thresholds(m), label: `Weekly ${K.METRIC[m].short} p75` })}</div>
    </div>`;
  };
  const cwv = K.contentSlide({
    label: "Core Web Vitals", n: SLIDE.cwv, kicker: "Core Web Vitals", headline: f.cwv.headline,
    body: `<div class="main">${cwvRow("lcp")}${cwvRow("inp")}${cwvRow("cls")}</div>${K.notes(f.cwv)}`,
  }, ctx);

  const panels = d.browserPerf.panels.filter(Boolean).slice(0, MAX_PANELS);
  const latestVisits = panels.reduce((t, p) => t + (p.months[p.months.length - 1]?.visits || 0), 0);
  const VIEWS = [["visits", "Visits"], ["lcp", "LCP"], ["inp", "INP"], ["cls", "CLS"]];
  const panel = (p) => {
    const lm = p.months[p.months.length - 1] || {};
    const labels = p.months.map((m) => m.label);
    const spark = (key) => K.lineChart({ w: 330, h: 96, labels, series: [{ name: key === "visits" ? "Visits" : K.METRIC[key].short, values: p.months.map((m) => m[key]), cls: key === "visits" ? "s1" : "s2" }], fmt: key === "visits" ? K.fmtN : (v) => K.fmtMetric(key, v), thresholds: key === "visits" ? [] : thresholds(key).slice(0, 1), mini: true, area: key === "visits", label: `${p.label} ${key} by month` });
    return `<div class="card bpanel"><div class="bp-h"><b title="${K.esc(p.label)}">${K.esc(p.label)}</b><span>${K.fmtCompact(lm.visits)} visits${latestVisits ? ` · ${K.fmtPct((100 * (lm.visits || 0)) / latestVisits, 0)} of shown` : ""}</span></div>
      ${VIEWS.map(([k]) => `<div class="v v-${k}">${spark(k)}</div>`).join("")}
      <div class="bp-f">${["lcp", "inp", "cls"].map((m) => K.valueChip(m, lm[m])).join("")}</div></div>`;
  };
  const browsers = K.contentSlide({
    label: "Browser and device", n: SLIDE.browsers, kicker: "Browser & device", headline: f.browsers.headline,
    body: `<div class="main" data-switch data-show="visits">
    <div class="bp-bar"><span class="card-note">Top ${panels.length} by ${K.esc(short(lastLabel))} visits · six months per panel · chips show ${K.esc(short(lastLabel))} p75</span><div class="seg-btns" role="group" aria-label="Metric shown">${VIEWS.map(([k, l], i) => `<button data-set="${k}" aria-pressed="${i === 0}">${l}</button>`).join("")}</div></div>
    <div class="bpanels">${panels.map(panel).join("") || `<p class="fine">No browser data for this period.</p>`}</div>
  </div>${K.notes(f.browsers)}`,
  }, ctx);

  const next = K.contentSlide({
    label: "Next steps", n: SLIDE.next, kicker: "Next steps", cls: "s-next", headline: "Recommended next steps",
    body: `<ol class="steps">${f.next.bullets.map((b, i) => `<li><span class="step-n">${String(i + 1).padStart(2, "0")}</span><div class="step-t">${b}</div></li>`).join("")}</ol>`,
  }, ctx);

  const method = K.contentSlide({
    label: "Method and definitions", n: SLIDE.method, kicker: "Method", cls: "s-two", headline: "How to read this review",
    body: `<div class="card"><div class="card-h"><h3>About this review</h3></div><dl class="facts">
      <dt>Application</dt><dd>${K.esc(frontend)}</dd><dt>Period</dt><dd>${K.esc(period)}, six full calendar months (UTC)</dd>
      <dt>Source</dt><dd>Dynatrace Real User Monitoring · ${K.esc(environment)}</dd><dt>Generated</dt><dd>${K.esc(generatedAt)}</dd></dl>
      <p class="fine">Monthly and weekly figures are blended across devices. This review is a snapshot. Figures do not update after it is generated.</p></div>
    <div class="card"><div class="card-h"><h3>Core Web Vitals</h3></div><table class="tbl defs"><thead><tr><th>Metric</th><th class="n">Good</th><th class="n">Poor</th></tr></thead><tbody>
      ${["lcp", "inp", "cls"].map((m) => `<tr><td><b>${K.METRIC[m].short}</b> ${K.METRIC[m].plain}</td><td class="n"><span class="vchip r-good">&lt; ${K.THRESHOLD_TEXT[m][0]}</span></td><td class="n"><span class="vchip r-poor">≥ ${K.THRESHOLD_TEXT[m][1]}</span></td></tr>`).join("")}</tbody></table>
      <p class="fine">Each figure is the 75th percentile (p75): three in four page loads were at least this good. These are Google’s thresholds.</p></div>`,
  }, ctx);

  return K.buildPage({ skillRoot: SKILL_ROOT, style, title: `${frontend} · Six-Month Trend · ${period}`, slides: [title, summary, traffic, cwv, browsers, next, method] });
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const a = K.parseCli(process.argv.slice(2));
  if (!a.data) { console.error("Missing --data <dir>"); process.exit(1); }
  const data = buildTrendingData(a.data, MAX_PANELS);
  if (a["print-tables"]) { console.log(renderTables(data)); process.exit(0); }
  for (const k of ["findings", "frontend", "out"]) if (!a[k] || a[k] === true) { console.error(`Missing --${k}`); process.exit(1); }
  let findings;
  try { findings = K.parseFindings(fs.readFileSync(a.findings, "utf8"), SPEC); }
  catch (e) { if (!e.findings) throw e; console.error(e.message); process.exit(3); }
  const generatedAt = new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";
  const html = buildDeck({ data, findings, frontend: a.frontend, environment: a.environment || "", generatedAt, style: a.style || "strato" });
  fs.mkdirSync(path.dirname(path.resolve(a.out)), { recursive: true });
  fs.writeFileSync(a.out, html);
  console.log(`Wrote ${a.out} · ${data.trafficMonthly.labels[0]} – ${data.trafficMonthly.labels.at(-1)} · 7 slides · ${Math.round(html.length / 1024)} KB`);
}
