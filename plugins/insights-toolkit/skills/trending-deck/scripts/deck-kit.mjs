// deck-kit.mjs: shared by monthly-deck and trending-deck. Keep both copies byte-identical (each skill's test checks).
// Formatting, findings validation, SVG charts and page assembly for a Dynatrace Pages slide deck.
import fs from "node:fs";
import path from "node:path";

// ── formatting ───────────────────────────────────────────────────────────
export const NA = "—";
const num = (v) => (v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
export const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
export const fmtN = (v) => (num(v) == null ? NA : Math.round(num(v)).toLocaleString("en-US"));
export const fmtCompact = (v) => {
  const n = num(v);
  if (n == null) return NA;
  const a = Math.abs(n);
  return a >= 1e6 ? (n / 1e6).toFixed(1) + "M" : a >= 1e3 ? (n / 1e3).toFixed(1) + "K" : String(Math.round(n));
};
export const fmtMs = (v) => (num(v) == null || num(v) <= 0 ? NA : num(v) >= 1000 ? (num(v) / 1000).toFixed(2) + "s" : Math.round(num(v)) + "ms");
export const fmtCls = (v) => (num(v) == null ? NA : num(v).toFixed(3));
export const fmtPct = (v, d = 1) => (num(v) == null ? NA : num(v).toFixed(d) + "%");
export const fmtMetric = (metric, v) => (metric === "cls" ? fmtCls(v) : fmtMs(v));

// Google's p75 thresholds: [good below, poor at or above].
export const THRESHOLDS = { lcp: [2500, 4000], inp: [200, 500], cls: [0.1, 0.25] };
export const METRIC = {
  lcp: { short: "LCP", name: "Largest Contentful Paint", plain: "Main content appears" },
  inp: { short: "INP", name: "Interaction to Next Paint", plain: "Response to a tap or click" },
  cls: { short: "CLS", name: "Cumulative Layout Shift", plain: "Layout stays put while loading" },
};
export const THRESHOLD_TEXT = { lcp: ["2.5s", "4s"], inp: ["200ms", "500ms"], cls: ["0.1", "0.25"] };
// Axis ticks: 0 is a real tick here, not "not measured".
export const axisMs = (v) => (v === 0 ? "0" : fmtMs(v));
export const RATING_LABEL = { good: "Good", ni: "Needs improvement", poor: "Poor", none: "Not measured" };
export function rate(metric, v) {
  const n = num(v);
  if (n == null || (metric !== "cls" && n <= 0)) return "none";
  const [good, poor] = THRESHOLDS[metric];
  return n < good ? "good" : n < poor ? "ni" : "poor";
}
export const ratingChip = (metric, v) => `<span class="chip r-${rate(metric, v)}">${RATING_LABEL[rate(metric, v)]}</span>`;
export const valueChip = (metric, v) => `<span class="vchip r-${rate(metric, v)}">${fmtMetric(metric, v)}</span>`;

// Change badge. `change` is a % (or points when unit is " pts"); direction colours by lowerIsBetter.
export function delta(change, { lowerIsBetter = false, unit = "%", vs = "" } = {}) {
  const c = num(change);
  if (c == null) return "";
  const flat = Math.abs(c) < 0.5;
  const tone = flat ? "flat" : (c < 0) === lowerIsBetter ? "better" : "worse";
  const arrow = flat ? "→" : c > 0 ? "▲" : "▼";
  return `<span class="delta ${tone}">${arrow} ${Math.abs(c).toFixed(1)}${unit}</span>${vs ? `<span class="vs">${esc(vs)}</span>` : ""}`;
}
export const pctChange = (cur, old) => (num(cur) == null || !num(old) ? null : ((num(cur) - num(old)) / num(old)) * 100);

// ── findings ─────────────────────────────────────────────────────────────
// **bold** and `code` survive; everything else is escaped first.
export const inline = (md) => esc(md).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/`([^`]+)`/g, "<code>$1</code>");
// Inline code is wider than prose, so it counts double (same rule as the findings prompt).
export const wordCount = (s) => s.replace(/`[^`]+`/g, (m) => `${m} ${m}`).split(/\s+/).filter(Boolean).length;

