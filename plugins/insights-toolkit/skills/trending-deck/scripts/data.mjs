// Data shaping for the trending deck: dtctl query JSON -> the figures the slides and findings tables use.
// Copied from tools/trending-report/scripts/build-report.mjs (buildTrendingData + renderTables); MAX_BROWSERS is a parameter here.
import fs from "node:fs";
import path from "node:path";

// ── shared formatting helpers ──────────────────────────────────────────────
function compact(n) {
  if (n == null || Number.isNaN(n)) return "—";
  if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(1) + "K";
  return String(Math.round(n));
}
function pctChange(curr, prev) {
  if (curr == null || prev == null || prev === 0) return null;
  return ((curr - prev) / prev) * 100;
}
function monthLabel(ms) {
  return new Date(ms).toLocaleString("en-US", { month: "short", timeZone: "UTC" });
}
function monthYearLabel(ms) {
  return new Date(ms).toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}
function dayLabel(ms) {
  return String(new Date(ms).getUTCDate());
}

// ── dtctl JSON envelope parsing ─────────────────────────────────────────
// dtctl's `-o json --agent --spill=never` output shape (see dtctl SKILL.md /
// references/queries.md): rows inline under `result.records` when
// `result.kind === "records"`. Be defensive about the exact envelope nesting
// since it isn't pinned down 1:1 anywhere — accept a bare array too.
//
// dtctl hoists columns that are identical in every row into `result.constant`
// and drops null keys from each record — merge the constants back so a
// desktop-only frontend still has `device.type` on every row.
export function loadRecords(dataDir, filename) {
  const p = path.join(dataDir, filename);
  const raw = fs.readFileSync(p, "utf8");
  const parsed = JSON.parse(raw);
  if (Array.isArray(parsed)) return parsed;
  const result = parsed.result ?? parsed;
  if (result && Array.isArray(result.records)) {
    const constant = result.constant && typeof result.constant === "object" ? result.constant : null;
    return constant ? result.records.map((r) => ({ ...constant, ...r })) : result.records;
  }
  if (Array.isArray(result)) return result;
  throw new Error(`Unexpected JSON envelope shape in ${filename} (kind=${result && result.kind})`);
}

// traffic-weekly.json postdates the original four-query contract, so a data
// directory captured before it existed is still valid — the panel is dropped
// rather than the build failing.
function loadRecordsOptional(dataDir, filename) {
  if (!fs.existsSync(path.join(dataDir, filename))) return null;
  return loadRecords(dataDir, filename);
}

