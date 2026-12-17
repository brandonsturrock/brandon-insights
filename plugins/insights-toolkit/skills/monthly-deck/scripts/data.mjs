// Data shaping for the monthly deck: dtctl query JSON -> the figures the slides and findings tables use.
// Copied from tools/monthly-report/scripts/build-report.mjs (buildCurrentMonthData + renderTables), unchanged.
import fs from "node:fs";
import path from "node:path";

// ── shared formatting helpers ──────────────────────────────────────────────
function fmtMs(ms) {
  if (ms == null || Number.isNaN(ms)) return "—";
  return ms >= 1000 ? (ms / 1000).toFixed(2) + "s" : Math.round(ms) + "ms";
}
function compact(n) {
  if (n == null || Number.isNaN(n)) return "—";
  if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(1) + "K";
  return String(Math.round(n));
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

// ── data transforms: current-month ──────────────────────────────────────
export function buildCurrentMonthData(dataDir) {
  const dailyDeviceRows = loadRecords(dataDir, "cm-daily-device.json");
  const deviceCompareRows = loadRecords(dataDir, "cm-device-compare.json");
  const cwvTierRow = loadRecords(dataDir, "cm-cwv-tier.json")[0] || {};
  const dailyCwvRows = loadRecords(dataDir, "cm-daily-cwv.json");
  const topPagesRows = loadRecords(dataDir, "cm-top-pages.json");
  const errorRows = loadRecords(dataDir, "cm-errors.json");
  const errorCountRows = loadRecords(dataDir, "cm-error-count.json");
  const topExceptionsRows = loadRecords(dataDir, "cm-top-exceptions.json");
  const topRequestErrorsRows = loadRecords(dataDir, "cm-top-request-errors.json");
  // Postdates the original query set: a data dir without it has no
  // month-over-month figures rather than failing the build.
  const prevPath = path.join(dataDir, "cm-prev-month.json");
  const prevMonthRows = fs.existsSync(prevPath) ? loadRecords(dataDir, "cm-prev-month.json") : [];

  // Strip warm-up days (queries start 2d before month start to avoid timeseries
  // artifacts on day 1). The report month is the month of the newest day in the
  // data, not the wall clock — a run that straddles a month boundary would
  // otherwise filter out every row. ISO day strings sort lexicographically.
  const newestDay = dailyDeviceRows.map((r) => r.day).sort().pop();
  const now = new Date();
  const anchor = newestDay ? new Date(newestDay) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)); // no data: previous month by clock
  const monthStartDate = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), 1));
  const monthStart = monthStartDate.toISOString().slice(0, 10);
  const monthLabel = monthStartDate.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const inMonth = (r) => r.day.slice(0, 10) >= monthStart;
  const dailyDeviceRowsFiltered = dailyDeviceRows.filter(inMonth);
  const dailyCwvRowsFiltered = dailyCwvRows.filter(inMonth);
  const errorCountRowsFiltered = errorCountRows.filter(inMonth);

  // cmDailyDevice
  const days = [...new Set(dailyDeviceRowsFiltered.map((r) => r.day))].sort();
  const dayLabels = days.map(dayLabel);
  const byDayDevice = (rows, valueKey, deviceKey = "device.type") => {
    // null, not 0: a day with no row is "not measured" — 0 would plot as a
    // perfect "0ms — good" score (or a traffic collapse).
    const desktop = new Array(days.length).fill(null);
    const mobile = new Array(days.length).fill(null);
    rows.forEach((r) => {
      const idx = days.indexOf(r.day);
      if (idx === -1) return;
      if (r[deviceKey] === "desktop") desktop[idx] = r[valueKey];
      else if (r[deviceKey] === "mobile") mobile[idx] = r[valueKey];
    });
    return { desktop, mobile };
  };
  // Whether this frontend has a mobile audience worth drawing at all. Decided
  // ONCE here, from the device totals, and applied to every device-split
  // series below — otherwise a frontend with 3 mobile sessions against 477k
  // desktop gets a flat zero line and a "Mobile" legend entry on four separate
  // charts, each claiming a series the reader cannot see. A null series is the
  // signal to the template to omit both the line and its legend entry.
  const mobileSessions = deviceCompareRows
    .filter((r) => r.device_type === "mobile")
    .reduce((s, r) => s + (r.sessions || 0), 0);
  const allSessions = deviceCompareRows.reduce((s, r) => s + (r.sessions || 0), 0);
  const hasMobile = allSessions > 0 && mobileSessions / allSessions >= 0.005;
  const splitByDevice = (rows, valueKey) => {
    const { desktop, mobile } = byDayDevice(rows, valueKey);
    return { desktop, mobile: hasMobile ? mobile : null };
  };

  const cmDailyDevice = { labels: dayLabels, ...splitByDevice(dailyDeviceRowsFiltered, "sessions") };

  // A 0 for LCP or INP is an ABSENT measurement, not a perfect one. INP only
  // exists once a page has been interacted with, so crawler and asset paths
  // (/robots.txt, /sitemap.xml) come back as 0 — and rendered as a figure
  // those grade "good" green, i.e. the report claiming a flawless score for a
  // page that was never measured. Map them to null so the template's own
  // null handling (msRating -> "none", the em-dash) takes over.
  //
  // CLS is deliberately NOT included: zero layout shift is a real, achievable
  // measurement, so 0 there is a value rather than a gap.
  const absentIfZero = (v) => (v == null || v <= 0 ? null : v);
  const dcRows = deviceCompareRows.map((r) => ({ ...r, lcp_p75: absentIfZero(r.lcp_p75), inp_p75: absentIfZero(r.inp_p75) }));
  const deviceCompare = dcRows.map((r) => ({
    deviceType: r.device_type ? r.device_type[0].toUpperCase() + r.device_type.slice(1) : "—",
    sessions: r.sessions,
    pageLoads: r.page_loads,
    lcpP75: r.lcp_p75,
    inpP75: r.inp_p75,
    clsP75: r.cls_p75 == null ? null : r.cls_p75 / 10000,
  }));

  // blended p75s (weighted by page_loads) for KPIs + distribution p75 labels.
  // Rows with no measurement (null/0 LCP/INP) are skipped, not averaged in as 0;
  // no measured row at all -> null.
  const totalPageLoads = deviceCompareRows.reduce((s, r) => s + (r.page_loads || 0), 0);
  const blended = (key) => {
    const rows = dcRows.filter((r) => r[key] != null && r.page_loads > 0);
    const w = rows.reduce((s, r) => s + r.page_loads, 0);
    return w > 0 ? rows.reduce((s, r) => s + r[key] * r.page_loads, 0) / w : null;
  };
  const totalSessions = deviceCompareRows.reduce((s, r) => s + (r.sessions || 0), 0);

  // cmCwvTier (percentages)
  const tierPct = (good, ni, poor, total) =>
    total > 0
      ? { good: Math.round((good / total) * 100), ni: Math.round((ni / total) * 100), poor: Math.round((poor / total) * 100) }
      : null; // no measurements: null (no tier bar), not 0/0/0
  const cmCwvTier = {
    lcp: tierPct(cwvTierRow.lcp_good, cwvTierRow.lcp_ni, cwvTierRow.lcp_poor, cwvTierRow.lcp_total),
    inp: tierPct(cwvTierRow.inp_good, cwvTierRow.inp_ni, cwvTierRow.inp_poor, cwvTierRow.inp_total),
    cls: tierPct(cwvTierRow.cls_good, cwvTierRow.cls_ni, cwvTierRow.cls_poor, cwvTierRow.cls_total),
  };

  // cmCwvDistribution: p75 only (the template's metric-tiles read nothing else)
  const cmCwvDistribution = {
    lcp: { p75: blended("lcp_p75") },
    inp: { p75: blended("inp_p75") },
    cls: { p75: blended("cls_p75") == null ? null : blended("cls_p75") / 10000 },
  };

  // cmDailyCwv
  const dailyCwv = dailyCwvRowsFiltered.map((r) => ({ ...r, lcp: absentIfZero(r.lcp), inp: absentIfZero(r.inp) }));
  const cmDailyCwv = {
    labels: dayLabels,
    lcp: splitByDevice(dailyCwv, "lcp"),
    inp: splitByDevice(dailyCwv, "inp"),
    cls: (() => {
      const c = splitByDevice(dailyCwv, "cls");
      const scale = (arr) => (arr == null ? null : arr.map((v) => (v == null ? null : v / 10000)));
      return { desktop: scale(c.desktop), mobile: scale(c.mobile) };
    })(),
  };

  // topPagesRows (absentIfZero: see above)
  const topPagesAll = topPagesRows.map((r) => ({
    name: r["page.name"],
    count: Number(r.count) || 0,
    lcp: absentIfZero(r.lcp),
    inp: absentIfZero(r.inp),
    cls: r.cls,
    exceptions: r.exceptions,
    requestErrors: r.request_errors,
  }));
  // Long-tail floor, same shape as the trending deck's BP_MIN_VISITS: a page
  // with a handful of visits contributes a row whose bar is an empty track
  // next to a leader three orders of magnitude bigger. Falls back to the
  // unfiltered set so a genuinely low-traffic frontend still gets a table
  // instead of an empty panel.
  const TOP_PAGES_MIN_VISITS = 10;
  const topPagesFiltered = topPagesAll.filter((r) => r.count >= TOP_PAGES_MIN_VISITS);
  const topPagesOut = topPagesFiltered.length ? topPagesFiltered : topPagesAll;

  // cmErrorRates: sum across devices per day
  const errByDay = new Map();
  errorRows.forEach((r) => {
    const cur = errByDay.get(r.day) || { total: 0, js: 0, req: 0 };
    // dtctl returns these counts as strings; `+=` on a string concatenates.
    cur.total += Number(r.total_sessions) || 0;
    cur.js += Number(r.js_error_sessions) || 0;
    cur.req += Number(r.req_error_sessions) || 0;
    errByDay.set(r.day, cur);
  });
  // Plotted across the WHOLE month (the same `days` axis every other daily
  // chart uses), not just the days this query happened to return. cm-errors
  // reads user.sessions (raw user.events hit the scan limit on large tenants and
  // returned only the newest day); any day it still misses would otherwise
  // become a different date range from the error-count chart directly beneath
  // it on the same page. Days with no
  // data are null (a gap in the line), which reads as "not measured" rather
  // than as a zero error rate.
  const rateOn = (day, pick) => {
    const v = errByDay.get(day);
    if (!v || !(v.total > 0)) return null;
    return Number(((pick(v) / v.total) * 100).toFixed(2));
  };
  const cmErrorRates = {
    labels: dayLabels,
    jsErrorRate: days.map((d) => rateOn(d, (v) => v.js)),
    reqErrorRate: days.map((d) => rateOn(d, (v) => v.req)),
  };

  // cmErrorCounts: JS (error.type "exception") and Request only, per day,
  // summed across device. Other types (csp, ...) are dropped — the stacked
  // chart has no room for a long tail of series.
  const ERROR_SERIES = { exception: "JS Error", request: "Request" };
  const errCountDays = [...new Set(errorCountRowsFiltered.map((r) => r.day))].sort();
  const byType = Object.fromEntries(Object.values(ERROR_SERIES).map((n) => [n, new Array(errCountDays.length).fill(0)]));
  errorCountRowsFiltered.forEach((r) => {
    const name = ERROR_SERIES[r["error.type"]];
    const idx = errCountDays.indexOf(r.day);
    if (!name || idx === -1) return;
    byType[name][idx] += r.error_count || 0;
  });
  const cmErrorCounts = { labels: errCountDays.map(dayLabel), byType };

  const topExceptionsOut = topExceptionsRows.map((r) => ({
    count: r.count,
    type: r["exception.type"],
    message: r["exception.message"],
    source: r["error.source"],
  }));
  const topRequestErrorsOut = topRequestErrorsRows.map((r) => ({
    count: r.count,
    method: r["http.request.method"],
    status: r["http.response.status_code"],
    host: r["url.host"],
    path: r["url.path"],
  }));

  // Traffic counters only. LCP/INP/CLS are NOT listed here: a bare "863ms"
  // beside a session count carries no verdict, so the template renders the
  // three vitals as rated metric-tiles read straight off cmCwvDistribution's
  // p75 (see renderKpis). Per-KPI `color` is gone with them — it was a raw
  // hex assigned per metric rather than per state, so it said nothing.
  // Previous month, same blend as the current month, for the KPI MoM badges
  // and the Month over Month table the findings are written from.
  const prevTotal = (key) => prevMonthRows.reduce((s, r) => s + (r[key] || 0), 0);
  const prevBlended = (key) => {
    const rows = prevMonthRows.filter((r) => absentIfZero(r[key]) != null && r.page_loads > 0);
    const w = rows.reduce((s, r) => s + r.page_loads, 0);
    return w > 0 ? rows.reduce((s, r) => s + r[key] * r.page_loads, 0) / w : null;
  };
  const prev = prevMonthRows.length ? {
    sessions: prevTotal("sessions"), pageLoads: prevTotal("page_loads"),
    lcpP75: prevBlended("lcp_p75"), inpP75: prevBlended("inp_p75"),
    clsP75: prevBlended("cls_p75") == null ? null : prevBlended("cls_p75") / 10000,
    mobileShare: prevTotal("sessions") > 0
      ? (prevMonthRows.filter((r) => r.device_type === "mobile").reduce((s, r) => s + (r.sessions || 0), 0) / prevTotal("sessions")) * 100 : null,
  } : null;
  const pctChange = (cur, old) => (cur == null || !old ? null : Number((((cur - old) / old) * 100).toFixed(1)));

  const hasDeviceData = deviceCompareRows.length > 0;
  const kpis = [
    { label: "Sessions", value: hasDeviceData ? compact(totalSessions) : "—", change: prev ? pctChange(totalSessions, prev.sessions) : null, lowerIsBetter: false },
    { label: "Page Loads", value: hasDeviceData ? compact(totalPageLoads) : "—", change: prev ? pctChange(totalPageLoads, prev.pageLoads) : null, lowerIsBetter: false },
  ];
  const prevMonthLabel = new Date(Date.UTC(monthStartDate.getUTCFullYear(), monthStartDate.getUTCMonth() - 1, 1))
    .toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const monthOverMonth = prev ? {
    prevMonthLabel,
    rows: [
      ["Sessions", prev.sessions, totalSessions, "n"],
      ["Page Loads", prev.pageLoads, totalPageLoads, "n"],
      ["LCP p75", prev.lcpP75, blended("lcp_p75"), "ms"],
      ["INP p75", prev.inpP75, blended("inp_p75"), "ms"],
      ["CLS p75", prev.clsP75, blended("cls_p75") == null ? null : blended("cls_p75") / 10000, "cls"],
      ["Mobile share", prev.mobileShare, allSessions > 0 ? (mobileSessions / allSessions) * 100 : null, "pct"],
    ],
  } : null;

  return {
    monthLabel,
    kpis,
    monthOverMonth,
    cmDailyDevice,
    deviceCompareRows: deviceCompare,
    cmCwvTier,
    cmCwvDistribution,
    cmDailyCwv,
    topPagesRows: topPagesOut,
    cmErrorRates,
    cmErrorCounts,
    topExceptionRows: topExceptionsOut,
    topRequestErrorRows: topRequestErrorsOut,
  };
}