// spec: [{ key, heading, headline: true|false, maxBullets, maxWords?, maxWordsEach? }]
// Returns { key: { headline, bullets } } as HTML, or throws listing every rule the markdown breaks,
// so a findings file that would overflow its slide never builds.
export function parseFindings(markdown, spec, { headlineWords = 12 } = {}) {
  const sections = {};
  let cur = null;
  for (const line of markdown.split(/\r?\n/)) {
    const h = line.match(/^##\s+(.+?)\s*$/);
    if (h) { cur = h[1].toLowerCase(); sections[cur] = []; continue; }
    if (cur) sections[cur].push(line);
  }
  const problems = [];
  const out = {};
  for (const s of spec) {
    const lines = sections[s.heading.toLowerCase()];
    if (!lines) { problems.push(`missing section "## ${s.heading}"`); continue; }
    let headline = null;
    const bullets = [];
    for (const raw of lines) {
      const t = raw.trim();
      if (!t) continue;
      let m;
      if ((m = t.match(/^headline:\s*(.+)$/i))) headline = m[1].trim();
      else if ((m = t.match(/^[-*]\s+(.+)$/))) bullets.push(m[1].trim());
      else if (bullets.length) bullets[bullets.length - 1] += " " + t;
      else problems.push(`${s.heading}: unexpected line "${t.slice(0, 50)}"`);
    }
    if (s.headline && !headline) problems.push(`${s.heading}: missing the "Headline:" line`);
    if (s.headline && headline && wordCount(headline) > headlineWords) problems.push(`${s.heading}: headline is ${wordCount(headline)} words (max ${headlineWords})`);
    if (!s.headline && headline) problems.push(`${s.heading}: takes no "Headline:" line`);
    if (!bullets.length) problems.push(`${s.heading}: needs at least one bullet`);
    if (bullets.length > s.maxBullets) problems.push(`${s.heading}: ${bullets.length} bullets (max ${s.maxBullets})`);
    const total = bullets.reduce((n, b) => n + wordCount(b), 0);
    if (s.maxWords && total > s.maxWords) problems.push(`${s.heading}: ${total} words (max ${s.maxWords})`);
    if (s.maxWordsEach) bullets.forEach((b, i) => { if (wordCount(b) > s.maxWordsEach) problems.push(`${s.heading}: bullet ${i + 1} is ${wordCount(b)} words (max ${s.maxWordsEach})`); });
    out[s.key] = { headline: headline ? inline(headline.replace(/\*\*/g, "")) : null, bullets: bullets.map(inline) };
  }
  if (problems.length) throw Object.assign(new Error("Findings don't fit the deck:\n- " + problems.join("\n- ")), { findings: true });
  return out;
}

// ── SVG charts ───────────────────────────────────────────────────────────
// Static SVG with a data-tips readout per x position; the shell's script draws the tooltip.
// Series colours come from CSS classes (s1..s6, r-good/r-ni/r-poor), so the theme switch needs no script.
const r1 = (v) => Math.round(v * 10) / 10;
function niceStep(range, ticks) {
  const raw = range / ticks;
  const e = 10 ** Math.floor(Math.log10(raw));
  const f = raw / e;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * e;
}
function scaleY(values, extra, ticks) {
  const max = Math.max(...values.filter((v) => v != null), ...extra, 0);
  const step = niceStep(max > 0 ? max : 1, ticks);
  const top = Math.max(step, Math.ceil((max * 1.04) / step) * step);
  return { top, ticks: Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step) };
}
const tipsAttr = (labels, series, fmt) =>
  esc(JSON.stringify(labels.map((t, i) => ({ t: String(t), r: series.map((s) => [s.name, fmt(s.values[i]), s.cls]) }))));
const xLabels = (labels, x, y, max) => {
  const every = Math.max(1, Math.ceil(labels.length / max));
  return labels.map((l, i) => (i % every ? "" : `<text class="ax" x="${r1(x(i))}" y="${y}" text-anchor="middle">${esc(l)}</text>`)).join("");
};

