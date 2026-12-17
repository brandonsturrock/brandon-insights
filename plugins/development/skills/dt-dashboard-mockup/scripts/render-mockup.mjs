#!/usr/bin/env node
// Render a dashboard mockup spec to one self-contained HTML page, and export it as an importable Gen3 dashboard.
// Usage: node render-mockup.mjs <slug>.mockup.json [--export]   → writes <slug>.html (and <slug>.dashboard.json with --export)
// The spec is a real dashboard document plus a "mock" block per data tile (sample result records and the real-query brief).
// Every option is checked against assets/options.json, harvested from live dashboards.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { leaves } from "./harvest-options.mjs";

const OPTIONS = JSON.parse(readFileSync(new URL("../assets/options.json", import.meta.url), "utf8"));
const COLS = 24, CANVAS = 1400, GAP = 8, ROW = 40, HEAD = 34, PAD = 12;
const COLW = (CANVAS - (COLS - 1) * GAP) / COLS;
const TIME = ["lineChart", "areaChart", "barChart"];
const TABLES = ["table", "recordView", "raw"];
const SUPPORTED = [...TIME, ...TABLES, "singleValue", "categoricalBarChart", "donutChart", "pieChart", "honeycomb", "gauge", "meterBar", "histogram", "heatmap", "scatterplot", "treemap"];
const UNSUPPORTED = { davis: "needs a Davis analyzer, not a query result", choropleth: "maps aren't drawn yet", bubbleMap: "maps aren't drawn yet", dotMap: "maps aren't drawn yet", connectionMap: "maps aren't drawn yet", bandChart: "no live dashboard uses it", topList: "legacy" };
const NOT_MOCKED = { rows: "collapsible rows", baseQueries: "base queries", annotations: "chart annotations" };
const QUERY_SETTINGS = { maxResultRecords: 1000, defaultScanLimitGbytes: 500, maxResultMegaBytes: 1, defaultSamplingRatio: 10, enableSampling: false };
const META = new Set(["timeframe", "interval"]);

// ---------- timeframes ----------

const UNIT_MIN = { s: 1 / 60, m: 1, h: 60, d: 1440, w: 10080, M: 43200, y: 525600 };
const UNIT_NAME = { s: "second", m: "minute", h: "hour", d: "day", w: "week", M: "month", y: "year" };
function timeframe(tf) {
  const m = /-\s*(\d+)\s*([smhdwMy])/.exec(tf?.from ?? "") ?? [, 2, "h"];
  return { mins: +m[1] * UNIT_MIN[m[2]], label: `Last ${+m[1] === 1 ? "" : `${m[1]} `}${UNIT_NAME[m[2]]}${+m[1] === 1 ? "" : "s"}`, from: `now()-${m[1]}${m[2]}` };
}
const tileTf = (spec, t) => timeframe(t.timeframe?.tileTimeframeEnabled ? t.timeframe.tileTimeframe : spec.content.settings?.defaultTimeframe?.value);
const intervalMins = (s) => { const m = /^(\d+)\s*([smhdw])$/.exec(String(s ?? "")); return m ? +m[1] * UNIT_MIN[m[2]] : null; };

// ---------- mock records ----------

function rng(seed) {
  let h = 2166136261;
  for (const c of String(seed)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}
function series({ base = 100, noise = 0.1, trend = 0, spike, decimals }, n, r) {
  let walk = 0;
  return Array.from({ length: n }, (_, i) => {
    walk = walk * 0.7 + (r() - 0.5) * 2 * noise;
    let v = base * (1 + (trend * i) / Math.max(1, n - 1) + walk);
    if (spike && Math.abs(i / Math.max(1, n - 1) - (spike.at ?? 0.7)) < 0.04) v *= spike.x ?? 2;
    const d = decimals ?? (base >= 100 ? 0 : 2);
    return +Math.max(0, v).toFixed(d);
  });
}
// {"gen": {...}} becomes a numeric array, one value per interval of the tile's timeframe
function expand(t, tf) {
  const r = rng(t.title ?? "");
  return (t.mock?.records ?? []).map((rec) => Object.fromEntries([...(rec.interval ? [["timeframe", tf.label]] : []), ...Object.entries(rec)].map(([k, v]) => {
    if (v && typeof v === "object" && v.gen) {
      const n = Math.min(500, Math.max(2, Math.round(tf.mins / (intervalMins(rec.interval) ?? tf.mins / 60))));
      return [k, series(v.gen, n, r)];
    }
    return [k, v];
  })));
}

// ---------- export: the real dashboard, with data-literal queries ----------

const ident = (k) => `\`${k.replace(/`/g, "``")}\``;
const lit = (v) => v === null || v === undefined ? "null" : typeof v === "string" ? JSON.stringify(v) : typeof v !== "object" ? String(v)
  : Array.isArray(v) ? `array(${v.map(lit).join(", ")})` : `record(${Object.entries(v).map(([k, x]) => `${ident(k)}=${lit(x)}`).join(", ")})`;
const isRange = (v) => v && typeof v === "object" && !Array.isArray(v) && "start" in v && "end" in v;

export function toQuery(t, rows, tf) {
  const head = `// Mockup sample data. Real query: ${String(t.mock.data).replace(/\n/g, " ")}\n`;
  const rangeKey = rows.length && Object.keys(rows[0]).find((k) => isRange(rows[0][k]));
  if (rangeKey) {
    const countKey = Object.keys(rows[0]).find((k) => typeof rows[0][k] === "number");
    const width = rows[0][rangeKey].end - rows[0][rangeKey].start;
    return `${head}data ${rows.map((r) => `record(__v=${(r[rangeKey].start + r[rangeKey].end) / 2}, __n=${r[countKey]})`).join(",\n  ")}\n| summarize ${ident(countKey)}=sum(__n), by:{${ident(rangeKey)}=range(__v, ${width})}`;
  }
  return `${head}data ${rows.map((r) => `record(${Object.entries(r).map(([k, v]) =>
    k === "timeframe" ? null : k === "interval" ? `timeframe=timeframe(from:${tf.from}, to:now()), interval=${v}` : `${ident(k)}=${lit(v)}`).filter(Boolean).join(", ")})`).join(",\n  ")}`;
}

export function toDashboard(spec) {
  const content = structuredClone(spec.content);
  for (const t of Object.values(content.tiles)) {
    if (!t.mock) continue;
    t.query = toQuery(t, expand(t, tileTf(spec, t)), tileTf(spec, t));
    t.visualizationSettings ??= {};
    t.querySettings ??= { ...QUERY_SETTINGS };
    delete t.mock;
  }
  return { name: spec.name, type: "dashboard", content };
}

// ---------- validation ----------

const fieldsOf = (rows) => [...new Set(rows.flatMap((r) => Object.keys(r)))];
// field references come as names, as JSON-encoded name arrays ('["a"]') or as arrays of names
const refNames = (v) => { if (Array.isArray(v)) return v.flatMap(refNames); try { const p = JSON.parse(v); if (Array.isArray(p)) return p.flatMap(refNames); } catch {} return [String(v)]; };

function checkPaths(obj, allowed, where, e, fields) {
  for (const [path, v] of leaves(obj)) {
    if (!path) continue;
    const opt = allowed[path];
    if (!opt) { e.push(`${where}: "${path}" isn't an option any live dashboard sets`); continue; }
    if (v == null) continue;
    if (opt.values && !opt.values.includes(v)) e.push(`${where}: ${path} = ${JSON.stringify(v)} isn't a real value; use one of ${opt.values.map((x) => JSON.stringify(x)).join(", ")}`);
    if (opt.field && fields && v !== "") for (const f of refNames(v)) if (!fields.includes(f)) e.push(`${where}: ${path} names field "${f}", which isn't in mock.records (${fields.join(", ")})`);
  }
}

export function validate(spec) {
  const e = [], c = spec.content;
  if (!spec.name) e.push(`name (the dashboard's title) is missing`);
  if (!TYPES[spec.mockup?.type]) e.push(`mockup.type must be one of ${Object.keys(TYPES).join(", ")} (references/dashboard-types.md)`);
  if (!c?.tiles || typeof c.tiles !== "object" || !Object.keys(c.tiles).length) return [...e, "content.tiles must be an object of tiles keyed by id"];
  if (!c.layouts) return [...e, "content.layouts is missing"];
  if (c.version !== 21) e.push(`content.version must be 21`);
  const { tiles, layouts, ...doc } = c;
  for (const k of Object.keys(NOT_MOCKED)) if (doc[k]?.length) e.push(`content.${k}: ${NOT_MOCKED[k]} aren't mocked; leave them out`);
  checkPaths(doc, OPTIONS.document, "content", e);
  for (const [id, t] of Object.entries(tiles)) {
    const n = `tile ${id}${t.title ? ` "${t.title}"` : ""}`, L = layouts[id];
    if (!L) e.push(`${n}: no layouts entry`);
    else {
      if (!(L.w >= 1 && L.x >= 0 && L.x + L.w <= COLS)) e.push(`${n}: x + w = ${L.x + L.w} is past column ${COLS}`);
      if (!(L.h >= 1 && L.y >= 0)) e.push(`${n}: needs y >= 0 and h >= 1`);
    }
    if (t.type === "markdown") {
      if (typeof t.content !== "string") e.push(`${n}: markdown needs "content"`);
      else if (L) { const need = markdownHeight(t.content, L.w * COLW + (L.w - 1) * GAP), rows = Math.ceil((need + GAP) / (ROW + GAP));
        if (rows > L.h) e.push(`${n}: markdown is cut off at h ${L.h} (tiles never scroll); make it h ${rows}`); }
      continue;
    }
    if (t.type !== "data") { e.push(`${n}: type "${t.type}" isn't mocked; use data or markdown`); continue; }
    if (UNSUPPORTED[t.visualization]) { e.push(`${n}: ${t.visualization} can't be mocked (${UNSUPPORTED[t.visualization]})`); continue; }
    if (!SUPPORTED.includes(t.visualization)) { e.push(`${n}: visualization "${t.visualization}" isn't one of ${SUPPORTED.join(", ")}`); continue; }
    if (t.query) e.push(`${n}: no "query" in a mockup; describe it in mock.data`);
    if (!t.mock?.data) e.push(`${n}: mock.data (what the real query returns, and from where) is missing`);
    if (!Array.isArray(t.mock?.records) || !t.mock.records.length) { e.push(`${n}: mock.records (sample result rows) is missing`); continue; }
    const { visualizationSettings: vs, mock, ...rest } = t;
    checkPaths(rest, OPTIONS.tile.data, n, e);
    const rows = expand(t, tileTf(spec, t));
    checkPaths(vs ?? {}, OPTIONS.viz[t.visualization].paths, n, e, fieldsOf(rows));
    try { model(t, rows); } catch (err) { e.push(`${n}: ${err.message}`); }
  }
  for (const id of Object.keys(layouts)) if (!tiles[id]) e.push(`layouts.${id} has no tile`);
  const occ = [];
  for (const [id, L] of Object.entries(layouts)) {
    if (!tiles[id] || !(L.w >= 1 && L.h >= 1)) continue;
    let hit = false;
    for (let r = L.y; r < L.y + L.h; r++) for (let x = L.x; x < Math.min(COLS, L.x + L.w); x++) { occ[r] ??= []; if (occ[r][x]) hit = occ[r][x]; occ[r][x] = id; }
    if (hit) e.push(`tile ${id} overlaps tile ${hit}`);
  }
  return e;
}