// ── findings tables ──────────────────────────────────────────────────────
// Pipe tables with units already converted, for findings-prompt.md: Claude
// analyses these instead of raw query JSON. "—" = not measured, never zero.
const NA = "—";
const fmtWith = (f) => (v) => (v == null || v === "" || Number.isNaN(Number(v)) ? NA : f(Number(v))); // counts can arrive as "295"
const fmtN = fmtWith((n) => n.toLocaleString("en-US"));
const fmt3 = fmtWith((n) => n.toFixed(3)); // CLS and per-session averages
const fmtPct = fmtWith((n) => n.toFixed(1) + "%");
const fmtDur = (v) => (Number(v) > 0 ? fmtMs(v) : NA); // 0ms LCP/INP is an absent measurement (INP needs an interaction)
const txt = (v) => (v == null || v === "" ? NA : String(v).replace(/\s+/g, " ").replace(/\|/g, "\\|"));
const table = (title, header, rows) => [`### ${title}`, header.join(" | "), ...rows.map((r) => r.join(" | "))].join("\n");

export function renderTables(data) {
  const { monthLabel, cmDailyDevice: dd, cmDailyCwv: cwv, cmCwvTier: tier, cmErrorRates: er, cmErrorCounts: ec } = data;
  const sessionCols = [["Desktop", dd.desktop], ["Mobile", dd.mobile]].filter(([, s]) => s);
  const devices = ["desktop", "mobile"].filter((d) => cwv.lcp[d]);
  const types = Object.keys(ec.byType);
  const mom = data.monthOverMonth;
  const momFmt = { n: fmtN, ms: fmtDur, cls: fmt3, pct: fmtPct };
  const momDelta = (old, cur, kind) => {
    if (old == null || cur == null) return NA;
    if (kind === "pct") return `${cur - old >= 0 ? "+" : ""}${(cur - old).toFixed(1)} pts`;
    if (!old) return NA;
    const d = ((cur - old) / old) * 100;
    return `${d >= 0 ? "+" : ""}${d.toFixed(1)}%`;
  };
  return [
    ...(mom ? [table(`Month over Month (${mom.prevMonthLabel} → ${monthLabel})`, ["Metric", mom.prevMonthLabel, monthLabel, "Change"],
      mom.rows.map(([name, old, cur, kind]) => [name, momFmt[kind](old), momFmt[kind](cur), momDelta(old, cur, kind)]))] : []),
    table(`Daily Sessions (${monthLabel})`, ["Day", ...sessionCols.map(([n]) => n)],
      dd.labels.map((d, i) => [d, ...sessionCols.map(([, s]) => fmtN(s[i]))])),
    table(`Daily CWV p75 (${monthLabel})`, ["Day", "Device", "LCP", "INP", "CLS"],
      cwv.labels.flatMap((d, i) => devices.map((v) =>
        [d, v[0].toUpperCase() + v.slice(1), fmtDur(cwv.lcp[v][i]), fmtDur(cwv.inp[v][i]), fmt3(cwv.cls[v][i])]))),
    table("Device Comparison", ["Device", "Sessions", "Page Loads", "LCP p75", "INP p75", "CLS p75"],
      data.deviceCompareRows.map((r) => [r.deviceType, fmtN(r.sessions), fmtN(r.pageLoads), fmtDur(r.lcpP75), fmtDur(r.inpP75), fmt3(r.clsP75)])),
    table("CWV Tiers", ["Metric", "Good", "Needs Improvement", "Poor"],
      ["lcp", "inp", "cls"].map((k) => {
        const t = tier[k]; // null = no measurements
        return [k.toUpperCase(), ...(t && t.good + t.ni + t.poor ? [t.good, t.ni, t.poor].map(fmtPct) : [NA, NA, NA])];
      })),
    table("Top Pages", ["Page", "Visits", "LCP p75", "INP p75", "CLS p75", "Avg Exceptions", "Avg Req Errors"],
      data.topPagesRows.map((r) => [txt(r.name), fmtN(r.count), fmtDur(r.lcp), fmtDur(r.inp), fmt3(r.cls), fmt3(r.exceptions), fmt3(r.requestErrors)])),
    table("Daily Error Rates (% of sessions)", ["Day", "JS Error %", "Request Error %"],
      er.labels.map((d, i) => [d, fmtPct(er.jsErrorRate[i]), fmtPct(er.reqErrorRate[i])])),
    table("Daily Error Counts", ["Day", ...types],
      ec.labels.map((d, i) => [d, ...types.map((t) => fmtN(ec.byType[t][i]))])),
    table("Top Exceptions", ["Count", "Type", "Message", "Source"],
      data.topExceptionRows.map((r) => [fmtN(r.count), txt(r.type), txt(r.message), txt(r.source)])),
    table("Top Request Errors", ["Count", "Method", "Status", "Host", "Path"],
      data.topRequestErrorRows.map((r) => [fmtN(r.count), txt(r.method), txt(r.status), txt(r.host), txt(r.path)])),
  ].join("\n\n");
}