// ── data transforms: trending ───────────────────────────────────────────
export function buildTrendingData(dataDir, MAX_BROWSERS = 6) {
  // month/week are ISO strings, so subtraction sorts nothing — compare as strings.
  // A month with no Sessions yet has no measurements at all: null its traffic
  // figures so charts show a gap (and the KPI an em dash) rather than 0.
  const metricsRows = loadRecords(dataDir, "metrics-monthly.json")
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((r) => (r.Sessions ? r : { ...r, Sessions: null, "XHR Requests": null, Navigations: null }));
  const cwvRows = loadRecords(dataDir, "cwv-monthly.json")
    .sort((a, b) => a.month.localeCompare(b.month));
  // Weekly rows: only the completed window — nothing from the current partial
  // month, nothing from a leading week that starts before the first month.
  const nowDate = new Date();
  const cutoffMs = Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), 1);
  const firstMonthMs = metricsRows.length ? new Date(metricsRows[0].month).getTime() : -Infinity;
  const inWindow = (r) => { const t = new Date(r.week).getTime(); return t >= firstMonthMs && t < cutoffMs; };
  const byWeek = (a, b) => a.week.localeCompare(b.week);
  const weeklyRows = loadRecords(dataDir, "cwv-weekly.json").filter(inWindow).sort(byWeek);
  const trafficWeeklyRows = (loadRecordsOptional(dataDir, "traffic-weekly.json") ?? []).filter(inWindow).sort(byWeek);
  const browserRows = loadRecords(dataDir, "browser-perf-monthly.json");
  // Optional (postdates the original set): per-device weekly CWV, read only by
  // the findings tables so a blended move can be told apart from a mix shift.
  const weeklyDeviceRows = (loadRecordsOptional(dataDir, "cwv-weekly-device.json") ?? []).filter(inWindow).sort(byWeek);

  const trafficMonthly = {
    labels: metricsRows.map((r) => monthYearLabel(r.month)),
    sessions: metricsRows.map((r) => r.Sessions),
    userActions: metricsRows.map((r) => r["XHR Requests"]),
    pageLoads: metricsRows.map((r) => r["Navigations"]),
    pctDesktop: metricsRows.map((r) => (r["% Desktop"] == null ? null : r["% Desktop"])),
  };

  // A 0 LCP/INP is "not measured" (INP needs an interaction), never a perfect score; CLS 0 is real.
  const absentIfZero = (v) => (v == null || v <= 0 ? null : v);
  const cwvMonthly = {
    labels: cwvRows.map((r) => monthYearLabel(r.month)),
    lcp: cwvRows.map((r) => absentIfZero(r["Largest Contentful Paint"])),
    inp: cwvRows.map((r) => absentIfZero(r["Interaction to Next Paint"])),
    cls: cwvRows.map((r) => (r["Cumulative Layout Shift"] == null ? null : r["Cumulative Layout Shift"] / 10000)),
  };

  const weekLabel = (w) => new Date(w).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const cwvWeeklyByDevice = weeklyDeviceRows.map((r) => ({
    week: weekLabel(r.week), device: r["device.type"] ? r["device.type"][0].toUpperCase() + r["device.type"].slice(1) : null,
    lcp: absentIfZero(r.lcp), inp: absentIfZero(r.inp), cls: r.cls == null ? null : r.cls / 10000,
  })).filter((r) => r.device);
  const cwvWeekly = {
    labels: weeklyRows.map((r) => weekLabel(r.week)),
    lcp: weeklyRows.map((r) => absentIfZero(r.lcp)),
    inp: weeklyRows.map((r) => absentIfZero(r.inp)),
    cls: weeklyRows.map((r) => (r.cls == null ? null : r.cls / 10000)),
  };

  // Sessions only. This tenant reports navigations/XHR as null for most of the
  // window and the monthly table alongside already carries both, so a
  // three-series weekly chart would be two mostly-empty lines.
  // ponytail: add the other two series here if a tenant turns up that
  // populates them weekly and the extra lines earn their ink.
  const trafficWeekly = trafficWeeklyRows.length ? {
    labels: trafficWeeklyRows.map((r) => new Date(r.week).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })),
    sessions: trafficWeeklyRows.map((r) => r.sessions),
  } : null;

  // Browser selection policy: group by browser×device, rank by the latest
  // month's visits, keep only the top MAX_BROWSERS. Real tenants can report
  // 10+ browser/device combos — showing all of them doesn't fit the page and
  // buries the ones that actually carry traffic.
  const browserGroups = new Map();
  browserRows.forEach((r) => {
    const browser = r["browser.name"] || "Unknown";
    const device = r["device.type"] || "unknown";
    const key = `${browser}||${device}`;
    if (!browserGroups.has(key)) {
      browserGroups.set(key, {
        label: `${browser} · ${device.charAt(0).toUpperCase()}${device.slice(1)}`,
        byMonth: new Map(),
      });
    }
    const g = browserGroups.get(key);
    g.byMonth.set(r.month, r);
  });
  const allMonths = [...new Set(browserRows.map((r) => r.month))].sort();
  const latestMonth = allMonths[allMonths.length - 1];
  const prevMonth = allMonths[allMonths.length - 2];
  const topGroups = [...browserGroups.values()]
    .filter((g) => {
      const cur = g.byMonth.get(latestMonth)?.Visits || 0;
      const prev = g.byMonth.get(prevMonth)?.Visits || 0;
      // Exclude if both current and previous month have negligible traffic
      return cur > 0 || prev > 10;
    })
    .sort((a, b) => (b.byMonth.get(latestMonth)?.Visits || 0) - (a.byMonth.get(latestMonth)?.Visits || 0))
    .slice(0, MAX_BROWSERS);
  // Always emit exactly MAX_BROWSERS panel slots; null = render as empty/blank card.
  const paddedGroups = [...topGroups, ...Array(Math.max(0, MAX_BROWSERS - topGroups.length)).fill(null)];
  const browserPerf = {
    panels: paddedGroups.map((g) => g === null ? null : ({
      label: g.label,
      months: allMonths.map((m) => {
        const r = g.byMonth.get(m);
        return {
          label: monthYearLabel(m),
          visits: r ? r.Visits : null,
          lcp: r ? absentIfZero(r["Largest Contentful Paint"]) : null,
          inp: r ? absentIfZero(r["Interaction to Next Paint"]) : null,
          cls: r && r["Cumulative Layout Shift"] != null ? r["Cumulative Layout Shift"] / 10000 : null,
        };
      }),
    })),
  };

  const last = metricsRows[metricsRows.length - 1];
  const prev = metricsRows[metricsRows.length - 2];
  // LCP/INP/CLS are deliberately not KPI entries: the template derives them
  // straight from cwvMonthly's latest point and renders them as
  // threshold-scale metric-tiles (see report-trending.html.tmpl's "Page 1:
  // KPI row" comment), which a plain value+delta figure here can't express.
  const kpis = [
    { label: "Sessions", value: compact(last?.Sessions), change: pctChange(last?.Sessions, prev?.Sessions), lowerIsBetter: false },
    { label: "XHR Requests", value: compact(last?.["XHR Requests"]), change: pctChange(last?.["XHR Requests"], prev?.["XHR Requests"]), lowerIsBetter: false },
    { label: "Navigations", value: compact(last?.["Navigations"]), change: pctChange(last?.["Navigations"], prev?.["Navigations"]), lowerIsBetter: false },
  ];

  return { kpis, trafficMonthly, trafficWeekly, cwvMonthly, cwvWeekly, cwvWeeklyByDevice, browserPerf };
}