// ---------- per-type rules (references/dashboard-types.md): warnings, the render still succeeds ----------

const TYPES = {
  executive: { budget: [4, 14], banned: ["gauge", "histogram", "heatmap", "scatterplot", "honeycomb"], maxTableRows: 10 },
  devops: { budget: [12, 24], banned: ["gauge"] },
  errors: { budget: [8, 18], banned: ["gauge"] },
  "frontend-performance": { budget: [12, 24], banned: ["gauge"] },
  "page-level": { budget: [14, 28], banned: ["gauge"] },
};

// Organizational markdown: headings, rules, and lines or list items made only of links
const LINK = String.raw`\[[^\]]+\]\([^)]*\)`;
const ORG_LINE = new RegExp(String.raw`^(|#{1,6} .+|-{3,}|([-*] )?${LINK}(\s*[·|]?\s*${LINK})*)$`);

export function lint(spec) {
  const type = spec.mockup?.type, rule = TYPES[type], w = [];
  if (!rule) return w;
  const c = spec.content, data = Object.entries(c.tiles).filter(([, t]) => t.type === "data");
  const [lo, hi] = rule.budget;
  if (data.length < lo || data.length > hi) w.push(`${data.length} data tiles; ${type === "executive" ? "an" : "a"} ${type} dashboard has ${lo}-${hi}`);
  for (const [id, t] of Object.entries(c.tiles)) {
    const prose = t.type === "markdown" && String(t.content ?? "").split("\n").find((l) => !ORG_LINE.test(l.trim()));
    if (prose) w.push(`tile ${id}: markdown holds content ("${prose.trim().slice(0, 40)}"); markdown only heads sections or links to other dashboards, and every number or finding is a data tile`);
  }
  const top = Math.min(...data.map(([id]) => c.layouts[id].y));
  if (!data.some(([id, t]) => c.layouts[id].y === top && t.visualization === "singleValue")) w.push(`the first row of data tiles has no singleValue headline numbers`);
  for (const [id, t] of data) {
    const n = `tile ${id}${t.title ? ` "${t.title}"` : ""}`, v = t.visualization, rows = expand(t, tileTf(spec, t));
    if (rule.banned.includes(v)) w.push(`${n}: ${v} doesn't belong on a ${type} dashboard${v === "gauge" ? "; use meterBar or singleValue" : ""}`);
    if (v === "pieChart" || v === "donutChart") { const k = model(t, rows).slices.length; if (k > 4) w.push(`${n}: ${k} slices; a ${v} takes 2-4, use a sorted categoricalBarChart`); }
    if (rule.maxTableRows && TABLES.includes(v) && rows.length > rule.maxTableRows) w.push(`${n}: ${rows.length} rows; a ${type} table shows ${rule.maxTableRows} at most`);
    const duration = (t.visualizationSettings?.unitsOverrides ?? []).some((u) => u.unitCategory === "time");
    if (duration && /\b(avg|average|mean)\b/i.test(`${t.title ?? ""} ${t.mock?.data ?? ""} ${fieldsOf(rows).join(" ")}`)) w.push(`${n}: an average duration; show p75 (and p90 for the tail) instead`);
  }
  return w;
}

// ---------- settings helpers ----------

const get = (o, path) => path.split(".").reduce((a, k) => a?.[k], o);
const colorOf = (c) => typeof c === "string" ? c : c && typeof c === "object" ? Object.values(c)[0] : null;
const PALETTES = {
  categorical: ["07", "01", "02", "03", "04", "05", "06", "08", "09", "10", "11", "12", "13", "14", "15"].map((k) => `var(--dt-colors-charts-categorical-color-${k}-default)`),
  ...Object.fromEntries(["blue-steel", "purple-rain", "swamps", "fireplace", "aurora", "neon", "overdrive", "tide"].map((p) =>
    [p, [1, 2, 3, 4, 5, 6].map((k) => `var(--dt-colors-charts-categorical-themed-${p}-color-0${k}-default)`)])),
};
const palette = (name) => PALETTES[name] ?? (name && /^[a-z-]+$/.test(name) ? [9, 7, 5, 8, 6, 4, 3].map((k) => `var(--dt-colors-charts-sequential-${name}-color-0${k}-default, var(--dt-colors-charts-categorical-color-07-default))`) : PALETTES.categorical);
const STATUS = { ok: "var(--dt-colors-charts-status-ideal-default)", warn: "var(--dt-colors-charts-status-warning-default)", crit: "var(--dt-colors-charts-status-critical-default)" };

const CMP = { "=": (a, b) => a == b, "!=": (a, b) => a != b, "<": (a, b) => a < b, ">": (a, b) => a > b, "≤": (a, b) => a <= b, "≥": (a, b) => a >= b,
  "= *value*": (a, b) => String(a).includes(String(b)), "!= *value*": (a, b) => !String(a).includes(String(b)) };
// thresholds: last matching rule wins
function thresholdColor(vs, field, v) {
  let out = null;
  for (const th of vs?.thresholds ?? []) if (th.isEnabled !== false && th.field === field) for (const r of th.rules ?? []) if (r.value != null && v != null && CMP[r.comparator]?.(v, r.value)) out = colorOf(r.color);
  return out;
}

// unitsOverrides → formatter per field
const TIME_MS = { nanosecond: 1e-6, microsecond: 1e-3, millisecond: 1, second: 1e3, minute: 6e4, hour: 36e5, day: 864e5 };
const num = (x, d) => { const a = Math.abs(x); return x.toLocaleString("en-US", { maximumFractionDigits: d ?? (a >= 100 ? 0 : a >= 10 ? 1 : 2) }); };
function compact(v, d) {
  const a = Math.abs(v), [k, s] = a >= 1e9 ? [1e9, "B"] : a >= 1e6 ? [1e6, "M"] : a >= 1e4 ? [1e3, "k"] : [1, ""];
  return num(v / k, d) + s;
}
export function formatter(vs, field) {
  const u = (vs?.unitsOverrides ?? []).find((o) => o.identifier === field);
  return (v) => {
    if (typeof v !== "number") return v == null ? "" : String(v);
    if (!u) return compact(v);
    const d = u.decimals ?? undefined, sfx = u.suffix ? ` ${u.suffix}` : "";
    if (u.unitCategory === "time" && TIME_MS[u.baseUnit]) {
      if (v === 0) return "0";
      const ms = v * TIME_MS[u.baseUnit], to = u.displayUnit && TIME_MS[u.displayUnit] ? u.displayUnit : null;
      const [k, s] = to ? [TIME_MS[to], { millisecond: "ms", second: "s", minute: "min", hour: "h", day: "d", microsecond: "µs", nanosecond: "ns" }[to]]
        : ms >= 864e5 ? [864e5, "d"] : ms >= 36e5 ? [36e5, "h"] : ms >= 6e4 ? [6e4, "min"] : ms >= 1e3 ? [1e3, "s"] : ms >= 1 ? [1, "ms"] : [1e-3, "µs"];
      return `${num(ms / k, d)} ${s}${sfx}`;
    }
    if (u.unitCategory === "percentage") return `${num(v, d ?? 1)}%${sfx}`;
    if (u.unitCategory === "data" && u.baseUnit === "byte") { const p = v >= 1e9 ? [1e9, "GB"] : v >= 1e6 ? [1e6, "MB"] : v >= 1e3 ? [1e3, "kB"] : [1, "B"]; return `${num(v / p[0], d)} ${p[1]}${sfx}`; }
    if (u.unitCategory === "currency") return `$${compact(v, d)}${sfx}`;
    if (u.baseUnit === "count_per_second") return `${compact(v, d)}/s${sfx}`;
    return compact(v, d) + sfx;
  };
}

// ---------- data model: records + settings → what each chart draws (throws on a wrong data shape) ----------

// Timeseries arrays may hold null where a bucket has no data, as DQL returns them
const isNumArr = (v) => Array.isArray(v) && v.some((x) => typeof x === "number") && v.every((x) => x === null || typeof x === "number");
const kinds = (rows) => {
  const f = fieldsOf(rows).filter((k) => !META.has(k)), at = (k) => rows.find((r) => r[k] != null)?.[k];
  return { all: f, arr: f.filter((k) => isNumArr(at(k))), num: f.filter((k) => typeof at(k) === "number"), str: f.filter((k) => typeof at(k) === "string"), range: f.filter((k) => isRange(at(k))) };
};
const need = (ok, msg) => { if (!ok) throw new Error(msg); };