// opts: { w, h, labels, series: [{ name, values, cls }], fmt (tooltip), axisFmt, thresholds: [{ v, cls, label }],
//         area (fill under first series), mini (no axes), label (aria) }
export function lineChart({ w, h, labels, series, fmt, axisFmt = fmt, thresholds: allThresholds = [], area = false, mini = false, label = "" }) {
  const m = mini ? { l: 4, r: 4, t: 6, b: 6 } : { l: 84, r: 24, t: 16, b: 44 };
  const pw = w - m.l - m.r, ph = h - m.t - m.b;
  const all = series.flatMap((s) => s.values);
  // Ascending thresholds: always show the first; show the next only once the data reaches the one before it,
  // so a fast metric isn't squashed flat under a poor line it never approaches.
  const dataMax = Math.max(0, ...all.filter((v) => v != null));
  const thresholds = allThresholds.filter((t, i) => i === 0 || dataMax >= allThresholds[i - 1].v);
  const { top, ticks } = scaleY(all, thresholds.map((t) => t.v * 1.12), mini ? 2 : 4);
  const n = labels.length;
  const dx = n > 1 ? pw / (n - 1) : 0;
  const x = (i) => m.l + (n > 1 ? i * dx : pw / 2);
  const y = (v) => m.t + ph - (v / top) * ph;
  const pathOf = (vals) => vals.reduce((d, v, i) => (v == null ? d : d + `${i && vals[i - 1] != null ? "L" : "M"}${r1(x(i))},${r1(y(v))}`), "");
  const grid = mini ? "" : ticks.map((t) => `<line class="grid" x1="${m.l}" x2="${w - m.r}" y1="${r1(y(t))}" y2="${r1(y(t))}"/><text class="ax" x="${m.l - 14}" y="${r1(y(t)) + 8}" text-anchor="end">${esc(axisFmt(t))}</text>`).join("");
  let lastLabelY = Infinity; // a label within 24px of the one below it would overprint; drop it
  const th = thresholds.map((t) => {
    const ty = y(t.v), show = !mini && t.label && lastLabelY - ty >= 24;
    if (show) lastLabelY = ty;
    return `<line class="th ${t.cls}" x1="${m.l}" x2="${w - m.r}" y1="${r1(ty)}" y2="${r1(ty)}"/>${show ? `<text class="th-l ${t.cls}" x="${w - m.r - 6}" y="${r1(ty) - 8}" text-anchor="end">${esc(t.label)}</text>` : ""}`;
  }).join("");
  const first = series[0];
  const areaPath = area && first ? (() => {
    // One closed shape per run of non-null points, so gaps stay gaps.
    let d = "", run = [];
    const flush = () => { if (run.length) d += `M${r1(x(run[0]))},${r1(y(0))}` + run.map((i) => `L${r1(x(i))},${r1(y(first.values[i]))}`).join("") + `L${r1(x(run[run.length - 1]))},${r1(y(0))}Z`; run = []; };
    first.values.forEach((v, i) => (v == null ? flush() : run.push(i)));
    flush();
    return `<path class="area ${first.cls}" d="${d}"/>`;
  })() : "";
  const lines = series.map((s) => `<path class="line ${s.cls}" d="${pathOf(s.values)}"/>`).join("");
  const lastDots = mini ? series.map((s) => { const i = s.values.findLastIndex((v) => v != null); return i < 0 ? "" : `<circle class="dot ${s.cls}" cx="${r1(x(i))}" cy="${r1(y(s.values[i]))}" r="5"/>`; }).join("") : "";
  const xs = mini ? "" : xLabels(labels, x, h - 10, Math.max(2, Math.floor(pw / 130)));
  return `<svg class="chart${mini ? " mini" : ""}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}" data-x0="${r1(x(0))}" data-dx="${r1(dx)}" data-tips="${tipsAttr(labels, series, fmt)}">${grid}${th}${areaPath}${lines}${lastDots}${xs}<line class="xhair" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}"/></svg>`;
}