// ── findings tables ──────────────────────────────────────────────────────
// Pipe tables with units already converted, for findings-prompt.md: Claude
// analyses these instead of raw query JSON. "—" = not measured, never zero.
const NA = "—";
const fmtWith = (f) => (v) => (v == null || v === "" || Number.isNaN(Number(v)) ? NA : f(Number(v))); // counts can arrive as "295"
const fmtN = fmtWith((n) => n.toLocaleString("en-US"));
// 0ms LCP/INP is an absent measurement (INP needs an interaction), not a perfect one.
const fmtMs = fmtWith((ms) => (ms <= 0 ? NA : ms >= 1000 ? (ms / 1000).toFixed(2) + "s" : Math.round(ms) + "ms"));
const fmtCls = fmtWith((n) => n.toFixed(3));
const fmtPct = fmtWith((n) => n.toFixed(1) + "%");
const table = (title, header, rows) => [`### ${title}`, header.join(" | "), ...rows.map((r) => r.join(" | "))].join("\n");

export function renderTables(data) {
  const { trafficMonthly: tm, cwvMonthly: cm, cwvWeekly: cw, browserPerf } = data;
  return [
    table("Monthly Traffic", ["Month", "Sessions", "XHR Requests", "Navigations", "% Desktop"],
      tm.labels.map((m, i) => [m, fmtN(tm.sessions[i]), fmtN(tm.userActions[i]), fmtN(tm.pageLoads[i]), fmtPct(tm.pctDesktop[i])])),
    table("Monthly CWV p75", ["Month", "LCP", "INP", "CLS"],
      cm.labels.map((m, i) => [m, fmtMs(cm.lcp[i]), fmtMs(cm.inp[i]), fmtCls(cm.cls[i])])),
    table("Weekly CWV p75", ["Week", "LCP", "INP", "CLS"],
      cw.labels.map((w, i) => [w, fmtMs(cw.lcp[i]), fmtMs(cw.inp[i]), fmtCls(cw.cls[i])])),
    ...((data.cwvWeeklyByDevice || []).length ? [table("Weekly CWV p75 by Device", ["Week", "Device", "LCP", "INP", "CLS"],
      data.cwvWeeklyByDevice.map((r) => [r.week, r.device, fmtMs(r.lcp), fmtMs(r.inp), fmtCls(r.cls)]))] : []),
    table("Browser & Device (shown panels)", ["Panel", "Month", "Visits", "LCP", "INP", "CLS"],
      browserPerf.panels.filter(Boolean).flatMap((p) =>
        p.months.map((m) => [p.label, m.label, fmtN(m.visits), fmtMs(m.lcp), fmtMs(m.inp), fmtCls(m.cls)]))),
  ].join("\n\n");
}