function model(t, rows) {
  const vs = t.visualizationSettings ?? {}, cs = vs.chartSettings ?? {}, k = kinds(rows), v = t.visualization;
  if (TIME.includes(v)) {
    need(rows.every((r) => r.interval && intervalMins(r.interval)), `${v} records need "interval" (e.g. "30m") and numeric arrays, the shape a timeseries query returns`);
    const values = cs.fieldMapping?.leftAxisValues?.length ? cs.fieldMapping.leftAxisValues : k.arr;
    need(values.length, `${v} needs at least one numeric array field ({"gen": {...}} or values)`);
    const dims = cs.fieldMapping?.leftAxisDimensions?.length ? cs.fieldMapping.leftAxisDimensions : k.str;
    const pal = palette(cs.colorPalette), list = [];
    for (const r of rows) for (const f of values) {
      const d = dims.map((x) => r[x]).filter((x) => x != null).join(", ");
      const name = values.length > 1 && d ? `${f}, ${d}` : d || f;
      const ov = (cs.seriesOverrides ?? []).find((o) => [o.seriesId].flat().includes(name) || [o.seriesId].flat().includes(f))?.override ?? {};
      list.push({ name, field: f, v: r[f], geometry: ov.geometry, color: colorOf(ov.color) ?? pal[list.length % pal.length] });
    }
    need(list.length <= 30, `${list.length} series; keep a chart to 30 at most`);
    return { series: list, fmt: formatter(vs, values[0]) };
  }
  if (v === "categoricalBarChart" || v === "pieChart" || v === "donutChart") {
    const cb = cs.categoricalBarChartSettings ?? {};
    const cats = cb.categoryAxis?.length ? cb.categoryAxis : k.str, vals = cb.valueAxis?.length ? cb.valueAxis : k.num;
    need(cats.length && vals.length, `${v} needs a string category field and a numeric value field per record (summarize ..., by:{category})`);
    const label = (r) => cats.map((c) => r[c]).join(", ");
    if (v !== "categoricalBarChart") {
      const cc = cs.circleChartSettings ?? {};
      let sl = rows.map((r) => [label(r), r[vals[0]]]).sort((a, b) => b[1] - a[1]);
      const tot = sl.reduce((a, s) => a + s[1], 0), lim = cc.groupingThresholdValue;
      if (lim != null) {
        const keep = cc.groupingThresholdType === "number-of-slices" ? (s, i) => i < lim : cc.groupingThresholdType === "absolute" ? (s) => s[1] >= lim : (s) => (s[1] / tot) * 100 >= lim;
        const kept = sl.filter(keep), rest = sl.filter((s, i) => !keep(s, i));
        if (rest.length) sl = [...kept, [cc.groupingName || "Other", rest.reduce((a, s) => a + s[1], 0)]];
      }
      return { slices: sl, fmt: formatter(vs, vals[0]), pal: palette(cs.colorPalette) };
    }
    return { cats: rows.map(label), vals, rows, fmt: formatter(vs, vals[0]), pal: palette(cs.colorPalette) };
  }
  if (v === "singleValue") {
    const sv = vs.singleValue ?? {}, f = sv.recordField ?? k.num[0] ?? k.str[0];
    need(f && rows[0][f] !== undefined && !Array.isArray(rows[0][f]), `singleValue needs one record with a scalar value field${sv.recordField ? ` named "${sv.recordField}"` : ""}`);
    const sp = sv.sparklineSettings?.record ?? k.arr[0];
    return { f, value: rows[0][f], spark: sp ? rows[0][sp] : null, fmt: formatter(vs, f) };
  }
  if (v === "gauge" || v === "meterBar") {
    const f = vs.dataMapping?.value ?? k.num[0];
    need(typeof rows[0]?.[f] === "number", `${v} needs a record with a numeric value field`);
    const bound = (b, def) => b?.mode === "custom" ? b.value : b?.mode === "data-field" ? rows[0][vs.dataMapping?.[b === vs.valueBoundaries?.max ? "maxDataField" : "minDataField"]] : def;
    const pct = (vs.unitsOverrides ?? []).some((o) => o.identifier === f && o.unitCategory === "percentage");
    return { f, value: rows[0][f], min: bound(vs.valueBoundaries?.min, 0), max: bound(vs.valueBoundaries?.max, pct ? 100 : niceMax(rows[0][f])), fmt: formatter(vs, f) };
  }
  if (TABLES.includes(v)) return { cols: fieldsOf(rows) };
  if (v === "honeycomb") {
    const hc = vs.honeycomb ?? {}, f = hc.dataMappings?.value ?? vs.dataMapping?.value ?? k.num[0] ?? k.str.at(-1);
    need(f, `honeycomb needs a value field per record (numeric, or a string status)`);
    const names = hc.displayedFields?.length ? hc.displayedFields : k.str.filter((x) => x !== f);
    return { f, cells: rows.map((r) => ({ label: names.map((x) => r[x]).join(", "), value: r[f] })), fmt: formatter(vs, f) };
  }
  if (v === "histogram") {
    need(k.range.length && k.num.length, `histogram records need a range field {"start", "end"} and a count, the shape of summarize count(), by:{range(field, width)}`);
    return { buckets: rows.map((r) => [r[k.range[0]], r[k.num[0]]]), rf: k.range[0], fmt: formatter(vs, k.range[0]) };
  }
  if (v === "heatmap") {
    const dm = vs.dataMapping ?? {}, x = dm.xAxis ?? k.str[0], y = dm.yAxis ?? k.str[1], val = dm.bucketValue ?? k.num[0];
    need(x && y && val, `heatmap records need two string axis fields and a numeric value (heatmap axes don't accept timestamps)`);
    const xs = [...new Set(rows.map((r) => r[x]))], ys = [...new Set(rows.map((r) => r[y]))];
    return { xs, ys, x, y, val, rows, fmt: formatter(vs, val) };
  }
  if (v === "scatterplot") {
    const dm = vs.dataMapping ?? {}, x = dm.xAxis ?? k.num[0], y = dm.yAxis ?? k.num[1];
    need(x && y, `scatterplot records need two numeric fields`);
    return { x, y, pts: rows.map((r) => [r[x], r[y]]), fx: formatter(vs, x), fy: formatter(vs, y) };
  }
  if (v === "treemap") {
    need(k.str.length && k.num.length, `treemap records need a string node field and a numeric value`);
    return { items: rows.map((r) => [r[vs.dataMapping?.nodes ?? k.str[0]], r[k.num[0]]]), fmt: formatter(vs, k.num[0]) };
  }
  return {};
}

// ---------- drawing ----------

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
// d3-style tick step (1, 2, 5 × 10^n for about `count` ticks), like the Strato axes
const tickStep = (span, count) => { const s = span / count, p = 10 ** Math.floor(Math.log10(s)), e = s / p; return (e >= Math.sqrt(50) ? 10 : e >= Math.sqrt(10) ? 5 : e >= Math.SQRT2 ? 2 : 1) * p; };
const clean = (v) => parseFloat(v.toPrecision(12));
const niceMax = (m) => { if (!(m > 0)) return 1; const st = tickStep(m, 5); return clean(Math.ceil(m / st - 1e-9) * st); };
const svg = (w, h, inner) => `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img">${inner}</svg>`;
const txt = (x, y, s, a = "start", cls = "ax") => `<text x="${x}" y="${y}" text-anchor="${a}" class="${cls}">${esc(s)}</text>`;
const yTicks = (min, max, ph) => {
  if (!(max > min)) return [min];
  const st = tickStep(max - min, ph < 120 ? 2 : 5), out = [];
  for (let v = Math.ceil(min / st - 1e-9) * st; v <= max + st * 1e-9; v += st) out.push(clean(v));
  return out;
};
const legendHtml = (items, cls = "legend") => `<div class="${cls}">${items.map(([n, c]) => `<span><i style="background:${c}"></i>${esc(n)}</span>`).join("")}</div>`;