// Vertical bars; several series stack. opts as lineChart (no thresholds/area).
export function barChart({ w, h, labels, series, fmt, axisFmt = fmt, label = "" }) {
  const m = { l: 84, r: 24, t: 16, b: 44 };
  const pw = w - m.l - m.r, ph = h - m.t - m.b;
  const totals = labels.map((_, i) => series.reduce((t, s) => t + (s.values[i] || 0), 0));
  const { top, ticks } = scaleY(totals, [], 4);
  const n = labels.length;
  const slot = pw / Math.max(1, n);
  const bw = Math.max(2, slot * 0.68);
  const x = (i) => m.l + slot * i + slot / 2;
  const y = (v) => m.t + ph - (v / top) * ph;
  const grid = ticks.map((t) => `<line class="grid" x1="${m.l}" x2="${w - m.r}" y1="${r1(y(t))}" y2="${r1(y(t))}"/><text class="ax" x="${m.l - 14}" y="${r1(y(t)) + 8}" text-anchor="end">${esc(axisFmt(t))}</text>`).join("");
  const bars = labels.map((_, i) => {
    let base = 0;
    return series.map((s) => {
      const v = s.values[i] || 0;
      if (!v) return "";
      const rect = `<rect class="bar ${s.cls}" x="${r1(x(i) - bw / 2)}" y="${r1(y(base + v))}" width="${r1(bw)}" height="${r1(y(base) - y(base + v))}"/>`;
      base += v;
      return rect;
    }).join("");
  }).join("");
  return `<svg class="chart" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}" data-x0="${r1(x(0))}" data-dx="${r1(slot)}" data-tips="${tipsAttr(labels, series, fmt)}">${grid}${bars}${xLabels(labels, x, h - 10, Math.max(2, Math.floor(pw / 130)))}<line class="xhair" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}"/></svg>`;
}

// Good / needs improvement / poor split as one horizontal bar plus a legend. tier: { good, ni, poor } in % or null.
export function tierBar(tier) {
  if (!tier || !(tier.good + tier.ni + tier.poor)) return `<div class="tier none">Not measured</div>`;
  const seg = (k) => (tier[k] > 0 ? `<span class="seg r-${k}" style="flex:${tier[k]}"></span>` : "");
  const leg = (k, l) => `<span class="tl"><span class="sw r-${k}"></span>${l} <b>${tier[k]}%</b></span>`;
  return `<div class="tier"><div class="tier-bar">${seg("good")}${seg("ni")}${seg("poor")}</div><div class="tier-leg">${leg("good", "Good")}${leg("ni", "Needs impr.")}${leg("poor", "Poor")}</div></div>`;
}

export const legend = (items) => `<div class="legend">${items.map(([name, cls, kind = "line"]) => `<span class="lg"><span class="sw ${kind} ${cls}"></span>${esc(name)}</span>`).join("")}</div>`;
// Bar-in-cell: value with a proportional bar behind it.
export const barCell = (v, max, fmt = fmtN) => `<td class="bc"><span class="bc-bar" style="width:${max > 0 ? r1((100 * (num(v) || 0)) / max) : 0}%"></span><span class="bc-v">${fmt(v)}</span></td>`;

