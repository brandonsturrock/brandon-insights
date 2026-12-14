#!/usr/bin/env node
// Render a dashboard mockup spec (JSON) to one self-contained HTML page.
// Usage: node render-mockup.mjs <spec.json> [out.html]
// Mock data only: series are generated from hints (base, noise, trend, spike) unless values are given.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const COLS = 24, CANVAS = 1400, GAP = 8, ROW = 40, HEAD = 34, PAD = 12;
const COLW = (CANVAS - (COLS - 1) * GAP) / COLS;
const TIME = ["lineChart", "areaChart", "barChart", "bandChart"];
const MAPS = ["choropleth", "dotMap", "connectionMap", "bubbleMap"];
const TABLES = ["table", "raw", "recordView", "recordList"];
const VIZ = [...TIME, "categoricalBarChart", "pieChart", "donutChart", "singleValue", "meterBar", "gauge",
  ...TABLES, "histogram", "honeycomb", "heatmap", "scatterplot", "treemap", "davis", ...MAPS, "markdown"];
// Allowed values for the display options (see references/visualizations.md)
const ENUMS = { legend: ["bottom", "right", "hidden"], curve: ["linear", "smooth"], layout: ["horizontal", "vertical"],
  colorTarget: ["value", "background"], shape: ["hexagon", "square"], valueType: ["relative", "absolute"] };
const NEEDS = { treemap: "items", categoricalBarChart: "bars", pieChart: "slices", donutChart: "slices", histogram: "buckets", heatmap: "rows",
  ...Object.fromEntries(TABLES.map((v) => [v, "rows"])), ...Object.fromEntries(TIME.map((v) => [v, "series"])) };

// ---------- validation & layout ----------

export function validate(spec) {
  const e = [];
  if (!spec.title) e.push("title is missing");
  if (!Array.isArray(spec.tiles) || !spec.tiles.length) return [...e, "tiles must be a non-empty array"];
  spec.tiles.forEach((t, i) => {
    const n = `tile ${i + 1}${t.title ? ` "${t.title}"` : ""}`;
    if (!VIZ.includes(t.viz)) e.push(`${n}: viz "${t.viz}" is not one of ${VIZ.join(", ")}`);
    if (t.viz !== "markdown") {
      if (!t.title) e.push(`${n}: title is missing`);
      if (!t.data) e.push(`${n}: data (what the tile shows, and from where) is missing`);
      if (t.h < 2) e.push(`${n}: data tiles need h >= 2`);
    }
    if (!(t.w >= 1 && t.w <= COLS)) e.push(`${n}: w must be 1-${COLS}`);
    if (!(t.h >= 1)) e.push(`${n}: h must be >= 1`);
    if ((t.x == null) !== (t.y == null)) e.push(`${n}: give both x and y, or neither`);
    if (t.x != null && t.x + t.w > COLS) e.push(`${n}: x + w = ${t.x + t.w} is past column ${COLS}`);
    const need = NEEDS[t.viz];
    if (need && !Array.isArray(t[need])) e.push(`${n}: ${t.viz} needs a "${need}" array`);
    for (const k of ["series", "slices"]) if (t[k]?.length > 8) e.push(`${n}: ${t[k].length} ${k}; 8 at most, fold the rest into "Other"`);
    for (const [k, ok] of Object.entries(ENUMS)) if (t[k] != null && !ok.includes(t[k])) e.push(`${n}: ${k} "${t[k]}" is not one of ${ok.join(", ")}`);
    if (["singleValue", "meterBar", "gauge"].includes(t.viz) && t.value == null) e.push(`${n}: ${t.viz} needs a "value"`);
  });
  return e;
}

// Fixed tiles (x,y given) first, then the rest flow into the first free slot in reading order.
export function layout(tiles) {
  const occ = [], errs = [];
  const free = (x, y, w, h) => { for (let r = y; r < y + h; r++) for (let c = x; c < x + w; c++) if (occ[r]?.[c]) return false; return true; };
  const mark = (x, y, w, h) => { for (let r = y; r < y + h; r++) { occ[r] ??= new Uint8Array(COLS); for (let c = x; c < x + w; c++) occ[r][c] = 1; } };
  tiles.forEach((t, i) => {
    if (t.x == null) return;
    if (!free(t.x, t.y, t.w, t.h)) errs.push(`tile ${i + 1} "${t.title ?? t.viz}": overlaps an earlier tile`);
    mark(t.x, t.y, t.w, t.h);
  });
  let cy = 0;
  for (const t of tiles) {
    if (t.x != null) continue;
    for (let y = cy; ; y++) {
      const x = [...Array(COLS - t.w + 1).keys()].find((x) => free(x, y, t.w, t.h));
      if (x != null) { Object.assign(t, { x, y }); mark(x, y, t.w, t.h); cy = y; break; }
    }
  }
  return errs;
}

// ---------- helpers ----------

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const col = (i) => `var(--s${i + 1})`;
// fills use the Strato chart threshold tokens, text uses the Strato status text tokens
const STATUS = { ok: "var(--dt-colors-charts-threshold-good-default)", warn: "var(--dt-colors-charts-threshold-warning-default)", crit: "var(--dt-colors-charts-threshold-bad-default)" };
const INK = { ok: "var(--dt-colors-text-success-default)", warn: "var(--dt-colors-text-warning-default)", crit: "var(--dt-colors-text-critical-default)" };
const STATUS_LABEL = { ok: "Healthy", warn: "Warning", crit: "Critical" };