// Ticks at round local times, like the Strato time axis
function timeTicks(mins, width, gap = 110) {
  const end = new Date(); end.setHours(10, 40, 0, 0);
  const start = end - mins * 60000, mid = new Date(start); mid.setHours(0, 0, 0, 0);
  const step = ([1, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 10080, 43200].find((s) => mins / s <= width / gap) ?? 43200) * 60000;
  const out = [];
  for (let t = +mid + Math.ceil((start - mid) / step) * step; t <= +end; t += step) {
    const d = new Date(t), f = (t - start) / (end - start), h = d.getHours();
    if (f > 0.03 && f < 0.97) out.push({ f, label: step >= 864e5 ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" })
      : `${String(h % 12 || 12).padStart(2, "0")}${d.getMinutes() ? `:${String(d.getMinutes()).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}` });
  }
  return out;
}

function frame({ L, top, pw, ph, ys, yfmt, xs, arrows }) {
  const Y = (f) => top + ph - f * ph, bottom = top + ph;
  let g = ys.map((v, i) => `<line x1="${L}" x2="${L + pw}" y1="${Y(i / (ys.length - 1))}" y2="${Y(i / (ys.length - 1))}" class="grid"/>${txt(L - 6, Y(i / (ys.length - 1)) + 4, yfmt(v), "end")}`).join("");
  g += xs.map(({ f, label }) => `<line x1="${L + f * pw}" x2="${L + f * pw}" y1="${top}" y2="${bottom}" class="grid"/>${txt(L + f * pw, bottom + 15, label, "middle")}`).join("");
  g += `<path d="M${L} ${top}V${bottom}H${L + pw}" class="axis"/>`;
  if (arrows) g += `<path d="M${L + 14} ${bottom + 11}h-8m3-3-3 3 3 3M${L + pw - 14} ${bottom + 11}h8m-3-3 3 3-3 3" class="pan"/>`;
  return g;
}

const smooth = (p) => p.map((q, i) => {
  if (!i) return `M${q[0]},${q[1]}`;
  const a = p[i - 2] ?? p[i - 1], b = p[i - 1], d = p[i + 1] ?? q, c = (v) => v.toFixed(1);
  return `C${c(b[0] + (q[0] - a[0]) / 6)},${c(b[1] + (q[1] - a[1]) / 6)} ${c(q[0] - (d[0] - b[0]) / 6)},${c(q[1] - (d[1] - b[1]) / 6)} ${q[0]},${q[1]}`;
}).join("");

function legendPos(cs, n, W, H) {
  if (cs.legend?.hidden || n < 2) return "hidden";
  const p = cs.legend?.position ?? "auto";
  return p === "auto" ? (W / H > 2.6 ? "right" : "bottom") : p;
}

function timeChart(t, m, W, H, tf) {
  const cs = t.visualizationSettings?.chartSettings ?? {}, ax = cs.leftYAxisSettings ?? {}, bars = t.visualization === "barChart";
  const n = Math.max(...m.series.map((s) => s.v.length));
  if (bars && cs.valueRepresentation === "relative") {
    // 100% stacked: each bucket's series as a share of the bucket total
    const tot = Array.from({ length: n }, (_, i) => m.series.reduce((a, s) => a + (s.v[i] ?? 0), 0));
    m = { ...m, series: m.series.map((s) => ({ ...s, v: s.v.map((x, i) => (tot[i] ? (x / tot[i]) * 100 : 0)) })), fmt: (v) => `${Math.round(v)}%` };
  }
  const ser = m.series;
  const lg = legendPos(cs, ser.length, W, H), right = lg === "right" ? Math.min(180, Math.round(W * 0.28)) : 0;
  W -= right;
  const stackMax = bars ? Math.max(...Array.from({ length: n }, (_, i) => ser.filter((s) => !s.geometry || s.geometry === "bar").reduce((a, s) => a + (s.v[i] ?? 0), 0))) : 0;
  const vals = ser.flatMap((s) => s.v).filter((v) => v != null), dataMax = Math.max(stackMax, ...vals), dataMin = Math.min(...vals);
  const bound = (b, auto, data) => b?.mode === "custom" ? b.value : b?.mode === `data-${data}` || b === `data-${data}` ? (data === "max" ? dataMax : dataMin) : auto;
  const rel = bars && cs.valueRepresentation === "relative", min = rel ? 0 : bound(ax.min, 0, "min"), max = rel ? 100 : bound(ax.max, niceMax(dataMax), "max");
  const showY = ax.isLabelVisible && ax.label;
  const h = H - (lg === "bottom" ? 24 : 0), top = 8, ph = h - top - 22, ys = yTicks(min, max, ph);
  const L = 12 + 6.5 * Math.max(...ys.map((v) => m.fmt(v).length)) + (showY ? 16 : 0), pw = W - L - 4, bw = pw / n;
  const X = (i) => L + (bars ? (i + 0.5) * bw : (i / Math.max(1, n - 1)) * pw), Y = (v) => top + ph - ((Math.min(max, Math.max(min, v)) - min) / (max - min || 1)) * ph;
  let g = frame({ L, top, pw, ph, ys, yfmt: m.fmt, xs: timeTicks(tf.mins, pw), arrows: true });
  if (showY) g += `<text transform="rotate(-90)" x="${-(top + ph / 2)}" y="10" text-anchor="middle" class="ax">${esc(ax.label)}</text>`;
  for (const r of cs.thresholdRules ?? []) {
    const c = colorOf(r.color);
    if (r.mode === "range" && r.min != null && r.max != null) g += `<rect x="${L}" width="${pw}" y="${Y(r.max)}" height="${Math.max(0, Y(r.min) - Y(r.max))}" style="fill:${c};opacity:.18"/>`;
    else if (r.value != null) g += `<line x1="${L}" x2="${L + pw}" y1="${Y(r.value)}" y2="${Y(r.value)}" class="thr" style="stroke:${c}"/>`;
  }
  const geo = (s) => s.geometry ?? (bars ? "bar" : t.visualization === "areaChart" ? "area" : "line");
  const barSer = ser.filter((s) => geo(s) === "bar");
  for (let i = 0; i < n; i++) {
    let acc = 0;
    barSer.forEach((s, k) => {
      const y0 = Y(acc), y1 = Y((acc += s.v[i] ?? 0));
      g += `<rect x="${X(i) - bw / 2 + 1}" y="${y1}" width="${Math.max(1, bw - 2)}" height="${Math.max(0, y0 - y1 - (k ? 1 : 0))}" style="fill:${s.color}"><title>${esc(s.name)}: ${esc(m.fmt(s.v[i]))}</title></rect>`;
    });
  }
  for (const s of ser) {
    if (geo(s) === "bar") continue;
    // a null bucket breaks the line, as Strato draws a gap
    const runs = [[]];
    s.v.forEach((v, i) => (v == null ? runs.at(-1).length && runs.push([]) : runs.at(-1).push([+X(i).toFixed(1), +Y(v).toFixed(1)])));
    const last = s.v.filter((v) => v != null).at(-1);
    for (const xy of runs.filter((r) => r.length)) {
      const pts = xy.map((q) => q.join(","));
      if (geo(s) === "area") g += `<polygon points="${xy[0][0]},${Y(min)} ${pts.join(" ")} ${xy.at(-1)[0]},${Y(min)}" style="fill:${s.color};opacity:.25"/>`;
      g += `<path d="${cs.curve === "smooth" ? smooth(xy) : `M${pts.join("L")}`}" class="line" style="stroke:${s.color}"><title>${esc(s.name)}: last ${esc(m.fmt(last))}</title></path>`;
    }
    const xy = runs.flat();
    if (cs.pointsDisplay === "always") g += xy.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.5" style="fill:${s.color}"/>`).join("");
  }
  const items = ser.map((s) => [s.name, s.color]);
  return right ? `<div class="lr">${svg(W, h, g)}${legendHtml(items, "legend col")}</div>` : svg(W, h, g) + (lg === "bottom" ? legendHtml(items) : "");
}

function catBars(t, m, W, H) {
  const cs = t.visualizationSettings?.chartSettings ?? {}, cb = cs.categoricalBarChartSettings ?? {};
  const multi = m.vals.length > 1, stacked = (cb.groupMode ?? "stacked") === "stacked";
  const colorFor = (k, i) => multi ? m.pal[k % m.pal.length] : colorOf(cs.categoryOverrides?.[m.cats[i]]?.color) ?? m.pal[0];
  const totals = m.rows.map((r) => multi && stacked ? m.vals.reduce((a, f) => a + (r[f] ?? 0), 0) : Math.max(...m.vals.map((f) => r[f] ?? 0)));
  const max = niceMax(Math.max(...totals)), lg = multi && !cs.legend?.hidden ? legendHtml(m.vals.map((f, k) => [f, m.pal[k % m.pal.length]])) : "";
  const showCat = cb.isCategoryLabelVisible !== false, showVal = cb.isValueLabelVisible === true;
  H -= lg ? 24 : 0;
  if ((cb.layout ?? "horizontal") === "vertical") {
    const n = m.cats.length, top = 8, ph = H - top - (showCat ? 22 : 8), ys = yTicks(0, max, ph);
    const L = 12 + 6.5 * Math.max(...ys.map((v) => m.fmt(v).length)), pw = W - L - 4, bw = pw / n, chars = Math.max(3, Math.floor(bw / 6.5));
    let g = frame({ L, top, pw, ph, ys, yfmt: m.fmt, xs: [] });
    m.rows.forEach((r, i) => {
      let acc = 0;
      m.vals.forEach((f, k) => {
        const v = r[f] ?? 0, gw = stacked || !multi ? bw * 0.7 : (bw * 0.7) / m.vals.length;
        const x = L + i * bw + bw * 0.15 + (stacked || !multi ? 0 : k * gw), base = stacked ? acc : 0, hh = (v / max) * ph;
        g += `<rect x="${x}" y="${top + ph - ((base + v) / max) * ph}" width="${gw}" height="${hh}" style="fill:${colorFor(k, i)}"><title>${esc(m.cats[i])}: ${esc(m.fmt(v))}</title></rect>`;
        if (stacked) acc += v;
      });
      if (showVal) g += txt(L + i * bw + bw / 2, top + ph - (totals[i] / max) * ph - 4, m.fmt(totals[i]), "middle");
      if (showCat) g += txt(L + i * bw + bw / 2, top + ph + 15, m.cats[i].length > chars ? m.cats[i].slice(0, chars - 1) + "…" : m.cats[i], "middle");
    });
    return svg(W, H, g) + lg;
  }
  const n = m.cats.length, labW = showCat ? Math.min(Math.round(W * 0.32), 8 + 6.5 * Math.max(...m.cats.map((c) => c.length))) : 0, valW = showVal ? 56 : 0;
  const top = 0, ph = H - 22, ys = yTicks(0, max, 200), pw = W - labW - valW - 8, rh = ph / n, bh = Math.min(28, rh * 0.62);
  let g = ys.map((v, i) => `<line x1="${labW + (i / (ys.length - 1)) * pw}" x2="${labW + (i / (ys.length - 1)) * pw}" y1="${top}" y2="${top + ph}" class="grid"/>${txt(labW + (i / (ys.length - 1)) * pw, top + ph + 15, m.fmt(v), "middle")}`).join("");
  g += `<path d="M${labW} ${top}V${top + ph}" class="axis"/>`;
  m.rows.forEach((r, i) => {
    const cy = top + i * rh + rh / 2;
    let acc = 0;
    m.vals.forEach((f, k) => {
      const v = r[f] ?? 0, gh = stacked || !multi ? bh : bh / m.vals.length, y = cy - bh / 2 + (stacked || !multi ? 0 : k * gh), x0 = stacked ? acc : 0;
      g += `<rect x="${labW + (x0 / max) * pw}" y="${y}" width="${(v / max) * pw}" height="${gh}" style="fill:${colorFor(k, i)}"><title>${esc(m.cats[i])}: ${esc(m.fmt(v))}</title></rect>`;
      if (stacked) acc += v;
    });
    const maxChars = Math.floor((labW - 8) / 6.5);
    if (showCat) g += txt(labW - 8, cy + 4, m.cats[i].length > maxChars ? m.cats[i].slice(0, maxChars - 1) + "…" : m.cats[i], "end");
    if (showVal) g += txt(labW + (totals[i] / max) * pw + 6, cy + 4, m.fmt(totals[i]));
  });
  return svg(W, H, g) + lg;
}

function arcPath(cx, cy, r, ri, a0, a1) {
  a1 = Math.min(a1, a0 + Math.PI * 2 - 1e-4);
  const p = (rad, a) => `${(cx + rad * Math.sin(a)).toFixed(2)},${(cy - rad * Math.cos(a)).toFixed(2)}`, big = a1 - a0 > Math.PI ? 1 : 0;
  return ri ? `M${p(r, a0)}A${r},${r} 0 ${big} 1 ${p(r, a1)}L${p(ri, a1)}A${ri},${ri} 0 ${big} 0 ${p(ri, a0)}Z` : `M${cx},${cy}L${p(r, a0)}A${r},${r} 0 ${big} 1 ${p(r, a1)}Z`;
}

function pie(t, m, W, H) {
  const cs = t.visualizationSettings?.chartSettings ?? {}, cc = cs.circleChartSettings ?? {};
  const tot = m.slices.reduce((a, s) => a + s[1], 0), lg = legendPos(cs, m.slices.length, W, H);
  const LH = lg === "bottom" ? 18 * Math.ceil(m.slices.length / Math.max(1, Math.floor(W / 150))) + 6 : 0;
  const d = Math.max(40, Math.min(H - LH, lg === "right" ? W * 0.55 : W)), r = d / 2 - 2, ri = t.visualization === "donutChart" ? r * 0.62 : 0;
  const color = (l, i) => colorOf(cs.categoryOverrides?.[l]?.color) ?? m.pal[i % m.pal.length];
  const val = (v) => (cc.valueType ?? "relative") === "absolute" ? m.fmt(v) : `${((v / tot) * 100).toFixed(1)}%`;
  let a = 0;
  let g = m.slices.map(([l, v], i) => { const a0 = a; a += (v / tot) * Math.PI * 2; return `<path d="${arcPath(d / 2, d / 2, r, ri, a0, a)}" class="slice" style="fill:${color(l, i)}"><title>${esc(l)}: ${esc(val(v))}</title></path>`; }).join("");
  if (ri && cc.showTotalValue) g += txt(d / 2, d / 2 + (cc.totalValueLabel ? 2 : 7), m.fmt(tot), "middle", "center") + (cc.totalValueLabel ? txt(d / 2, d / 2 + 20, cc.totalValueLabel, "middle") : "");
  const items = `${m.slices.map(([l, v], i) => `<span><i style="background:${color(l, i)}"></i>${esc(l)}${cc.hideLabels ? "" : `<b>${esc(val(v))}</b>`}</span>`).join("")}`;
  if (lg === "hidden") return `<div class="pie" style="justify-content:center">${svg(d, d, g)}</div>`;
  if (lg === "bottom") return `<div class="pie col">${svg(d, d, g)}<div class="legend">${items}</div></div>`;
  return `<div class="pie">${svg(d, d, g)}<div class="plegend">${items}</div></div>`;
}

function single(t, m, W, H) {
  const sv = t.visualizationSettings?.singleValue ?? {}, sp = sv.sparklineSettings ?? {}, tr = sv.trend ?? {};
  const c = thresholdColor(t.visualizationSettings, m.f, m.value), bg = c && sv.colorThresholdTarget === "background";
  const label = sv.showLabel === false || sv.labelMode === "none" ? "" : sv.labelMode === "data" ? (sv.recordLabel ? "" : m.f) : sv.label ?? m.f;
  const spark = m.spark && sp.isVisible !== false && H > 90;
  let trend = "";
  if (tr.isVisible && m.spark?.length > 1) {
    const sv = m.spark.filter((v) => v != null), half = Math.floor(sv.length / 2), avg = (x) => x.reduce((s, v) => s + v, 0) / x.length;
    const a = avg(sv.slice(0, half)), b = avg(sv.slice(half)), up = b >= a, inv = tr.isInverseTrend;
    const col = colorOf(up ? tr.upward : tr.downward) ?? (up !== !!inv ? "var(--dt-colors-text-success-default)" : "var(--dt-colors-text-critical-default)");
    trend = `<span style="${bg ? "" : `color:${col}`}">${up ? "▲" : "▼"} ${tr.isRelative === false ? m.fmt(Math.abs(b - a)) : `${Math.abs(((b - a) / (a || 1)) * 100).toFixed(1)}%`}</span>`;
  }
  let spk = "";
  if (spark) {
    const v = m.spark.filter((x) => x != null), mx = Math.max(...v), // ponytail: sparklines close gaps; break them like timeChart if it matters
      mn = Math.min(...v), sh = Math.min(44, H * 0.32), X = (i) => (i / (v.length - 1)) * W, Y = (x) => sh - 2 - ((x - mn) / (mx - mn || 1)) * (sh - 4);
    const col = bg ? "currentColor" : colorOf(sp.color) ?? c ?? PALETTES.categorical[0], xy = v.map((x, i) => [+X(i).toFixed(1), +Y(x).toFixed(1)]);
    const d = sp.lineType === "smooth" ? smooth(xy) : `M${xy.map((q) => q.join(",")).join("L")}`;
    spk = svg(W, sh, sp.variant === "bar" ? v.map((x, i) => `<rect x="${(i * W) / v.length + 0.5}" y="${Y(x)}" width="${Math.max(1, W / v.length - 1)}" height="${sh - Y(x)}" style="fill:${col}"/>`).join("")
      : `${sp.variant === "area" ? `<path d="${d}L${W},${sh}L0,${sh}Z" style="fill:${col};opacity:.25"/>` : ""}<path d="${d}" class="line" style="stroke:${col}"/>`);
  }
  const big = Math.min(48, Math.max(20, (H - (spark ? 44 : 0) - (label ? 18 : 0)) * 0.5));
  return `<div class="single" style="align-items:${sv.alignment === "start" ? "flex-start;text-align:left" : "center"}">${label ? `<div class="svlabel">${esc(label)}</div>` : ""}
    <div class="big" style="font-size:${big}px${c && !bg ? `;color:${c}` : ""}">${sv.prefixIcon ? `<span class="pfx">${ICON.app}</span>` : ""}${esc(m.fmt(m.value))}</div>${trend ? `<div class="sub">${trend}</div>` : ""}</div>${spk}`;
}

function meter(t, m, W) {
  const vs = t.visualizationSettings ?? {}, c = thresholdColor(vs, m.f, m.value) ?? PALETTES.categorical[0], pct = Math.max(0, Math.min(100, ((m.value - m.min) / (m.max - m.min || 1)) * 100));
  const label = vs.label?.showLabel === false ? "" : vs.label?.label ?? "";
  return `<div class="single">${label ? `<div class="svlabel">${esc(label)}</div>` : ""}<div class="big" style="font-size:28px">${esc(m.fmt(m.value))}</div>
    <div class="meter"><span style="width:${pct}%;background:${c}"></span></div><div class="mscale"><span>${esc(m.fmt(m.min))}</span><span>${esc(m.fmt(m.max))}</span></div></div>`;
}

function gauge(t, m, W, H) {
  const vs = t.visualizationSettings ?? {}, c = thresholdColor(vs, m.f, m.value) ?? PALETTES.categorical[0];
  const label = vs.label?.showLabel === false ? "" : vs.label?.label ?? "";
  const r = Math.max(20, Math.min(W / 2, H - 30 - (label ? 18 : 0)) - 4), cx = W / 2, cy = r + 4, sw = Math.max(8, r * 0.18);
  const f = Math.max(0, Math.min(1, (m.value - m.min) / (m.max - m.min || 1))), A = (u) => -Math.PI / 2 + u * Math.PI;
  const g = `<path d="${arcPath(cx, cy, r, r - sw, A(0), A(1))}" class="gtrack"/><path d="${arcPath(cx, cy, r, r - sw, A(0), A(f))}" style="fill:${c}"/>`
    + txt(cx, cy - 4, m.fmt(m.value), "middle", "center") + txt(cx - r + sw / 2, cy + 16, m.fmt(m.min), "middle") + txt(cx + r - sw / 2, cy + 16, m.fmt(m.max), "middle");
  return `<div class="center-col">${label ? `<div class="svlabel">${esc(label)}</div>` : ""}${svg(W, cy + 22, g)}</div>`;
}

function sparkCell(v, color, variant = "line") {
  v = v.filter((x) => x != null);
  const w = 90, h = 20, mx = Math.max(...v), mn = Math.min(...v), Y = (x) => h - 2 - ((x - mn) / (mx - mn || 1)) * (h - 4);
  if (variant === "sparkline-bar") return svg(w, h, v.map((x, i) => `<rect x="${(i * w) / v.length}" y="${Y(x)}" width="${Math.max(1, w / v.length - 1)}" height="${h - Y(x)}" style="fill:${color}"/>`).join(""));
  const d = `M${v.map((x, i) => `${((i / (v.length - 1)) * w).toFixed(1)},${Y(x).toFixed(1)}`).join("L")}`;
  return svg(w, h, `${variant === "sparkline-area" ? `<path d="${d}L${w},${h}L0,${h}Z" style="fill:${color};opacity:.25"/>` : ""}<path d="${d}" class="line" style="stroke:${color}"/>`);
}

function table(t, m, rows) {
  const vs = t.visualizationSettings ?? {}, tb = vs.table ?? {}, hidden = new Set(refNames(tb.hiddenColumns ?? []));
  const order = refNames(tb.columnOrder ?? []), cols = [...order.filter((c) => m.cols.includes(c)), ...m.cols.filter((c) => !order.includes(c))].filter((c) => !hidden.has(c));
  const types = Object.fromEntries((tb.columnTypeOverrides ?? []).flatMap((o) => refNames(o.fields ?? []).map((f) => [f, o.value])));
  const sort = [tb.sortBy].flat().find((s) => s?.columnId && s.direction !== "unset");
  let data = [...rows];
  if (sort) { const f = refNames(sort.columnId)[0], d = sort.direction === "descending" ? -1 : 1; data.sort((a, b) => (a[f] > b[f] ? 1 : a[f] < b[f] ? -1 : 0) * d); }
  const pad = { condensed: "4px 8px", comfortable: "10px 8px" }[tb.rowDensity] ?? "6px 8px";
  const rules = vs.coloring?.colorRules ?? [];
  const ruleColor = (r) => r.colorMode === "custom-color" ? colorOf(r.customColor) : colorOf(r.color);
  const fmts = Object.fromEntries(cols.map((c) => [c, formatter(vs, c)]));
  const body = data.map((r) => {
    let rowBg = "", marker = "";
    for (const rule of rules) if (["row", "rowMarker"].includes(rule.metadata?.applyTo) && CMP[rule.comparator]?.(r[rule.field], rule.value)) rule.metadata.applyTo === "row" ? (rowBg = ruleColor(rule)) : (marker = ruleColor(rule));
    const tds = cols.map((c, i) => {
      const v = r[c], type = types[c];
      let style = "", inner;
      const th = thresholdColor(vs, c, v);
      if (th) style += tb.colorThresholdTarget === "background" ? `background:${th};color:var(--page)` : `color:${th}`;
      for (const rule of rules) if ((rule.metadata?.fields ?? [rule.field]).includes(c) && ["cell", "value", "text", undefined].includes(rule.metadata?.applyTo) && CMP[rule.comparator]?.(r[rule.field], rule.value))
        style = rule.metadata?.applyTo === "cell" ? `background:${ruleColor(rule)};color:var(--page)` : `color:${ruleColor(rule)}`;
      if (isNumArr(v)) inner = tb.enableSparklines || type?.startsWith("sparkline") ? sparkCell(v, PALETTES.categorical[0], type) : esc(`[${v.slice(0, 3).join(", ")}, …]`);
      else if (type === "meterbar" && typeof v === "number") inner = `<span class="cellbar"><i style="width:${Math.min(100, v)}%"></i></span>${esc(fmts[c](v))}`;
      else if (type === "markdown") inner = inlineMd(String(v ?? ""));
      else if (c === "interval") inner = esc(v);
      else if (typeof v === "object" && v) inner = esc(JSON.stringify(v));
      else inner = esc(fmts[c](v));
      return `<td style="padding:${pad};${style}${typeof v === "number" ? ";text-align:right" : ""}${i === 0 && marker ? `;box-shadow:inset 3px 0 0 ${marker}` : ""}"${tb.linewrapEnabled ? ' class="wrap"' : ""}>${inner}</td>`;
    }).join("");
    return `<tr${rowBg ? ` style="background:${rowBg}"` : ""}>${tds}</tr>`;
  }).join("");
  return `<table class="data"><thead><tr>${cols.map((c) => `<th style="padding:${pad}${data.some((r) => typeof r[c] === "number") && data.every((r) => r[c] == null || typeof r[c] === "number") ? ";text-align:right" : ""}">${esc(c)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>`;
}

function recordView(t, m, rows) {
  return rows.map((r) => `<dl class="rec">${Object.entries(r).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(typeof v === "object" ? JSON.stringify(v) : formatter(t.visualizationSettings, k)(v))}</dd>`).join("")}</dl>`).join("");
}

function honeycomb(t, m, W, H) {
  const vs = t.visualizationSettings ?? {}, hc = vs.honeycomb ?? {}, nums = m.cells.map((c) => c.value).filter((v) => typeof v === "number");
  const lo = hc.min?.mode === "custom" ? hc.min.value : Math.min(...nums), hi = hc.max?.mode === "custom" ? hc.max.value : Math.max(...nums);
  // low value → first colour; diverging palettes run 01 (red) to 11 (green)
  const steps = (name, n) => Array.from({ length: n }, (_, k) => `var(--dt-colors-charts-${name}-color-${String(k + 1).padStart(2, "0")}-default)`);
  const PAL = { "red-green": steps("diverging-red-green", 11), "red-green-inverted": steps("diverging-red-green", 11).reverse(), "blue-moss": steps("diverging-blue-moss", 11),
    "purple-yellow": steps("diverging-purple-yellow", 11), blue: steps("sequential-blue", 9), red: steps("sequential-red", 9) };
  const ramp = PAL[hc.colorPalette] ?? PAL.blue;
  const fill = (c) => {
    if (hc.colorMode === "custom-colors") for (const r of [...(hc.customColors ?? [])].reverse()) if (CMP[r.comparator]?.(c.value, r.value)) return colorOf(r.color);
    const th = thresholdColor(vs, m.f, c.value);
    if (th) return th;
    if (typeof c.value !== "number") return PALETTES.categorical[[...new Set(m.cells.map((x) => x.value))].indexOf(c.value) % PALETTES.categorical.length];
    return ramp[Math.round(((c.value - lo) / (hi - lo || 1)) * (ramp.length - 1))];
  };
  const cells = m.cells, N = cells.length, S3 = Math.sqrt(3), shape = hc.shape ?? "hexagon";
  const lbl = (c, cx, cy, w) => hc.labels?.showLabels && c.label.length * 7 <= w - 8 ? `<text x="${cx}" y="${cy + 4}" text-anchor="middle" class="onfill">${esc(c.label)}</text>` : "";
  const tip = (c) => `<title>${esc(c.label)}: ${esc(m.fmt(c.value))}</title>`;
  if (shape !== "hexagon") {
    const cs = Math.max(...Array.from({ length: N }, (_, k) => Math.min(W / (k + 1), H / Math.ceil(N / (k + 1))))), per = Math.max(1, Math.floor(W / cs));
    return svg(W, H, cells.map((c, i) => { const x = (i % per) * cs, y = Math.floor(i / per) * cs;
      return (shape === "circle" ? `<circle cx="${x + cs / 2}" cy="${y + cs / 2}" r="${cs / 2 - 1.5}" style="fill:${fill(c)}">${tip(c)}</circle>` : `<rect x="${x + 1}" y="${y + 1}" width="${cs - 2}" height="${cs - 2}" rx="2" style="fill:${fill(c)}">${tip(c)}</rect>`) + lbl(c, x + cs / 2, y + cs / 2, cs); }).join(""));
  }
  let best = { r: 0, c: 1 };
  for (let c = 1; c <= N; c++) { const rows = Math.ceil(N / c), r = Math.min(W / (c * S3 + S3 / 2), H / (rows * 1.5 + 0.5)); if (r > best.r) best = { r, c }; }
  const { r, c } = best;
  return svg(W, H, cells.map((cell, i) => {
    const row = Math.floor(i / c), cx = (i % c) * S3 * r + (row % 2) * (S3 * r) / 2 + (S3 * r) / 2, cy = row * 1.5 * r + r;
    const pts = Array.from({ length: 6 }, (_, k) => { const a = (Math.PI / 3) * k + Math.PI / 6; return `${(cx + r * 0.94 * Math.cos(a)).toFixed(1)},${(cy + r * 0.94 * Math.sin(a)).toFixed(1)}`; });
    return `<polygon points="${pts.join(" ")}" style="fill:${fill(cell)}">${tip(cell)}</polygon>${lbl(cell, cx, cy, S3 * r)}`;
  }).join(""));
}

function heatmap(t, m, W, H) {
  const at = new Map(m.rows.map((r) => [`${r[m.x]}\u0000${r[m.y]}`, r[m.val]])), vals = m.rows.map((r) => r[m.val]);
  const mn = Math.min(...vals), mx = Math.max(...vals), L = 8 + 6.5 * Math.max(...m.ys.map((s) => String(s).length)), B = 20, cw = (W - L) / m.xs.length, ch = (H - B) / m.ys.length;
  let g = m.ys.map((l, i) => txt(L - 8, i * ch + ch / 2 + 4, l, "end")).join("");
  m.ys.forEach((yv, i) => m.xs.forEach((xv, j) => { const v = at.get(`${xv}\u0000${yv}`); if (v == null) return;
    g += `<rect x="${L + j * cw + 1}" y="${i * ch + 1}" width="${Math.max(1, cw - 2)}" height="${Math.max(1, ch - 2)}" rx="2" style="fill:var(--seq${1 + Math.round(((v - mn) / (mx - mn || 1)) * 8)})"><title>${esc(yv)} × ${esc(xv)}: ${esc(m.fmt(v))}</title></rect>`; }));
  const step = Math.ceil(m.xs.length / Math.max(1, Math.floor((W - L) / 60)));
  m.xs.forEach((s, j) => { if (!(j % step)) g += txt(L + (j + 0.5) * cw, H - 4, s, "middle"); });
  return svg(W, H, g);
}

function histogram(t, m, W, H) {
  const n = m.buckets.length, max = niceMax(Math.max(...m.buckets.map((b) => b[1]))), top = 8, ph = H - top - 22, ys = yTicks(0, max, ph);
  const L = 12 + 6.5 * Math.max(...ys.map((v) => compact(v).length)), pw = W - L - 4, bw = pw / n, step = Math.ceil(n / Math.max(1, Math.floor(pw / 56)));
  let g = frame({ L, top, pw, ph, ys, yfmt: compact, xs: [] });
  m.buckets.forEach(([rg, v], i) => {
    const h = (v / max) * ph;
    g += `<rect x="${L + i * bw + 0.5}" y="${top + ph - h}" width="${bw - 1}" height="${h}" style="fill:${PALETTES.categorical[0]}"><title>${esc(m.fmt(rg.start))} – ${esc(m.fmt(rg.end))}: ${compact(v)}</title></rect>`;
    if (!(i % step)) g += txt(L + i * bw, top + ph + 15, m.fmt(rg.start), "middle");
  });
  return svg(W, H, g);
}

function scatter(t, m, W, H) {
  const mx = niceMax(Math.max(...m.pts.map((p) => p[0]))), my = niceMax(Math.max(...m.pts.map((p) => p[1]))), top = 8, ph = H - top - 22, ys = yTicks(0, my, ph);
  const L = 12 + 6.5 * Math.max(...ys.map((v) => m.fy(v).length)), pw = W - L - 4;
  let g = frame({ L, top, pw, ph, ys, yfmt: m.fy, xs: [0.25, 0.5, 0.75].map((f) => ({ f, label: m.fx(mx * f) })) });
  g += m.pts.map(([x, y]) => `<circle cx="${L + (x / mx) * pw}" cy="${top + ph - (y / my) * ph}" r="3.5" class="dot"><title>${esc(m.fx(x))}, ${esc(m.fy(y))}</title></circle>`).join("");
  return svg(W, H, g);
}

function treemap(t, m, W, H) {
  let g = "", k = 0;
  const pal = PALETTES.categorical, sum = (a) => a.reduce((x, b) => x + b[1], 0);
  const place = (arr, x, y, w, h) => {
    if (arr.length === 1) {
      const [l, v] = arr[0], fits = w > 48 && h > 30;
      g += `<rect x="${x + 1}" y="${y + 1}" width="${Math.max(0, w - 2)}" height="${Math.max(0, h - 2)}" rx="2" style="fill:${pal[k++ % pal.length]}"><title>${esc(l)}: ${esc(m.fmt(v))}</title></rect>`;
      if (fits) g += `<text x="${x + 8}" y="${y + 18}" class="onfill">${esc(l.length > w / 7 ? l.slice(0, Math.floor(w / 7) - 1) + "…" : l)}</text><text x="${x + 8}" y="${y + 33}" class="onfill sm">${esc(m.fmt(v))}</text>`;
      return;
    }
    const tot = sum(arr); let i = 1, acc = arr[0][1];
    while (i < arr.length - 1 && acc + arr[i][1] <= tot / 2) acc += arr[i++][1];
    const f = acc / tot;
    if (w >= h) { place(arr.slice(0, i), x, y, w * f, h); place(arr.slice(i), x + w * f, y, w * (1 - f), h); }
    else { place(arr.slice(0, i), x, y, w, h * f); place(arr.slice(i), x, y + h * f, w, h * (1 - f)); }
  };
  place([...m.items].sort((a, b) => b[1] - a[1]), 0, 0, W, H);
  return svg(W, H, g);
}

// Markdown as the Dashboards markdown tile renders it: headings, lists, bold/italic, code, links, rules, tables
const inlineMd = (s) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(^|[^*])\*([^*]+)\*/g, "$1<i>$2</i>")
  .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');