// ── slide chrome ─────────────────────────────────────────────────────────
export const LOGO = `<svg class="dt-logo" viewBox="0 0 800 142" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Dynatrace"><g fill="currentColor"><path d="m578.6 37.2h-18.4c-5.2 0-8.8 1-11 3.2-2.2 2.1-3.3 5.8-3.3 10.8v63.6h-11v-64.4c.1-4.9.9-10.2 3.5-14.2 4.7-7.5 13.7-8.9 20.4-8.9h19.9v9.9z"/><path d="m507.6 104.8c-5.2 0-8.8-1-11-3.2-2.2-2.1-3.3-5.6-3.3-10.6v-53.8h23.1v-9.9h-23.1v-26.3h-11v90.6c.1 4.9.9 10.2 3.5 14.2 4.7 7.5 13.7 8.9 20.4 8.9h19.9v-9.9z"/><path d="m219.3 1v26.2h-23.1c-14 0-22.5 4.2-27.8 9.3-8.1 7.9-8.1 19.2-8.1 20.4v28.2c0 1.2 0 12.5 8.1 20.4 5.2 5.1 13.7 9.3 27.8 9.3h10.3c6.7 0 15.7-1.5 20.4-8.9 2.5-4 3.4-9.3 3.5-14.2v-90.7zm-3.3 100.7c-2.2 2.1-5.8 3.2-11 3.2h-10c-9.1 0-14.8-2.6-18.2-6-4.1-4-5.5-9.3-5.5-13.4v-28.9c0-4.1 1.4-9.4 5.5-13.4 3.5-3.4 9.1-6 18.2-6h24.2v53.9c.1 4.9-1 8.4-3.2 10.6z"/><path d="m678.2 43.2c3.5-3.4 9.1-6 18.2-6h26.5v-9.9h-25.4c-14 0-22.5 4.2-27.8 9.3-8.1 7.9-8.1 19.2-8.1 20.4v28.2c0 1.2 0 12.5 8.1 20.4 5.2 5.1 13.7 9.3 27.8 9.3h25.4v-9.9h-26.5c-9.1 0-14.8-2.6-18.2-6-4.1-4-5.5-9.3-5.5-13.4v-29c0-4.1 1.4-9.5 5.5-13.4z"/><path d="m470.9 56.9c0-1.2 0-12.5-8.1-20.4-5.2-5.1-13.7-9.3-27.8-9.3h-24.5v9.9h25.6c9.1 0 14.8 2.6 18.2 6 4.1 4 5.5 9.3 5.5 13.4v8.5h-35.1c-6.7 0-15.7 1.5-20.4 8.9-2.5 4-3.4 9.3-3.5 14.2v3.5c.1 4.9.9 10.2 3.5 14.2 4.7 7.5 13.7 8.9 20.4 8.9h22.3c6.7 0 15.7-1.5 20.4-8.9 2.5-4 3.4-9.3 3.5-14.2 0 0 0-29 0-34.7zm-14.3 44.8c-2.2 2.1-5.8 3.2-11 3.2h-19.4c-5.2 0-8.8-1-11-3.2s-3.2-5.7-3.2-10.6v-2.4c0-5 1.1-8.5 3.3-10.6s5.8-3.2 11-3.2h33.6v16.2c0 4.9-1.1 8.4-3.3 10.6z"/><path d="m652.9 56.9c0-1.2 0-12.5-8.1-20.4-5.2-5.1-13.7-9.3-27.8-9.3h-24.5v9.9h25.6c9.1 0 14.8 2.6 18.2 6 4.1 4 5.5 9.3 5.5 13.4v8.5h-35.1c-6.7 0-15.7 1.5-20.4 8.9-2.5 4-3.4 9.3-3.5 14.2v3.5c.1 4.9.9 10.2 3.5 14.2 4.7 7.5 13.7 8.9 20.4 8.9h22.3c6.7 0 15.7-1.5 20.4-8.9 2.5-4 3.4-9.3 3.5-14.2 0 0 0-29 0-34.7zm-14.3 44.8c-2.2 2.1-5.8 3.2-11 3.2h-19.4c-5.2 0-8.8-1-11-3.2s-3.2-5.7-3.2-10.6v-2.4c0-5 1.1-8.5 3.3-10.6s5.8-3.2 11-3.2h33.6v16.2c0 4.9-1.1 8.4-3.3 10.6z"/><path d="m317.8 27.2h-11.5l-27.9 72.6-27.9-72.6h-11.4l33.6 87.5-10.1 26.3h11.5z"/><path d="m392.2 56.9c0-1.2 0-12.5-8-20.4-5.1-5-13.2-9.1-26.4-9.3h-1.2c-13.2.2-21.3 4.3-26.4 9.3-8 7.9-8 19.2-8 20.4v57.9h11v-58.2c0-4.1 1.3-9.4 5.4-13.4 3.4-3.3 9.9-5.9 18.6-6 8.7.1 15.2 2.7 18.6 6 4 4 5.4 9.3 5.4 13.4v58.2h11c0-4.5 0-56.5 0-57.9z"/><path d="m791 36.5c-5.1-5-13.2-9.1-26.4-9.3h-1.2c-13.2.2-21.3 4.3-26.4 9.3-8 7.9-8 19.2-8 20.4v28.2c0 1.2 0 12.5 8 20.4 5.1 5 13.2 9.1 26.4 9.3h26v-10h-25.4c-8.7-.1-15.2-2.7-18.6-6-4-4-5.4-9.3-5.4-13.4v-10.3h59v-18.2c.1-1.2.1-12.5-8-20.4zm-50.9 28.7v-8.6c0-4.1 1.3-9.4 5.4-13.4 3.4-3.3 9.9-5.9 18.6-6 8.7.1 15.2 2.7 18.6 6 4 4 5.4 9.3 5.4 13.4v8.6z"/></g><g><path d="m47.7 12.7c-1.8 9.5-4 23.6-5.2 37.9-2.1 25.2-.8 42.1-.8 42.1l-35.5 33.7s-2.7-18.9-4.1-40.2c-.8-13.2-1.1-24.8-1.1-31.8 0-.4.2-.8.2-1.2 0-.5.6-5.2 5.2-9.6 5-4.8 41.9-33.7 41.3-30.9z" class="lg-a"/><path d="m47.7 12.7c-1.8 9.5-4 23.6-5.2 37.9 0 0-39.3-4.7-41.5 4.8 0-.5.7-6.3 5.3-10.7 5-4.8 42-34.8 41.4-32z" class="lg-b"/><path d="m1 53.1v2.2c.4-1.7 1.1-2.9 2.5-4.8 2.9-3.7 7.6-4.7 9.5-4.9 9.6-1.3 23.8-2.8 38.1-3.2 25.3-.8 42 1.3 42 1.3l35.5-33.7s-18.6-3.5-39.8-6c-13.9-1.7-26.1-2.6-33-3-.5 0-5.4-.6-10 3.8-5 4.8-30.4 28.9-40.6 38.6-4.6 4.4-4.2 9.3-4.2 9.7z" class="lg-c"/><path d="m127.3 96.2c-9.6 1.3-23.8 2.9-38.1 3.4-25.3.8-42.1-1.3-42.1-1.3l-35.5 33.8s18.8 3.7 40 6.1c13 1.5 24.5 2.3 31.5 2.7.5 0 1.3-.4 1.8-.4s5.4-.9 10-5.3c5-4.8 35.2-39.3 32.4-39z" class="lg-d"/><path d="m127.3 96.2c-9.6 1.3-23.8 2.9-38.1 3.4 0 0 2.7 39.5-6.8 41.2.5 0 7-.3 11.6-4.7 5-4.8 36.1-40.2 33.3-39.9z" class="lg-e"/><path d="m84.5 141c-.7 0-1.4-.1-2.2-.1 1.8-.3 3-.9 4.9-2.3 3.8-2.7 5-7.4 5.4-9.3 1.7-9.5 4-23.6 5.1-37.9 2-25.2.8-42 .8-42l35.5-33.8s2.6 18.8 4.1 40.1c.9 13.9 1.2 26.2 1.3 33 0 .5.4 5.4-4.2 9.8-5 4.8-30.4 29-40.5 38.7-4.8 4.4-9.7 3.8-10.2 3.8z" class="lg-f"/></g></svg>`;
export const MARK = `<svg class="dt-mark" viewBox="0 0 142 142" aria-hidden="true"><g><path d="m47.7 12.7c-1.8 9.5-4 23.6-5.2 37.9-2.1 25.2-.8 42.1-.8 42.1l-35.5 33.7s-2.7-18.9-4.1-40.2c-.8-13.2-1.1-24.8-1.1-31.8 0-.4.2-.8.2-1.2 0-.5.6-5.2 5.2-9.6 5-4.8 41.9-33.7 41.3-30.9z" class="lg-a"/><path d="m47.7 12.7c-1.8 9.5-4 23.6-5.2 37.9 0 0-39.3-4.7-41.5 4.8 0-.5.7-6.3 5.3-10.7 5-4.8 42-34.8 41.4-32z" class="lg-b"/><path d="m1 53.1v2.2c.4-1.7 1.1-2.9 2.5-4.8 2.9-3.7 7.6-4.7 9.5-4.9 9.6-1.3 23.8-2.8 38.1-3.2 25.3-.8 42 1.3 42 1.3l35.5-33.7s-18.6-3.5-39.8-6c-13.9-1.7-26.1-2.6-33-3-.5 0-5.4-.6-10 3.8-5 4.8-30.4 28.9-40.6 38.6-4.6 4.4-4.2 9.3-4.2 9.7z" class="lg-c"/><path d="m127.3 96.2c-9.6 1.3-23.8 2.9-38.1 3.4-25.3.8-42.1-1.3-42.1-1.3l-35.5 33.8s18.8 3.7 40 6.1c13 1.5 24.5 2.3 31.5 2.7.5 0 1.3-.4 1.8-.4s5.4-.9 10-5.3c5-4.8 35.2-39.3 32.4-39z" class="lg-d"/><path d="m127.3 96.2c-9.6 1.3-23.8 2.9-38.1 3.4 0 0 2.7 39.5-6.8 41.2.5 0 7-.3 11.6-4.7 5-4.8 36.1-40.2 33.3-39.9z" class="lg-e"/><path d="m84.5 141c-.7 0-1.4-.1-2.2-.1 1.8-.3 3-.9 4.9-2.3 3.8-2.7 5-7.4 5.4-9.3 1.7-9.5 4-23.6 5.1-37.9 2-25.2.8-42 .8-42l35.5-33.8s2.6 18.8 4.1 40.1c.9 13.9 1.2 26.2 1.3 33 0 .5.4 5.4-4.2 9.8-5 4.8-30.4 29-40.5 38.7-4.8 4.4-9.7 3.8-10.2 3.8z" class="lg-f"/></g></svg>`;