function rng(seed) {
  let h = 2166136261;
  for (const c of String(seed)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

function gen(s, n, r) {
  if (Array.isArray(s.values)) return s.values;
  const { base = 100, noise = 0.1, trend = 0, spike } = s;
  let walk = 0;
  return Array.from({ length: n }, (_, i) => {
    walk = walk * 0.7 + (r() - 0.5) * 2 * noise;
    let v = base * (1 + (trend * i) / (n - 1) + walk);
    if (spike && Math.abs(i / (n - 1) - (spike.at ?? 0.7)) < 0.04) v *= spike.x ?? 2;
    return Math.max(0, v);
  });
}

export function fmt(v, unit = "") {
  if (typeof v === "string") return unit && !v.endsWith(unit) ? `${v} ${unit}` : v;
  if (unit === "ms" && v >= 1000) return `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)} s`;
  if (unit === "%") return `${v.toFixed(v < 10 ? 1 : 0)}%`;
  const a = Math.abs(v), [d, sfx] = a >= 1e9 ? [1e9, "B"] : a >= 1e6 ? [1e6, "M"] : a >= 1e3 ? [1e3, "k"] : [1, ""];
  const x = v / d, s = (Number.isInteger(x) || Math.abs(x) >= 100 ? x.toFixed(0) : Math.abs(x) < 1 ? x.toFixed(2) : x.toFixed(1)) + sfx;
  return unit ? `${s} ${unit}` : s;
}

const niceMax = (m) => { if (!(m > 0)) return 1; const p = 10 ** Math.floor(Math.log10(m)); return [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= m); };

// Ticks at round local times, like the Strato time axis: [{ f: 0-1 along the axis, label }]
function timeTicks(tf, width, gap = 110) {
  const m = /(\d+)\s*([mhdw])/i.exec(tf ?? "");
  const mins = m ? +m[1] * { m: 1, h: 60, d: 1440, w: 10080 }[m[2].toLowerCase()] : 120;
  const end = new Date(); end.setHours(10, 40, 0, 0);
  const start = end - mins * 60000, mid = new Date(start); mid.setHours(0, 0, 0, 0);
  const step = ([1, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 10080].find((s) => mins / s <= width / gap) ?? 10080) * 60000;
  const out = [];
  for (let t = +mid + Math.ceil((start - mid) / step) * step; t <= +end; t += step) {
    const d = new Date(t), f = (t - start) / (end - start), h = d.getHours();
    if (f > 0.03 && f < 0.97) out.push({ f, label: step >= 864e5 ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" })
      : `${String(h % 12 || 12).padStart(2, "0")}${d.getMinutes() ? `:${String(d.getMinutes()).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}` });
  }
  return out;
}

// Value axis: 0..max in 5 steps (2 when the plot is short)
const yTicks = (max, ph) => { const n = ph < 120 ? 2 : 5; return Array.from({ length: n + 1 }, (_, i) => (max * i) / n); };

// Plot frame shared by the x/y charts: gridlines both ways, axis lines, labels, pan arrows on time axes
function frame({ L, top, pw, ph, ys, yfmt, xs, arrows }) {
  const Y = (f) => top + ph - f * ph, bottom = top + ph;
  let g = ys.map((v, i) => `<line x1="${L}" x2="${L + pw}" y1="${Y(i / (ys.length - 1))}" y2="${Y(i / (ys.length - 1))}" class="grid"/>${txt(L - 6, Y(i / (ys.length - 1)) + 4, yfmt(v), "end")}`).join("");
  g += xs.map(({ f, label }) => `<line x1="${L + f * pw}" x2="${L + f * pw}" y1="${top}" y2="${bottom}" class="grid"/>${txt(L + f * pw, bottom + 15, label, "middle")}`).join("");
  g += `<path d="M${L} ${top}V${bottom}H${L + pw}" class="axis"/>`;
  if (arrows) g += `<path d="M${L + 14} ${bottom + 11}h-8m3-3-3 3 3 3M${L + pw - 14} ${bottom + 11}h8m-3-3 3 3-3 3" class="pan"/>`;
  return g;
}

// thresholds are ascending [low, high]; higher is worse unless good:"up"
function status(t, v) {
  if (t.status) return t.status;
  if (!t.thresholds || typeof v !== "number") return null;
  const [a, b] = t.thresholds;
  return t.good === "up" ? (v <= a ? "crit" : v <= b ? "warn" : "ok") : (v >= b ? "crit" : v >= a ? "warn" : "ok");
}

const legend = (names, cls = "legend") => names.length < 2 ? "" :
  `<div class="${cls}">${names.map((n, i) => `<span><i style="background:${col(i)}"></i>${esc(n)}</span>`).join("")}</div>`;
const svg = (w, h, inner) => `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img">${inner}</svg>`;
const txt = (x, y, s, a = "start", cls = "ax") => `<text x="${x}" y="${y}" text-anchor="${a}" class="${cls}">${esc(s)}</text>`;
const statusChip = (s) => s ? `<span class="chip" style="--c:${INK[s]}"><i style="background:${STATUS[s]}"></i>${STATUS_LABEL[s]}</span>` : "";

// ---------- visualizations: each returns HTML sized to W x H ----------

function timeChart(t, W, H, spec) {
  const r = rng(t.title), bars = t.viz === "barChart", n = bars ? 24 : 72;
  const ser = t.series.map((s) => ({ ...s, v: gen(s, n, r) }));
  const unit = t.unit ?? ser[0].unit ?? "";
  const band = t.viz === "bandChart" ? (ser[0].band ?? 0.25) : 0;
  const max = niceMax(bars ? Math.max(...Array.from({ length: n }, (_, i) => ser.reduce((a, s) => a + s.v[i], 0)))
    : Math.max(...ser.flatMap((s) => s.v)) * (1 + band));
  const lg = ser.length > 1 ? (t.legend ?? "bottom") : "hidden", right = lg === "right" ? Math.min(170, Math.round(W * 0.25)) : 0;
  W -= right;
  const h = H - (lg === "bottom" ? 22 : 0), top = 8, ph = h - top - 22, ys = yTicks(max, ph);
  const L = 12 + 6.5 * Math.max(...ys.map((v) => fmt(v, unit).length)) + (t.yLabel ? 16 : 0), pw = W - L - 4;
  const X = (i) => L + (bars ? (i + 0.5) * (pw / n) : (i / (n - 1)) * pw), Y = (v) => top + ph - (v / max) * ph;
  let g = frame({ L, top, pw, ph, ys, yfmt: (v) => fmt(v, unit), xs: timeTicks(spec.timeframe, pw), arrows: true });
  if (t.yLabel) g += `<text transform="rotate(-90)" x="${-(top + ph / 2)}" y="10" text-anchor="middle" class="ax">${esc(t.yLabel)}</text>`;
  (t.thresholds ?? []).forEach((v, k) => { if (v <= max) g += `<line x1="${L}" x2="${L + pw}" y1="${Y(v)}" y2="${Y(v)}" class="thr" style="stroke:${STATUS[(t.good === "up") === !k ? "crit" : "warn"]}"><title>Threshold ${fmt(v, unit)}</title></line>`; });
  if (bars) {
    const bw = pw / n;
    for (let i = 0; i < n; i++) {
      let acc = 0;
      ser.forEach((s, k) => {
        const y0 = Y(acc), y1 = Y((acc += s.v[i]));
        g += `<rect x="${X(i) - bw / 2 + 1}" y="${y1}" width="${Math.max(1, bw - 2)}" height="${Math.max(0, y0 - y1 - (k ? 1 : 0))}" style="fill:${col(k)}"><title>${esc(s.name)}: ${fmt(s.v[i], unit)}</title></rect>`;
      });
    }
  } else {
    const bw = pw / n;
    ser.forEach((s, k) => { if (s.geometry === "bar") s.v.forEach((v, i) => { g += `<rect x="${X(i) - bw / 2 + 0.5}" y="${Y(v)}" width="${Math.max(1, bw - 1)}" height="${Y(0) - Y(v)}" style="fill:${col(k)}"><title>${esc(s.name)}: ${fmt(v, unit)}</title></rect>`; }); });
    ser.forEach((s, k) => {
      if (s.geometry === "bar") return;
      const xy = s.v.map((v, i) => [+X(i).toFixed(1), +Y(v).toFixed(1)]), pts = xy.map((q) => q.join(","));
      if (band) {
        const hi = s.v.map((v, i) => `${X(i).toFixed(1)},${Y(v * (1 + band)).toFixed(1)}`);
        const lo = s.v.map((v, i) => `${X(i).toFixed(1)},${Y(v * (1 - band)).toFixed(1)}`).reverse();
        g += `<polygon points="${[...hi, ...lo].join(" ")}" style="fill:${col(k)};opacity:.25"/>`;
      }
      if (t.viz === "areaChart") g += `<polygon points="${L},${Y(0)} ${pts.join(" ")} ${L + pw},${Y(0)}" style="fill:${col(k)};opacity:.25"/>`;
      g += `<path d="${t.curve === "smooth" ? smooth(xy) : `M${pts.join("L")}`}" class="line" style="stroke:${col(k)}"><title>${esc(s.name)}: last ${fmt(s.v.at(-1), unit)}</title></path>`;
    });
  }
  const names = ser.map((s) => s.name);
  return right ? `<div class="lr">${svg(W, h, g)}${legend(names, "legend col")}</div>` : svg(W, h, g) + (lg === "bottom" ? legend(names) : "");
}

// Catmull-Rom through the points, as cubic Béziers (Strato's "smooth" curve)
const smooth = (p) => p.map((q, i) => {
  if (!i) return `M${q[0]},${q[1]}`;
  const a = p[i - 2] ?? p[i - 1], b = p[i - 1], d = p[i + 1] ?? q, c = (v) => v.toFixed(1);
  return `C${c(b[0] + (q[0] - a[0]) / 6)},${c(b[1] + (q[1] - a[1]) / 6)} ${c(q[0] - (d[0] - b[0]) / 6)},${c(q[1] - (d[1] - b[1]) / 6)} ${q[0]},${q[1]}`;
}).join("");

function catBars(t, W, H) {
  if (t.layout === "vertical") return columns(t, W, H);
  const max = Math.max(...t.bars.map((b) => b[1]));
  return `<div class="bars">${t.bars.map(([l, v]) => `<div class="row2" title="${esc(l)}: ${esc(fmt(v, t.unit))}"><span class="lbl">${esc(l)}</span>
    <span class="track"><span style="width:${(v / max) * 100}%"></span></span><span class="val">${esc(fmt(v, t.unit))}</span></div>`).join("")}</div>`;
}

function columns(t, W, H) {
  const n = t.bars.length, max = niceMax(Math.max(...t.bars.map((b) => b[1]))), top = 8, ph = H - top - 22, ys = yTicks(max, ph);
  const L = 12 + 6.5 * Math.max(...ys.map((v) => fmt(v, t.unit).length)), pw = W - L - 4, bw = pw / n, chars = Math.max(3, Math.floor(bw / 6.5));
  let g = frame({ L, top, pw, ph, ys, yfmt: (v) => fmt(v, t.unit), xs: [] });
  t.bars.forEach(([l, v], i) => {
    const h = (v / max) * ph, x = L + i * bw + bw * 0.15;
    g += `<rect x="${x}" y="${top + ph - h}" width="${bw * 0.7}" height="${h}" rx="2" style="fill:var(--s1)"><title>${esc(l)}: ${esc(fmt(v, t.unit))}</title></rect>`;
    g += txt(L + i * bw + bw / 2, top + ph + 15, l.length > chars ? l.slice(0, chars - 1) + "…" : l, "middle");
  });
  return svg(W, H, g);
}

function arcPath(cx, cy, r, ri, a0, a1) {
  a1 = Math.min(a1, a0 + Math.PI * 2 - 1e-4);
  const p = (rad, a) => `${(cx + rad * Math.sin(a)).toFixed(2)},${(cy - rad * Math.cos(a)).toFixed(2)}`, big = a1 - a0 > Math.PI ? 1 : 0;
  return ri ? `M${p(r, a0)}A${r},${r} 0 ${big} 1 ${p(r, a1)}L${p(ri, a1)}A${ri},${ri} 0 ${big} 0 ${p(ri, a0)}Z`
    : `M${cx},${cy}L${p(r, a0)}A${r},${r} 0 ${big} 1 ${p(r, a1)}Z`;
}

function pie(t, W, H) {
  const tot = t.slices.reduce((a, s) => a + s[1], 0), d = Math.min(H, W * 0.5), r = d / 2 - 2, ri = t.viz === "donutChart" ? r * 0.62 : 0;
  let a = 0;
  const g = t.slices.map(([l, v], i) => { const a0 = a; a += (v / tot) * Math.PI * 2;
    return `<path d="${arcPath(d / 2, d / 2, r, ri, a0, a)}" class="slice" style="fill:${col(i)}"><title>${esc(l)}: ${esc(fmt(v, t.unit))} (${((v / tot) * 100).toFixed(1)}%)</title></path>`; }).join("")
    + (ri ? txt(d / 2, d / 2 + 6, t.center ?? fmt(tot, t.unit), "middle", "center") : "");
  if (t.legend === "hidden") return `<div class="pie" style="justify-content:center">${svg(d, d, g)}</div>`;
  return `<div class="pie">${svg(d, d, g)}<div class="plegend">${t.slices.map(([l, v], i) =>
    `<span><i style="background:${col(i)}"></i>${esc(l)}<b>${t.valueType === "absolute" ? esc(fmt(v, t.unit)) : `${((v / tot) * 100).toFixed(0)}%`}</b></span>`).join("")}</div></div>`;
}

function single(t, W, H) {
  const num = parseFloat(t.value), s = status(t, typeof t.value === "number" ? t.value : num);
  const down = String(t.delta ?? "").trim().startsWith("-"), good = (t.good ?? "up") === (down ? "down" : "up");
  const spark = t.sparkline !== false && Number.isFinite(num) && H > 90;
  let sp = "";
  if (spark) {
    const v = gen({ base: num, noise: 0.08, trend: t.trend ?? 0 }, 30, rng(t.title)), mx = Math.max(...v) * 1.05, mn = Math.min(...v) * 0.95, sh = Math.min(40, H * 0.3);
    sp = svg(W, sh, `<polyline class="line" style="stroke:${t.colorTarget === "background" && s ? "currentColor" : s ? STATUS[s] : col(0)}" points="${v.map((x, i) => `${((i / 29) * W).toFixed(1)},${(sh - 2 - ((x - mn) / (mx - mn)) * (sh - 4)).toFixed(1)}`).join(" ")}"/>`);
  }
  const shown = fmt(t.value, t.unit), cut = shown.lastIndexOf(" "), [n, u] = cut > 0 ? [shown.slice(0, cut), shown.slice(cut + 1)] : [shown, ""];
  const bg = t.colorTarget === "background" && s;
  return `<div class="single"><div class="big" style="font-size:${Math.min(48, Math.max(20, (H - (spark ? 40 : 0)) * 0.46))}px${s && !bg ? `;color:${INK[s]}` : ""}">${esc(n)}${u ? `<small>${esc(u)}</small>` : ""}</div>
    <div class="sub">${t.delta ? `<span style="${bg ? "" : `color:${good ? INK.ok : INK.crit}`}">${down ? "▼" : "▲"} ${esc(t.delta)}</span>` : ""}${statusChip(s)}${t.caption ? `<span>${esc(t.caption)}</span>` : ""}</div></div>${sp}`;
}

function meter(t) {
  const max = t.max ?? 100, s = status(t, t.value), pct = Math.min(100, (t.value / max) * 100);
  const ticks = (t.thresholds ?? []).map((v) => `<i style="left:${(v / max) * 100}%"></i>`).join("");
  return `<div class="single"><div class="big" style="font-size:30px">${esc(fmt(t.value, t.unit))}<small> / ${esc(fmt(max, t.unit))}</small></div>
    <div class="meter"><span style="width:${pct}%;background:${s ? STATUS[s] : col(0)}"></span>${ticks}</div><div class="sub">${statusChip(s)}${t.caption ? `<span>${esc(t.caption)}</span>` : ""}</div></div>`;
}

function gauge(t, W, H) {
  const max = t.max ?? 100, s = status(t, t.value), r = Math.min(W / 2, H - 44) - 4, cx = W / 2, cy = r + 6, sw = Math.max(8, r * 0.18);
  const f = Math.min(1, t.value / max), A = (u) => -Math.PI / 2 + u * Math.PI;
  const g = `<path d="${arcPath(cx, cy, r, r - sw, A(0), A(1))}" class="gtrack"/><path d="${arcPath(cx, cy, r, r - sw, A(0), A(f))}" style="fill:${s ? STATUS[s] : col(0)}"/>`
    + txt(cx, cy - 4, fmt(t.value, t.unit), "middle", "center") + txt(cx - r + sw / 2, cy + 16, fmt(0, t.unit), "middle") + txt(cx + r - sw / 2, cy + 16, fmt(max, t.unit), "middle");
  return `<div class="center-col">${svg(W, cy + 22, g)}<div class="sub">${statusChip(s)}</div></div>`;
}

function table(t) {
  const cols = t.columns ?? t.rows[0].map((_, i) => `Column ${i + 1}`);
  const cell = (c) => STATUS[c] ? statusChip(c) : esc(c);
  return `<table class="data"><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
    <tbody>${t.rows.map((r) => `<tr>${r.map((c) => `<td>${cell(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function honeycomb(t, W, H) {
  const r0 = rng(t.title);
  const cells = Array.isArray(t.cells) ? t.cells.map((c) => (typeof c === "string" ? { label: c, status: "ok" } : c))
    : Array.from({ length: t.count ?? 40 }, (_, i) => ({ label: `${t.cellLabel ?? "Entity"} ${i + 1}`, status: "ok" }));
  if (!Array.isArray(t.cells)) {
    const idx = cells.map((_, i) => i).sort(() => r0() - 0.5);
    idx.slice(0, t.crit ?? 0).forEach((i) => (cells[i].status = "crit"));
    idx.slice(t.crit ?? 0, (t.crit ?? 0) + (t.warn ?? 0)).forEach((i) => (cells[i].status = "warn"));
  }
  const N = cells.length, S3 = Math.sqrt(3);
  let best = { r: 0, c: 1 };
  for (let c = 1; c <= N; c++) { const rows = Math.ceil(N / c), r = Math.min(W / (c * S3 + S3 / 2), H / (rows * 1.5 + 0.5)); if (r > best.r) best = { r, c }; }
  const { r, c } = best, lbl = (cell, cx, cy, w) => t.labels && cell.label.length * 7 <= w - 8 ? `<text x="${cx}" y="${cy + 4}" text-anchor="middle" class="onfill">${esc(cell.label)}</text>` : "";
  if (t.shape === "square") {
    const cs = Math.max(...Array.from({ length: N }, (_, k) => Math.min(W / (k + 1), H / Math.ceil(N / (k + 1))))), per = Math.max(1, Math.floor(W / cs));
    return svg(W, H, cells.map((cell, i) => { const x = (i % per) * cs, y = Math.floor(i / per) * cs;
      return `<rect x="${x + 1}" y="${y + 1}" width="${cs - 2}" height="${cs - 2}" rx="2" style="fill:${STATUS[cell.status] ?? col(0)}"><title>${esc(cell.label)}: ${STATUS_LABEL[cell.status] ?? cell.status}</title></rect>${lbl(cell, x + cs / 2, y + cs / 2, cs)}`; }).join(""));
  }
  const g = cells.map((cell, i) => {
    const row = Math.floor(i / c), cx = (i % c) * S3 * r + (row % 2) * (S3 * r) / 2 + (S3 * r) / 2, cy = row * 1.5 * r + r;
    const pts = Array.from({ length: 6 }, (_, k) => { const a = (Math.PI / 3) * k + Math.PI / 6; return `${(cx + r * 0.94 * Math.cos(a)).toFixed(1)},${(cy + r * 0.94 * Math.sin(a)).toFixed(1)}`; });
    return `<polygon points="${pts.join(" ")}" style="fill:${STATUS[cell.status] ?? col(0)}"><title>${esc(cell.label)}: ${STATUS_LABEL[cell.status] ?? cell.status}</title></polygon>${lbl(cell, cx, cy, S3 * r)}`;
  }).join("");
  return svg(W, H, g);
}

function heatmap(t, W, H, spec) {
  const r = rng(t.title), rows = t.rows, nc = Array.isArray(t.cols) ? t.cols.length : t.cols ?? 24;
  const vals = t.values ?? rows.map((_, i) => Array.from({ length: nc }, (_, j) => Math.max(0, 0.35 + 0.35 * Math.sin((j / nc) * Math.PI * 2 + i) + (r() - 0.5) * 0.4)));
  const mx = Math.max(...vals.flat()), L = 96, B = 18, cw = (W - L) / nc, ch = (H - B) / rows.length;
  let g = rows.map((l, i) => txt(L - 8, i * ch + ch / 2 + 4, l, "end")).join("");
  vals.forEach((rv, i) => rv.forEach((v, j) => { g += `<rect x="${L + j * cw + 1}" y="${i * ch + 1}" width="${cw - 2}" height="${ch - 2}" rx="2" style="fill:var(--seq${1 + Math.round((1 - v / mx) * 8)})"><title>${esc(rows[i])} × ${esc(Array.isArray(t.cols) ? t.cols[j] : `#${j + 1}`)}: ${fmt(v, t.unit)}</title></rect>`; }));
    if (Array.isArray(t.cols)) { const step = Math.ceil(nc / Math.max(1, Math.floor((W - L) / 60))); t.cols.forEach((s, j) => { if (!(j % step)) g += txt(L + (j + 0.5) * cw, H - 4, s, "middle"); }); }
  else g += timeTicks(spec.timeframe, W - L).map(({ f, label }) => txt(L + f * (W - L), H - 4, label, "middle")).join("");
  return svg(W, H, g);
}

function histogram(t, W, H) {
  const n = t.buckets.length, max = niceMax(Math.max(...t.buckets.map((b) => b[1]))), top = 8, ph = H - top - 22, ys = yTicks(max, ph);
  const L = 12 + 6.5 * Math.max(...ys.map((v) => fmt(v).length)), pw = W - L - 4, bw = pw / n, step = Math.ceil(n / Math.max(1, Math.floor(pw / 56)));
  let g = frame({ L, top, pw, ph, ys, yfmt: fmt, xs: [] });
  t.buckets.forEach(([l, v], i) => {
    const h = (v / max) * ph;
    g += `<rect x="${L + i * bw + 1}" y="${top + ph - h}" width="${bw - 2}" height="${h}" style="fill:var(--s1)"><title>${esc(l)}: ${fmt(v)}</title></rect>`;
    if (!(i % step)) g += txt(L + i * bw + bw / 2, top + ph + 15, l, "middle");
  });
  return svg(W, H, g);
}

function scatter(t, W, H) {
  const r = rng(t.title), pts = t.points ?? Array.from({ length: t.count ?? 80 }, () => { const x = r(); return [x * 100, Math.max(0, x * 60 + (r() - 0.5) * 40 + 20)]; });
  const mx = niceMax(Math.max(...pts.map((p) => p[0]))), my = niceMax(Math.max(...pts.map((p) => p[1]))), top = 8, ph = H - top - 36, ys = yTicks(my, ph);
  const L = 12 + 6.5 * Math.max(...ys.map((v) => fmt(v).length)), pw = W - L - 4;
  const xs = [0.25, 0.5, 0.75].map((f) => ({ f, label: fmt(mx * f) }));
  let g = frame({ L, top, pw, ph, ys, yfmt: fmt, xs });
  g += pts.map(([x, y]) => `<circle cx="${L + (x / mx) * pw}" cy="${top + ph - (y / my) * ph}" r="3.5" class="dot"><title>${fmt(x)}, ${fmt(y)}</title></circle>`).join("");
  g += txt(L + pw / 2, H - 2, t.xLabel ?? "", "middle");
  return svg(W, H, g);
}

// Split by weight into two halves along the longer side, recursively
function treemap(t, W, H) {
  let g = "";
  const sum = (a) => a.reduce((x, b) => x + b[1], 0);
  const place = (arr, x, y, w, h) => {
    if (arr.length === 1) {
      const [l, v] = arr[0], fits = w > 48 && h > 30;
      g += `<rect x="${x + 1}" y="${y + 1}" width="${Math.max(0, w - 2)}" height="${Math.max(0, h - 2)}" rx="2" style="fill:var(--s1)"><title>${esc(l)}: ${esc(fmt(v, t.unit))}</title></rect>`;
      if (fits) g += `<text x="${x + 8}" y="${y + 18}" class="onfill">${esc(l.length > w / 7 ? l.slice(0, Math.floor(w / 7) - 1) + "…" : l)}</text><text x="${x + 8}" y="${y + 33}" class="onfill sm">${esc(fmt(v, t.unit))}</text>`;
      return;
    }
    const tot = sum(arr); let m = 1, acc = arr[0][1];
    while (m < arr.length - 1 && acc + arr[m][1] <= tot / 2) acc += arr[m++][1];
    const f = acc / tot;
    if (w >= h) { place(arr.slice(0, m), x, y, w * f, h); place(arr.slice(m), x + w * f, y, w * (1 - f), h); }
    else { place(arr.slice(0, m), x, y, w, h * f); place(arr.slice(m), x, y + h * f, w, h * (1 - f)); }
  };
  place([...t.items].sort((a, b) => b[1] - a[1]), 0, 0, W, H);
  return svg(W, H, g);
}

function markdown(text = "") {
  return esc(text).split("\n").map((l) => {
    const b = l.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`(.+?)`/g, "<code>$1</code>");
    const m = /^(#{1,3})\s+(.*)/.exec(b);
    return m ? `<h${m[1].length + 1}>${m[2]}</h${m[1].length + 1}>` : b.startsWith("- ") ? `<li>${b.slice(2)}</li>` : b ? `<p>${b}</p>` : "";
  }).join("");
}

function body(t, W, H, spec) {
  if (TIME.includes(t.viz)) return timeChart(t, W, H, spec);
  if (TABLES.includes(t.viz)) return table(t);
  if (MAPS.includes(t.viz)) return `<div class="placeholder">Map visualization · ${t.viz}<small>${esc(t.data)}</small></div>`;
  if (t.viz === "davis") return `<div class="placeholder">Davis analyzer result<small>${esc(t.data)}</small></div>`;
  return { categoricalBarChart: catBars, pieChart: pie, donutChart: pie, singleValue: single, meterBar: meter, gauge,
    honeycomb, heatmap: (a, b, c) => heatmap(a, b, c, spec), histogram, scatterplot: scatter, treemap }[t.viz](t, W, H);
}

// ---------- page ----------

export function render(spec) {
  const errs = [...validate(spec)];
  if (!errs.length) errs.push(...layout(spec.tiles));
  if (errs.length) throw new Error(`Fix these:\n- ${errs.join("\n- ")}`);
  let num = 0;
  const tiles = spec.tiles.map((t) => {
    const tw = t.w * COLW + (t.w - 1) * GAP, th = t.h * ROW + (t.h - 1) * GAP, pos = `grid-column:${t.x + 1}/span ${t.w};grid-row:${t.y + 1}/span ${t.h}`;
    if (t.viz === "markdown") return `<section class="md" style="${pos}">${markdown(t.text)}</section>`;
    t.n = ++num;
    const W = Math.floor(tw - 2 * PAD), H = Math.floor(th - HEAD - PAD);
    const fill = t.viz === "singleValue" && t.colorTarget === "background" && status(t, typeof t.value === "number" ? t.value : parseFloat(t.value));
    return `<section class="tile${fill ? " filled" : ""}" style="${pos}${fill ? `;background:${STATUS[fill]}` : ""}"><header><h3 title="${esc(t.data)}">${esc(t.title)}</h3>${t.description ? `<span class="info" title="${esc(t.description)}">${ICON.info}</span>` : ""}${t.timeframe ? `<span class="ttf">${ICON.clock}${esc(t.timeframe)}</span>` : ""}</header>
      <div class="body" style="height:${H}px">${body(t, W, H, spec)}</div></section>`;
  }).join("\n");
  const rows = spec.tiles.filter((t) => t.n).map((t) => `<tr><td>${esc(t.title)}</td><td><code>${t.viz}</code></td>
    <td>x${t.x} y${t.y} · ${t.w}×${t.h}</td><td>${esc(t.data)}</td><td>${esc(t.notes ?? "")}</td></tr>`).join("");
  const vars = (spec.variables ?? []).map((v) => `<label class="var"><span>${esc(v.name)}</span><button class="btn outline">${esc([v.value ?? "All"].flat()[0])}${[v.value].flat().length > 1 ? `<span class="more">+${[v.value].flat().length - 1}</span>` : ""}${ICON.chev}</button></label>`).join("");
  const css = readFileSync(new URL("../assets/strato.css", import.meta.url), "utf8");
  const tf = esc(spec.timeframe ?? "Last 2 hours");
  return `<!DOCTYPE html>
<html lang="en" data-theme="${spec.theme === "light" ? "light" : "dark"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(spec.title)} · dashboard mockup</title>
<style>
${css}
:root{--page:var(--dt-colors-background-base-default);--tile:var(--dt-colors-background-surface-default);--tx:var(--dt-colors-text-neutral-default);--tx2:var(--dt-colors-text-neutral-subdued);
--bd:var(--dt-colors-border-neutral-default);--grid:var(--dt-colors-border-neutral-subdued);--primary:var(--dt-colors-text-primary-default);
${SERIES.map((c, i) => `--s${i + 1}:var(--dt-colors-charts-categorical-color-${c}-default);`).join("")}
${Array.from({ length: 9 }, (_, i) => `--seq${i + 1}:var(--dt-colors-charts-sequential-blue-color-0${9 - i}-default);`).join("")}
color-scheme:dark;color:var(--tx);background:var(--page)}
html[data-theme="light"]{color-scheme:light;${Array.from({ length: 9 }, (_, i) => `--seq${i + 1}:var(--dt-colors-charts-sequential-blue-color-0${i + 1}-default);`).join("")}}
body{margin:0;overflow-x:auto;font-family:var(--dt-typography-text-base-default-family);font-size:var(--dt-typography-text-base-default-size);line-height:var(--dt-typography-text-base-default-line-height)}
.wrap{width:${CANVAS}px;padding:0 16px 32px}
.frame{display:flex;flex-direction:column;gap:6px;padding:8px 0 28px}
.row{display:flex;align-items:center;gap:8px;min-height:32px}.row .sp{flex:1}.row.vars{align-items:flex-end;gap:12px}
.btn{display:inline-flex;align-items:center;gap:8px;height:32px;padding:0 10px;border:0;border-radius:var(--dt-borders-radius-field-default);background:transparent;color:var(--tx);font:inherit;font-weight:500;cursor:pointer;white-space:nowrap}
.btn:hover{background:var(--dt-colors-background-field-neutral-emphasized)}.btn.icon{width:32px;padding:0;justify-content:center}.btn.outline{box-shadow:inset 0 0 0 1px var(--bd)}
.btn.side{width:20px;margin-left:-16px}.btn.title{padding:0 6px}
.group{display:inline-flex;border-radius:var(--dt-borders-radius-field-default);box-shadow:inset 0 0 0 1px var(--bd)}.group .btn{border-radius:0}.group .btn+.btn{box-shadow:inset 1px 0 0 var(--bd)}
.group .btn:first-child{border-radius:var(--dt-borders-radius-field-default) 0 0 var(--dt-borders-radius-field-default)}.group .btn:last-child{border-radius:0 var(--dt-borders-radius-field-default) var(--dt-borders-radius-field-default) 0}
.ico{display:inline-flex;color:var(--tx2);padding:0 4px}
.mock{font-size:12px;font-weight:500;color:var(--primary);background:var(--dt-colors-background-container-primary-default);border-radius:var(--dt-borders-radius-field-default);padding:2px 8px;margin-left:4px}
.var{display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:500}.var .btn{padding:0 8px 0 12px}
svg.i{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;display:inline-block;flex:none}
.dash{display:grid;grid-template-columns:repeat(${COLS},${COLW}px);grid-auto-rows:${ROW}px;gap:${GAP}px;padding-bottom:24px}
.tile{background:var(--tile);border-radius:var(--dt-borders-radius-container-default);box-shadow:var(--dt-box-shadows-surface-flat-rest);overflow:hidden;display:flex;flex-direction:column}
.tile header{height:${HEAD}px;display:flex;align-items:flex-end;padding:0 ${PAD}px 6px;flex:none;box-sizing:border-box}
.tile header{gap:6px}.info{display:inline-flex;color:var(--tx2);cursor:help}.ttf{margin-left:auto;display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--tx2);white-space:nowrap}
.filled,.filled .ax,.filled .sub,.filled .big small,.filled .info,.filled .ttf{color:var(--page)}.filled .chip{color:inherit}.filled .chip i{box-shadow:0 0 0 1px var(--page)}
.onfill{fill:var(--page);font-size:12px;font-weight:500;pointer-events:none}.onfill.sm{font-weight:400}.thr{stroke-width:1.5;stroke-dasharray:4 3}
.lr{display:flex;gap:12px;align-items:flex-start}.legend.col{flex-direction:column;gap:6px;padding-top:8px;min-width:0}.more{font-size:12px;color:var(--tx2)}
.tile h3{margin:0;font-size:14px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:help}
.body{padding:0 ${PAD}px;overflow:auto;display:flex;flex-direction:column}
.md{background:var(--tile);border-radius:var(--dt-borders-radius-container-default);padding:4px 8px;overflow:hidden}
.md h2,.md h3,.md h4{margin:0 0 6px;font-weight:600;line-height:1.2}.md h2{font-size:28px;padding-bottom:6px;border-bottom:1px solid var(--bd)}
.md h3{font-size:20px;padding-bottom:4px;border-bottom:1px solid var(--bd)}.md h4{font-size:16px}.md p,.md li{margin:2px 0}
svg{display:block;overflow:visible}.ax{font-size:12px;fill:var(--tx2)}.center{font-size:20px;font-weight:500;fill:var(--tx)}
.grid{stroke:var(--grid);stroke-width:1}.axis{fill:none;stroke:var(--tx2);stroke-width:1}.pan{fill:none;stroke:var(--tx);stroke-width:1.2;stroke-linecap:round;stroke-linejoin:round}
.line{fill:none;stroke-width:1.5;stroke-linejoin:round}.slice{stroke:var(--tile);stroke-width:2}.gtrack{fill:var(--dt-colors-background-field-neutral-emphasized)}
.dot{fill:var(--s1);fill-opacity:.8;stroke:var(--tile);stroke-width:1}
.legend,.plegend{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:12px;color:var(--tx);padding-top:6px}
.legend i,.plegend i{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:6px;vertical-align:0}
.pie{display:flex;gap:20px;align-items:center;height:100%}.plegend{flex-direction:column;padding:0}.plegend b{margin-left:8px;color:var(--tx2);font-weight:400}
.bars{display:flex;flex-direction:column;gap:8px;font-size:12px}.row2{display:grid;grid-template-columns:32% 1fr 64px;gap:8px;align-items:center}
.lbl{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.val{text-align:right;font-variant-numeric:tabular-nums}
.track{height:8px;background:var(--dt-colors-background-field-neutral-emphasized);border-radius:2px;overflow:hidden;display:block}.track span{display:block;height:100%;background:var(--s1);border-radius:0 2px 2px 0}
.single{display:flex;flex-direction:column;justify-content:center;align-items:center;flex:1;gap:4px;text-align:center}
.big{font-weight:var(--dt-typography-display-level-3-weight);font-family:var(--dt-typography-display-level-3-family);line-height:1.1;font-variant-numeric:tabular-nums}.big small{font-size:.45em;color:var(--tx2);font-weight:400;margin-left:4px}
.sub{display:flex;gap:12px;font-size:12px;color:var(--tx2);align-items:center;flex-wrap:wrap;justify-content:center}
.chip{color:var(--c);font-size:12px;font-weight:500;display:inline-flex;align-items:center;gap:5px}.chip i{width:8px;height:8px;border-radius:50%;display:inline-block}
.meter{position:relative;height:10px;width:100%;background:var(--dt-colors-background-field-neutral-emphasized);border-radius:2px}.meter span{display:block;height:100%;border-radius:2px}.meter i{position:absolute;top:-3px;bottom:-3px;width:2px;background:var(--tx2)}
.center-col{display:flex;flex-direction:column;align-items:center}
table.data{width:100%;border-collapse:collapse;font-size:12px}table.data th{text-align:left;color:var(--tx2);font-weight:500;position:sticky;top:0;background:var(--tile)}
table.data th,table.data td{padding:6px 8px;border-bottom:1px solid var(--grid);white-space:nowrap}
.placeholder{flex:1;border-radius:var(--dt-borders-radius-container-default);background:var(--dt-colors-background-field-neutral-emphasized);display:flex;flex-direction:column;align-items:center;justify-content:center;color:var(--tx2);gap:6px;margin-bottom:4px;text-align:center;padding:8px}
.placeholder small{font-size:12px;max-width:80%}
.spec{padding:8px 0 0;border-top:1px dashed var(--bd)}.spec h2{font-size:16px;font-weight:600;margin:16px 0 4px}.spec p{margin:0 0 12px;color:var(--tx2)}
.spec table{width:100%;border-collapse:collapse;font-size:13px;background:var(--tile);border-radius:var(--dt-borders-radius-container-default);overflow:hidden}
.spec th,.spec td{text-align:left;padding:8px 12px;border-bottom:1px solid var(--grid);vertical-align:top}.spec th{color:var(--tx2);font-weight:500}
code{font-family:var(--dt-typography-code-small-default-family);font-size:12px}
</style></head><body><div class="wrap">
<header class="frame">
<div class="row"><button class="btn icon side">${ICON.chevR}</button><button class="btn title">${esc(spec.title)}${ICON.chev}</button><span class="ico" title="Saved">${ICON.cloud}</span>
<span class="group"><button class="btn">${ICON.lock}Share</button><button class="btn icon">${ICON.chev}</button></span><span class="mock">Mockup · sample data</span><span class="sp"></span>
<button class="btn icon outline" title="Add">${ICON.plus}</button><button class="btn outline" title="Segments">${ICON.cube}${ICON.chev}</button>
<span class="group"><button class="btn">${ICON.clock}${tf}${ICON.chev}</button><button class="btn icon">${ICON.chevL}</button><button class="btn icon">${ICON.chevR}</button></span>
<span class="group"><button class="btn">${ICON.auto}Off${ICON.chev}</button><button class="btn icon" title="Refresh">${ICON.refresh}</button></span>
<button class="btn icon" title="Full screen">${ICON.focus}</button>
<button class="btn icon" title="Settings (mockup: switches light / dark)" onclick="document.documentElement.dataset.theme=document.documentElement.dataset.theme==='light'?'dark':'light'">${ICON.gear}</button></div>
<div class="row vars"><button class="btn" title="Filters">${ICON.filter}${ICON.chev}</button>${vars}</div>
</header>
<main class="dash">
${tiles}
</main>
<section class="spec"><h2>Mockup notes</h2>${spec.description ? `<p>${esc(spec.description)}</p>` : ""}
<table><thead><tr><th>Tile</th><th>Visualization</th><th>Layout</th><th>Data</th><th>Notes</th></tr></thead><tbody>${rows}</tbody></table></section>
</div></body></html>`;
}

// Series take Strato categorical colour 07 first (the teal Dashboards uses for a single series), then the rest in Strato order.
const SERIES = ["07", "01", "02", "03", "04", "05", "06", "08"];

// generic line icons, drawn here (no icon font or remote assets in a self-contained page)
const i = (d) => `<svg class="i" viewBox="0 0 16 16">${d}</svg>`;
const ICON = {
  chev: i('<path d="M4.5 6.5 8 10l3.5-3.5"/>'),
  chevL: i('<path d="M9.5 4.5 6 8l3.5 3.5"/>'),
  chevR: i('<path d="M6.5 4.5 10 8l-3.5 3.5"/>'),
  cloud: i('<path d="M4.5 12.5h7a3 3 0 0 0 .3-6 4 4 0 0 0-7.6 1A2.5 2.5 0 0 0 4.5 12.5z"/>'),
  lock: i('<rect x="3.5" y="7" width="9" height="6.5" rx="1"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>'),
  plus: i('<path d="M8 3v10M3 8h10"/>'),
  cube: i('<path d="M8 2 13.5 5v6L8 14l-5.5-3V5zM2.5 5 8 8l5.5-3M8 8v6"/>'),
  clock: i('<circle cx="8" cy="8" r="6"/><path d="M8 4.8V8l2.2 1.4"/>'),
  auto: i('<path d="M13.5 8A5.5 5.5 0 1 1 11.8 4M13.5 2.5V5H11"/><path d="M8 5.5V8l1.6 1"/>'),
  refresh: i('<path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.8h-2.8"/>'),
  focus: i('<path d="M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3"/><rect x="5.5" y="5.5" width="5" height="5" rx=".5"/>'),
  gear: i('<circle cx="8" cy="8" r="2"/><path d="M8 1.8v1.7M8 12.5v1.7M1.8 8h1.7M12.5 8h1.7M3.6 3.6l1.2 1.2M11.2 11.2l1.2 1.2M3.6 12.4l1.2-1.2M11.2 4.8l1.2-1.2"/><circle cx="8" cy="8" r="4.3"/>'),
  info: i('<circle cx="8" cy="8" r="6"/><path d="M8 7.3v3.7M8 5.2v.1"/>'),
  filter: i('<path d="M2.5 3h11L9.3 8.2V13l-2.6-1.2V8.2z"/>'),
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [inp, out = inp?.replace(/(\.mockup)?\.json$/, "") + ".html"] = process.argv.slice(2);
  if (!inp) { console.error("Usage: node render-mockup.mjs <spec.json> [out.html]"); process.exit(2); }
  let spec;
  try { spec = JSON.parse(readFileSync(inp, "utf8")); } catch (e) { console.error(`Cannot read ${inp}: ${e.message}`); process.exit(2); }
  try { writeFileSync(out, render(spec)); } catch (e) { console.error(e.message); process.exit(1); }
  console.log(out);
}