function markdown(text = "") {
  const out = [], lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], h = /^(#{1,6})\s+(.*)/.exec(l);
    if (h) out.push(`<h${h[1].length}>${inlineMd(h[2])}</h${h[1].length}>`);
    else if (/^(-{3,}|\*{3,})\s*$/.test(l)) out.push("<hr>");
    else if (/^\s*\|/.test(l) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? "")) {
      const cells = (s) => s.trim().replace(/^\||\|$/g, "").split("|").map((c) => inlineMd(c.trim()));
      let html = `<table><thead><tr>${cells(l).map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>`;
      for (i += 2; i < lines.length && /^\s*\|/.test(lines[i]); i++) html += `<tr>${cells(lines[i]).map((c) => `<td>${c}</td>`).join("")}</tr>`;
      i--; out.push(html + "</tbody></table>");
    } else if (/^\s*([-*]|\d+\.)\s+/.test(l)) {
      const ordered = /^\s*\d+\./.test(l), items = [];
      for (; i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i]); i++) items.push(`<li>${inlineMd(lines[i].replace(/^\s*([-*]|\d+\.)\s+/, ""))}</li>`);
      i--; out.push(`<${ordered ? "ol" : "ul"}>${items.join("")}</${ordered ? "ol" : "ul"}>`);
    } else if (l.trim()) out.push(`<p>${inlineMd(l)}</p>`);
  }
  return out.join("");
}