// A content slide: top bar, kicker + headline, body, footer. ctx: { crumb, period, frontend }.
export function contentSlide({ label, n, kicker, headline, body, cls = "" }, ctx) {
  return `<section class="slide sec ${cls}" aria-label="${esc(label)}">
  <div class="topbar">${MARK}<span class="crumb">${esc(ctx.crumb)}</span><span class="tb-period">${esc(ctx.period)}</span></div>
  <header class="head"><div class="kicker"><span class="kn">${String(n).padStart(2, "0")}</span>${esc(kicker)}</div><h2 class="headline">${headline}</h2></header>
  <div class="body">${body}</div>
  <footer class="foot"><span>${esc(ctx.frontend)} · ${esc(ctx.period)}</span><span class="pg">${n}</span></footer>
</section>`;
}

export const notes = (f, title = "What it means") =>
  `<aside class="notes"><h3>${title}</h3><ul>${f.bullets.map((b) => `<li>${b}</li>`).join("")}</ul></aside>`;

// ── page assembly ────────────────────────────────────────────────────────
export const STYLES = ["strato", "brand"]; // ponytail: comparison only; drop the loser and this switch once one is picked.

export function buildPage({ skillRoot, style, title, slides }) {
  if (!STYLES.includes(style)) throw new Error(`--style must be one of ${STYLES.join(", ")}`);
  const shell = fs.readFileSync(path.join(skillRoot, "assets", "shell.html"), "utf8");
  const css = fs.readFileSync(path.join(skillRoot, "assets", `${style}.css`), "utf8");
  const html = shell
    .replace("__STYLE__", () => css)
    .replace(/__TITLE__/g, () => esc(title))
    .replace("__SLIDES__", () => slides.join("\n"));
  assertPageSafe(html);
  return html;
}

// The Pages sandbox fails most violations silently; refuse to write a page that would break there.
export function assertPageSafe(html) {
  const bad = [
    [/__[A-Z_]+__/, "unfilled placeholder"],
    [/<script[^>]+src=|<link[^>]+stylesheet|@import|<iframe/i, "external resource"],
    [/\bfetch\(|XMLHttpRequest|localStorage|sessionStorage|document\.cookie|\beval\(|new Function/, "blocked API"],
    [/url\((?!#|data:)|(?:src|href)="(?!https:|\/ui\/|#|data:)[^"]/i, "non-local URL"],
    [/prefers-color-scheme/, "prefers-color-scheme (Pages sets data-theme instead)"],
  ];
  if (!/^<!DOCTYPE html>/.test(html)) throw new Error("page must start with <!DOCTYPE html>");
  for (const [re, what] of bad) { const m = html.match(re); if (m) throw new Error(`page is not Pages-safe: ${what} near "${m[0]}"`); }
}

export function parseCli(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const next = argv[i + 1];
    out[argv[i].slice(2)] = next === undefined || next.startsWith("--") ? true : argv[++i];
  }
  return out;
}

// sampling.json (written by run-queries) -> "event data sampled 1:N" when any query was sampled.
export function samplingNote(dataDir) {
  try {
    const max = Math.max(1, ...Object.values(JSON.parse(fs.readFileSync(path.join(dataDir, "sampling.json"), "utf8"))));
    return max > 1 ? `Event-based figures sampled 1:${max}` : "";
  } catch { return ""; }
}