// Pixel height of rendered markdown in a tile W wide, matching the .md styles (14px/20px body text, ~7px per character)
function markdownHeight(text, W) {
  const HEAD = { 1: 48, 2: 41, 3: 31, 4: 26, 5: 24, 6: 24 }, line = (s, px = 20) => px * Math.max(1, Math.ceil((s.length * 7) / (W - 16)));
  let h = 8, list = false;
  for (const l of text.split("\n")) {
    const hd = /^(#{1,6})\s+(.*)/.exec(l), li = /^\s*([-*]|\d+\.)\s+(.*)/.exec(l);
    if (!li && list) { h += 8; list = false; }
    if (hd) h += HEAD[hd[1].length] - 20 + line(hd[2], 20 * (HEAD[hd[1].length] / 41));
    else if (/^(-{3,}|\*{3,})\s*$/.test(l)) h += 17;
    else if (/^\s*\|?\s*:?-{2,}/.test(l)) continue;
    else if (/^\s*\|/.test(l)) h += 29;
    else if (li) { list = true; h += 4 + line(li[2]); }
    else if (l.trim()) h += 4 + line(l);
  }
  return h + (list ? 8 : 0);
}

function body(t, rows, W, H, tf) {
  const m = model(t, rows), v = t.visualization;
  if (TIME.includes(v)) return timeChart(t, m, W, H, tf);
  if (v === "table") return table(t, m, rows);
  if (v === "recordView") return recordView(t, m, rows);
  if (v === "raw") return `<pre class="raw">${esc(JSON.stringify(rows, null, 2))}</pre>`;
  return { categoricalBarChart: catBars, pieChart: pie, donutChart: pie, singleValue: single, meterBar: meter, gauge, honeycomb, heatmap, histogram, scatterplot: scatter, treemap }[v](t, m, W, H);
}

// ---------- page ----------

export function render(spec) {
  const errs = validate(spec);
  if (errs.length) throw new Error(`Fix these:\n- ${errs.join("\n- ")}`);
  const c = spec.content, dashTf = timeframe(c.settings?.defaultTimeframe?.value);
  const ids = Object.keys(c.tiles).sort((a, b) => c.layouts[a].y - c.layouts[b].y || c.layouts[a].x - c.layouts[b].x);
  const tiles = ids.map((id) => {
    const t = c.tiles[id], L = c.layouts[id];
    const tw = L.w * COLW + (L.w - 1) * GAP, th = L.h * ROW + (L.h - 1) * GAP, pos = `grid-column:${L.x + 1}/span ${L.w};grid-row:${L.y + 1}/span ${L.h}`;
    if (t.type === "markdown") return `<section class="md" style="${pos}">${markdown(t.content)}</section>`;
    const tf = tileTf(spec, t), rows = expand(t, tf), head = !!(t.title || t.timeframe?.tileTimeframeEnabled);
    const W = Math.floor(tw - 2 * PAD), H = Math.floor(th - (head ? HEAD : PAD) - PAD);
    const sv = t.visualizationSettings?.singleValue, m = t.visualization === "singleValue" ? model(t, rows) : null;
    const fill = m && sv?.colorThresholdTarget === "background" && thresholdColor(t.visualizationSettings, m.f, m.value);
    return `<section class="tile${fill ? " filled" : ""}" style="${pos}${fill ? `;background:${fill}` : ""}" data-tile="${esc(id)}">${head ? `<header><h3>${esc(t.title ?? "")}</h3>${t.description ? `<span class="info" title="${esc(t.description)}">${ICON.info}</span>` : ""}${t.timeframe?.tileTimeframeEnabled ? `<span class="ttf">${ICON.clock}${esc(tf.label)}</span>` : ""}</header>` : ""}
      <div class="body${head ? "" : " nohead"}" style="height:${H}px">${body(t, rows, W, H, tf)}</div></section>`;
  }).join("\n");
  const vars = (c.variables ?? []).filter((v) => v.visible !== false).map((v) => { const d = [v.defaultValue ?? (v.type === "csv" ? String(v.input ?? "").split(",")[0] : "")].flat();
    return `<label class="var"><span>${esc(v.key)}</span><button class="btn outline">${esc(d[0] ?? "")}${d.length > 1 ? `<span class="more">+${d.length - 1}</span>` : ""}${ICON.chev}</button></label>`; }).join("");
  const css = readFileSync(new URL("../assets/strato.css", import.meta.url), "utf8") + FONTS;
  return `<!DOCTYPE html>
<html lang="en" data-theme="${spec.mockup?.theme === "light" ? "light" : "dark"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(spec.name)} · dashboard mockup</title>
<style>
${css}
:root{--page:var(--dt-colors-background-base-default);--tile:var(--dt-colors-background-surface-default);--tx:var(--dt-colors-text-neutral-default);--tx2:var(--dt-colors-text-neutral-subdued);
--bd:var(--dt-colors-border-neutral-default);--grid:var(--dt-colors-border-neutral-subdued);--primary:var(--dt-colors-text-primary-default);
${Array.from({ length: 9 }, (_, i) => `--seq${i + 1}:var(--dt-colors-charts-sequential-blue-color-0${9 - i}-default);`).join("")}
color-scheme:dark;color:var(--tx);background:var(--page)}
html[data-theme="light"]{color-scheme:light;${Array.from({ length: 9 }, (_, i) => `--seq${i + 1}:var(--dt-colors-charts-sequential-blue-color-0${i + 1}-default);`).join("")}}
body{margin:0;overflow-x:auto;font-family:var(--dt-typography-text-base-default-family);font-size:var(--dt-typography-text-base-default-size);line-height:var(--dt-typography-text-base-default-line-height)}
.wrap{width:${CANVAS}px;padding:0 16px 32px;margin:0 auto}
.frame{display:flex;flex-direction:column;gap:6px;padding:8px 0 28px}
.row{display:flex;align-items:center;gap:8px;min-height:32px}.row .sp{flex:1}.row.vars{align-items:flex-end;gap:12px}
.btn{display:inline-flex;align-items:center;gap:8px;height:32px;padding:0 10px;border:0;border-radius:var(--dt-borders-radius-field-default);background:transparent;color:var(--tx);font:inherit;font-weight:500;cursor:pointer;white-space:nowrap}
.btn:hover{background:var(--dt-colors-background-field-neutral-emphasized)}.btn.icon{width:32px;padding:0;justify-content:center}.btn.outline{box-shadow:inset 0 0 0 1px var(--bd)}
.btn.side{width:20px;margin-left:-16px}.btn.title{padding:0 6px}
.group{display:inline-flex;border-radius:var(--dt-borders-radius-field-default);box-shadow:inset 0 0 0 1px var(--bd)}.group .btn{border-radius:0}.group .btn+.btn{box-shadow:inset 1px 0 0 var(--bd)}
.group .btn:first-child{border-radius:var(--dt-borders-radius-field-default) 0 0 var(--dt-borders-radius-field-default)}.group .btn:last-child{border-radius:0 var(--dt-borders-radius-field-default) var(--dt-borders-radius-field-default) 0}
.ico{display:inline-flex;color:var(--tx2);padding:0 4px}
.var{display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:500}.var .btn{padding:0 8px 0 12px}
svg.i{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;display:inline-block;flex:none}
.dash{display:grid;grid-template-columns:repeat(${COLS},${COLW}px);grid-auto-rows:${ROW}px;gap:${GAP}px;padding-bottom:24px}
.tile{background:var(--tile);border-radius:var(--dt-borders-radius-container-default);box-shadow:inset 0 0 0 1px var(--grid);overflow:hidden;display:flex;flex-direction:column}
.tile header{height:${HEAD}px;display:flex;align-items:flex-end;gap:6px;padding:0 ${PAD}px 6px;flex:none;box-sizing:border-box}
.info{display:inline-flex;color:var(--tx2);cursor:help}.ttf{margin-left:auto;display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--tx2);white-space:nowrap}
.filled,.filled .ax,.filled .sub,.filled .svlabel,.filled .info,.filled .ttf{color:var(--page)}
.onfill{fill:var(--page);font-size:12px;font-weight:500;pointer-events:none}.onfill.sm{font-weight:400}.thr{stroke-width:1.5;stroke-dasharray:4 3}
.lr{display:flex;gap:12px;align-items:flex-start}.legend.col{flex-direction:column;gap:6px;padding-top:8px;min-width:0}.more{font-size:12px;color:var(--tx2)}
.tile h3{margin:0;font-size:14px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.body{padding:0 ${PAD}px;overflow:auto;display:flex;flex-direction:column}.body.nohead{padding-top:${PAD}px}
.md{background:var(--tile);border-radius:var(--dt-borders-radius-container-default);padding:4px 8px;overflow:hidden}
.md h1,.md h2,.md h3,.md h4,.md h5,.md h6{margin:0 0 6px;font-weight:600;line-height:1.25}.md h1{font-size:28px;padding-bottom:6px;border-bottom:1px solid var(--bd)}
.md h2{font-size:24px;padding-bottom:4px;border-bottom:1px solid var(--bd)}.md h3{font-size:20px}.md h4{font-size:16px}.md h5,.md h6{font-size:14px}
.md p,.md li{margin:2px 0}.md ul,.md ol{margin:4px 0;padding-left:20px}.md hr{border:0;border-top:1px solid var(--bd);margin:8px 0}.md a{color:var(--primary)}
.md table{border-collapse:collapse;margin:4px 0}.md th,.md td{border:1px solid var(--bd);padding:4px 8px;text-align:left}
svg{display:block;overflow:visible}.ax{font-size:12px;fill:var(--tx2)}.center{font-size:20px;font-weight:500;fill:var(--tx)}
.grid{stroke:var(--grid);stroke-width:1}.axis{fill:none;stroke:var(--tx2);stroke-width:1}.pan{fill:none;stroke:var(--tx);stroke-width:1.2;stroke-linecap:round;stroke-linejoin:round}
.line{fill:none;stroke-width:1.5;stroke-linejoin:round}.slice{stroke:var(--tile);stroke-width:2}.gtrack{fill:var(--dt-colors-background-field-neutral-emphasized)}
.dot{fill:var(--dt-colors-charts-categorical-color-07-default);fill-opacity:.8;stroke:var(--tile);stroke-width:1}
.legend,.plegend{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:12px;color:var(--tx);padding-top:6px}
.legend i,.plegend i{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:6px;vertical-align:0}
.pie{display:flex;gap:20px;align-items:center;height:100%}.pie.col{flex-direction:column;gap:4px}.plegend{flex-direction:column;padding:0}.plegend b,.legend b{margin-left:8px;color:var(--tx2);font-weight:400}
.single{display:flex;flex-direction:column;justify-content:center;flex:1;gap:2px;text-align:center}
.svlabel{font-size:14px;color:var(--tx2)}.pfx{display:inline-flex;vertical-align:middle;margin-right:8px}.pfx svg{width:.7em;height:.7em}
.big{font-weight:var(--dt-typography-display-level-3-weight);font-family:var(--dt-typography-display-level-3-family);line-height:1.1}
.sub{display:flex;gap:12px;font-size:12px;color:var(--tx2);align-items:center;justify-content:center}
.meter{position:relative;height:10px;width:100%;background:var(--dt-colors-background-field-neutral-emphasized);border-radius:2px}.meter span{display:block;height:100%;border-radius:2px}
.mscale{display:flex;justify-content:space-between;width:100%;font-size:12px;color:var(--tx2)}
.center-col{display:flex;flex-direction:column;align-items:center}
table.data{width:100%;border-collapse:collapse;font-size:12px}table.data th{text-align:left;color:var(--tx2);font-weight:500;position:sticky;top:0;background:var(--tile)}
table.data th,table.data td{border-bottom:1px solid var(--grid);white-space:nowrap}table.data td.wrap{white-space:normal}
.cellbar{display:inline-block;width:60px;height:6px;margin-right:8px;background:var(--dt-colors-background-field-neutral-emphasized);border-radius:2px;vertical-align:middle}.cellbar i{display:block;height:100%;background:var(--dt-colors-charts-categorical-color-07-default);border-radius:2px}
dl.rec{display:grid;grid-template-columns:max-content 1fr;gap:4px 16px;margin:0 0 12px;font-size:12px}dl.rec dt{color:var(--tx2)}dl.rec dd{margin:0}
pre.raw{margin:0;font-family:var(--dt-typography-code-small-default-family);font-size:12px}
code{font-family:var(--dt-typography-code-small-default-family);font-size:12px}
</style></head><body><div class="wrap">
<header class="frame">
<div class="row"><button class="btn icon side">${ICON.chevR}</button><button class="btn title">${esc(spec.name)}${ICON.chev}</button><span class="ico" title="Saved">${ICON.cloud}</span>
<span class="group"><button class="btn">${ICON.lock}Share</button><button class="btn icon">${ICON.chev}</button></span><span class="sp"></span>
<button class="btn icon outline" title="Add">${ICON.plus}</button><button class="btn outline" title="Segments">${ICON.cube}${ICON.chev}</button>
<span class="group"><button class="btn">${ICON.clock}${esc(dashTf.label)}${ICON.chev}</button><button class="btn icon">${ICON.chevL}</button><button class="btn icon">${ICON.chevR}</button></span>
<span class="group"><button class="btn">${ICON.auto}Off${ICON.chev}</button><button class="btn icon" title="Refresh">${ICON.refresh}</button></span>
<button class="btn icon" title="Full screen">${ICON.focus}</button>
<button class="btn icon" title="Settings (mockup: switches light / dark)" onclick="document.documentElement.dataset.theme=document.documentElement.dataset.theme==='light'?'dark':'light'">${ICON.gear}</button></div>
${vars ? `<div class="row vars"><button class="btn" title="Filters">${ICON.filter}${ICON.chev}</button>${vars}</div>` : ""}
</header>
<main class="dash">
${tiles}
</main>
</div>
<script>/* scale the fixed canvas to narrow windows (and the Pages app) instead of scrolling sideways */
const fit = () => { document.body.style.zoom = Math.min(1, innerWidth / ${CANVAS + 32}); }; addEventListener("resize", fit); fit();</script>
</body></html>`;
}

// DT Flow, embedded under the family name the Strato tokens ask for ("DynatraceFlow"), so the page needs no installed font
const FONTS = [[400, "Regular"], [500, "Medium"], [600, "Semibold"], [700, "Bold"]].map(([w, n]) =>
  `@font-face{font-family:DynatraceFlow;font-weight:${w};font-style:normal;font-display:block;src:url(data:font/otf;base64,${readFileSync(new URL(`../assets/fonts/DTFlow-${n}.otf`, import.meta.url)).toString("base64")}) format("opentype")}`).join("\n");

const i = (d) => `<svg class="i" viewBox="0 0 16 16">${d}</svg>`;
const ICON = {
  chev: i('<path d="M4.5 6.5 8 10l3.5-3.5"/>'), chevL: i('<path d="M9.5 4.5 6 8l3.5 3.5"/>'), chevR: i('<path d="M6.5 4.5 10 8l-3.5 3.5"/>'),
  cloud: i('<path d="M4.5 12.5h7a3 3 0 0 0 .3-6 4 4 0 0 0-7.6 1A2.5 2.5 0 0 0 4.5 12.5z"/>'),
  lock: i('<rect x="3.5" y="7" width="9" height="6.5" rx="1"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>'),
  plus: i('<path d="M8 3v10M3 8h10"/>'), cube: i('<path d="M8 2 13.5 5v6L8 14l-5.5-3V5zM2.5 5 8 8l5.5-3M8 8v6"/>'),
  clock: i('<circle cx="8" cy="8" r="6"/><path d="M8 4.8V8l2.2 1.4"/>'),
  auto: i('<path d="M13.5 8A5.5 5.5 0 1 1 11.8 4M13.5 2.5V5H11"/><path d="M8 5.5V8l1.6 1"/>'),
  refresh: i('<path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.8h-2.8"/>'),
  focus: i('<path d="M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3"/><rect x="5.5" y="5.5" width="5" height="5" rx=".5"/>'),
  gear: i('<circle cx="8" cy="8" r="2"/><path d="M8 1.8v1.7M8 12.5v1.7M1.8 8h1.7M12.5 8h1.7M3.6 3.6l1.2 1.2M11.2 11.2l1.2 1.2M3.6 12.4l1.2-1.2M11.2 4.8l1.2-1.2"/><circle cx="8" cy="8" r="4.3"/>'),
  info: i('<circle cx="8" cy="8" r="6"/><path d="M8 7.3v3.7M8 5.2v.1"/>'),
  filter: i('<path d="M2.5 3h11L9.3 8.2V13l-2.6-1.2V8.2z"/>'),
  app: i('<rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="9" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="2.5" y="9" width="4.5" height="4.5" rx="1"/><rect x="9" y="9" width="4.5" height="4.5" rx="1"/>'),
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [inp, flag] = process.argv.slice(2);
  if (!inp) { console.error("Usage: node render-mockup.mjs <slug>.mockup.json [--export]"); process.exit(2); }
  const base = inp.replace(/(\.mockup)?\.json$/, "");
  let spec;
  try { spec = JSON.parse(readFileSync(inp, "utf8")); } catch (e) { console.error(`Cannot read ${inp}: ${e.message}`); process.exit(2); }
  try {
    writeFileSync(`${base}.html`, render(spec));
    const warns = lint(spec), n = Object.values(spec.content.tiles).filter((t) => t.type === "data").length;
    for (const w of warns) console.error(`Warning: ${w}`);
    console.error(`Checked: ${spec.mockup.type}, ${n} data tiles, ${warns.length} warning${warns.length === 1 ? "" : "s"}`);
    if (flag === "--export") writeFileSync(`${base}.dashboard.json`, JSON.stringify(toDashboard(spec), null, 2) + "\n");
  } catch (e) { console.error(e.message); process.exit(1); }
  console.log(`${resolve(base)}.html${flag === "--export" ? `\n${resolve(base)}.dashboard.json` : ""}`);
}
