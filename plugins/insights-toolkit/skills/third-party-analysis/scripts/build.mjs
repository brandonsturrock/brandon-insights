#!/usr/bin/env node
// Usage: node build.mjs --data <dir> [--findings findings.md] [--first-party a.com,b.net] [--prepared-by "Name, Team"] [--out report.html] [--print-context]
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
const asset = (f, enc = "utf8") => fs.readFileSync(path.join(ROOT, "assets", f), enc);

// ── Reading ──────────────────────────────────────────────────────────────

function readSource(dir, id) {
	const json = path.join(dir, "raw", `${id}.json`);
	const err = path.join(dir, "raw", `${id}.error.txt`);
	if (fs.existsSync(json)) return { ok: true, data: JSON.parse(fs.readFileSync(json, "utf8")) };
	if (fs.existsSync(err)) return { ok: false, reason: readerReason(fs.readFileSync(err, "utf8").trim()) };
	return { ok: false, reason: "not collected" };
}

// error.txt is written for the operator; the report is read by people who never ran the CLI.
function readerReason(raw) {
	if (/^no API key/.test(raw)) return "not run, no API key configured";
	if (/timed out|not ready after/.test(raw)) return "the service did not answer in time";
	if (/not enough Chrome traffic/.test(raw)) return "not enough Chrome traffic for a public record";
	return raw.replace(/`/g, "");
}

// ── Domain ───────────────────────────────────────────────────────────────

const FIELD_METRICS = [
	{ key: "largest_contentful_paint", short: "LCP", label: "Largest Contentful Paint", good: 2500, poor: 4000, cwv: true },
	{ key: "interaction_to_next_paint", short: "INP", label: "Interaction to Next Paint", good: 200, poor: 500, cwv: true },
	{ key: "cumulative_layout_shift", short: "CLS", label: "Cumulative Layout Shift", good: 0.1, poor: 0.25, cwv: true },
	{ key: "first_contentful_paint", short: "FCP", label: "First Contentful Paint", good: 1800, poor: 3000 },
	{ key: "experimental_time_to_first_byte", short: "TTFB", label: "Time to First Byte", good: 800, poor: 1800 },
];
const LAB_METRICS = [
	{ audit: "largest-contentful-paint", short: "LCP" },
	{ audit: "total-blocking-time", short: "TBT" },
	{ audit: "cumulative-layout-shift", short: "CLS" },
	{ audit: "first-contentful-paint", short: "FCP" },
	{ audit: "speed-index", short: "SI" },
];
const CATEGORIES = [
	["performance", "Performance"],
	["accessibility", "Accessibility"],
	["best-practices", "Best practices"],
	["seo", "SEO"],
];
const OBSERVATORY_TESTS = {
	"content-security-policy": "Content-Security-Policy",
	cookies: "Cookies",
	"cross-origin-embedder-policy": "Cross-Origin-Embedder-Policy",
	"cross-origin-opener-policy": "Cross-Origin-Opener-Policy",
	"cross-origin-resource-policy": "Cross-Origin-Resource-Policy",
	"cross-origin-resource-sharing": "Cross-origin resource sharing (CORS)",
	redirection: "Redirect from HTTP to HTTPS",
	"referrer-policy": "Referrer-Policy",
	"strict-transport-security": "Strict-Transport-Security",
	"subresource-integrity": "Subresource integrity",
	"x-content-type-options": "X-Content-Type-Options",
	"x-frame-options": "X-Frame-Options",
};
const FINDINGS_LIMITS = [
	["Summary", /^\s*[-*] /, (n) => n >= 1 && n <= 4, "one to four bullets"],
	["What to fix first", /^\s*\d+\. /, (n) => n === 3, "exactly three numbered actions"],
	["Design review", /^\s*[-*] /, (n) => n >= 1 && n <= 4, "one to four bullets"],
];

const num = (v) => {
	const f = Number(v);
	return v === null || v === undefined || Number.isNaN(f) ? null : f;
};
const rateValue = (v, m) => (v === null ? null : v <= m.good ? "good" : v <= m.poor ? "ni" : "poor");
const rateScore = (s) => (s === null ? null : s >= 90 ? "good" : s >= 50 ? "ni" : "poor");
const rateGrade = (g) => (!g ? null : /^A/.test(g) ? "good" : /^[BC]/.test(g) ? "ni" : "poor");
const rateAudit = (score) => (score === null ? null : score >= 0.9 ? "good" : score >= 0.5 ? "ni" : "poor");
const ymd = (d) => `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
const plain = (md = "") => md.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/`([^`]+)`/g, "$1");
const ACRONYMS = { csp: "CSP", coep: "COEP", coop: "COOP", corp: "CORP", sri: "SRI", hsts: "HSTS", https: "HTTPS", http: "HTTP", x: "X" };
const words = (slug) => slug.split("-").map((w) => ACRONYMS[w] ?? w).join(" ").replace(/^./, (c) => c.toUpperCase());
const isFirstParty = (host, firstParty) => firstParty.some((d) => host === d || host.endsWith(`.${d}`));

function assess(metrics, key) {
	const core = metrics.filter((m) => m.cwv && m[key] !== null);
	return core.length < 2 ? null : core.every((m) => rateValue(m[key], m) === "good") ? "Passed" : "Failed";
}

function normCrux(url, origin) {
	const src = url.ok ? url : origin;
	if (!src.ok) return { ok: false, reason: url.reason };
	const rec = src.data.record;
	const showOrigin = url.ok && origin.ok;
	const metrics = FIELD_METRICS.map((m) => {
		const p75 = num(rec.metrics[m.key]?.percentiles?.p75);
		return { ...m, p75, rating: rateValue(p75, m), originP75: showOrigin ? num(origin.data.record.metrics[m.key]?.percentiles?.p75) : null };
	});
	return {
		ok: true,
		scope: url.ok ? "this page" : "whole site, this page has too little traffic for its own record",
		showOrigin,
		lastDate: ymd(rec.collectionPeriod.lastDate),
		metrics,
		assessment: assess(metrics, "p75"),
		originAssessment: showOrigin ? assess(metrics, "originP75") : null,
	};
}

function normTrend(hist) {
	if (!hist.ok) return { ok: false, reason: hist.reason };
	const rec = hist.data.record;
	return {
		ok: true,
		scope: rec.key.url ? "this page" : "whole site",
		dates: rec.collectionPeriods.map((p) => ymd(p.lastDate)),
		series: Object.fromEntries(FIELD_METRICS.filter((m) => m.cwv).map((m) => [m.short, (rec.metrics[m.key]?.percentilesTimeseries?.p75s ?? []).map(num)])),
	};
}

// Lighthouse details come as tables (items[]), checklists (items{} of {label, value}) or lists of either.
function flatItems(details) {
	const it = details?.items;
	if (Array.isArray(it)) return details.type === "list" ? it.flatMap(flatItems) : it;
	if (it && typeof it === "object") return Object.values(it).filter((c) => c.value === false).map((c) => ({ value: c.label }));
	return [];
}

function itemSummary(i) {
	const text = [i.value, i.description, i.issueType, i.groupLabel, i.text && `“${i.text}”`, i.node?.nodeLabel].find((v) => typeof v === "string" && v.trim());
	const where = [i.url, i.scriptUrl, i.source?.url, i.sourceLocation?.url, i.href].find((v) => typeof v === "string" && /^https?:/.test(v));
	if (!text && !where) return null;
	const cost = i.wastedMs ? fmtMs(i.wastedMs) : i.wastedBytes ? fmtBytes(i.wastedBytes) : i.total ?? i.duration ?? i.reflowTime ? fmtMs(i.total ?? i.duration ?? i.reflowTime) : null;
	return { text: text ? plain(text) : null, where: where ?? null, cost };
}

function failedAudits(lhr, category, filter = () => true) {
	return lhr.categories[category].auditRefs
		.filter(filter)
		.map((ref) => lhr.audits[ref.id])
		.filter((a) => a.score !== null && a.score < 0.9 && !["informative", "notApplicable", "manual"].includes(a.scoreDisplayMode));
}

function normLab(psi) {
	if (!psi.ok) return { ok: false, reason: psi.reason };
	const lhr = psi.data.lighthouseResult;
	const a = lhr.audits;
	const issues = failedAudits(lhr, "performance", (r) => ["insights", "diagnostics"].includes(r.group))
		.map((x) => {
			const savings = Object.entries(x.metricSavings ?? {}).filter(([, v]) => v > 0);
			return {
				id: x.id,
				title: plain(x.title),
				timeMs: Math.max(0, ...savings.map(([, v]) => v)),
				bytes: x.details?.overallSavingsBytes ?? x.details?.debugData?.wastedBytes ?? 0,
				affects: savings.map(([k]) => k).join(", "),
				examples: flatItems(x.details).map(itemSummary).filter(Boolean).slice(0, 3),
			};
		})
		.sort((p, q) => q.timeMs - p.timeMs || q.bytes - p.bytes);
	return {
		ok: true,
		scores: Object.fromEntries(CATEGORIES.map(([k]) => [k, Math.round(lhr.categories[k].score * 100)])),
		metrics: Object.fromEntries(LAB_METRICS.map((m) => [m.short, { value: a[m.audit].numericValue, rating: rateAudit(a[m.audit].score) }])),
		issues,
		a11y: failedAudits(lhr, "accessibility").map((x) => ({ title: plain(x.title), selector: x.details?.items?.find((i) => i.node?.selector)?.node.selector ?? null })),
		weightBytes: a["total-byte-weight"].numericValue,
		unusedBytes: (a["unused-javascript"]?.details?.overallSavingsBytes ?? 0) + (a["unused-css-rules"]?.details?.overallSavingsBytes ?? 0),
		requests: a["network-requests"]?.details?.items?.length ?? null,
		thirdPartyCost: (a["third-parties-insight"]?.details?.items ?? [])
			.map((i) => ({ entity: i.entity?.text ?? i.entity, bytes: i.transferSize ?? 0, mainMs: i.mainThreadTime ?? 0 }))
			.sort((p, q) => q.mainMs - p.mainMs),
		screenshot: a["final-screenshot"]?.details?.data ?? null,
	};
}

function normThirdParty(scan, extraFirstParty) {
	if (!scan.ok) return { ok: false, reason: scan.reason };
	const d = scan.data;
	const firstParty = [...new Set([d.page.apexDomain, ...extraFirstParty].filter(Boolean))];
	const domains = d.stats.domainStats
		.map((s) => ({ host: s.domain, requests: s.count, bytes: s.encodedSize ?? 0, first: isFirstParty(s.domain, firstParty) }))
		.sort((p, q) => q.bytes - p.bytes);
	const sum = (xs, k) => xs.reduce((t, x) => t + x[k], 0);
	const third = domains.filter((x) => !x.first);
	return { ok: true, uuid: d.task.uuid, firstParty, domains, requests: sum(domains, "requests"), bytes: sum(domains, "bytes"), thirdRequests: sum(third, "requests"), thirdBytes: sum(third, "bytes") };
}

function normSecurity(obs, ssl) {
	return {
		observatory: obs.ok
			? { ok: true, grade: obs.data.scan.grade, score: obs.data.scan.score, tests: Object.entries(obs.data.tests).map(([k, t]) => ({ name: OBSERVATORY_TESTS[k] ?? words(k), pass: t.pass, result: words(t.result) })) }
			: { ok: false, reason: obs.reason },
		ssl: ssl.ok ? { ok: true, endpoints: ssl.data.endpoints.map((e) => ({ grade: e.grade ?? e.statusMessage, warnings: e.hasWarnings })) } : { ok: false, reason: ssl.reason },
	};
}

const normNu = (nu) => (nu.ok ? { ok: true, errors: nu.data.messages.filter((m) => m.type === "error").length } : { ok: false, reason: nu.reason });

export function buildModel(dir, extraFirstParty = []) {
	const meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8"));
	const src = Object.fromEntries(["crux-url", "crux-origin", "crux-history", "psi-mobile", "psi-desktop", "urlscan", "observatory", "w3c-nu", "ssllabs", "greencheck"].map((id) => [id, readSource(dir, id)]));
	const enc = encodeURIComponent;
	const thirdParty = normThirdParty(src.urlscan, extraFirstParty);
	const tools = [
		["Chrome UX Report", src["crux-url"].ok || src["crux-origin"].ok, null],
		["PageSpeed Insights", src["psi-mobile"].ok || src["psi-desktop"].ok, `https://pagespeed.web.dev/analysis?url=${enc(meta.url)}`],
		["urlscan.io", thirdParty.ok, thirdParty.ok ? `https://urlscan.io/result/${thirdParty.uuid}/` : null],
		["Mozilla HTTP Observatory", src.observatory.ok, `https://developer.mozilla.org/en-US/observatory/analyze?host=${meta.host}`],
		["Qualys SSL Labs", src.ssllabs.ok, `https://www.ssllabs.com/ssltest/analyze.html?d=${meta.host}`],
		["W3C Nu HTML Checker", src["w3c-nu"].ok, `https://validator.w3.org/nu/?doc=${enc(meta.url)}`],
		["Green Web Foundation", src.greencheck.ok, `https://www.thegreenwebfoundation.org/green-web-check/?url=${meta.host}`],
	]
		.filter(([, ok]) => ok)
		.map(([label, , link]) => ({ label, link }));
	const green = src.greencheck;
	return {
		meta,
		tools,
		crux: normCrux(src["crux-url"], src["crux-origin"]),
		trend: normTrend(src["crux-history"]),
		lab: { mobile: normLab(src["psi-mobile"]), desktop: normLab(src["psi-desktop"]) },
		thirdParty,
		security: normSecurity(src.observatory, src.ssllabs),
		nu: normNu(src["w3c-nu"]),
		green: green.ok ? { ok: true, green: green.data.green, hostedBy: green.data.hosted_by } : { ok: false, reason: green.reason },
	};
}

// ── Findings ─────────────────────────────────────────────────────────────

function section(md, heading) {
	const m = md.match(new RegExp(`^## ${heading}\\s*$([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "mi"));
	return m ? m[1].trim() : "";
}

function readFindings(md) {
	const problems = [];
	const out = {};
	for (const [heading, marker, ok, rule] of FINDINGS_LIMITS) {
		const body = section(md, heading);
		const n = body.split("\n").filter((l) => marker.test(l)).length;
		if (!ok(n)) problems.push(`"## ${heading}" has ${n} item${n === 1 ? "" : "s"}, needs ${rule}`);
		out[heading] = body;
	}
	if (problems.length) throw new Error(`findings.md breaks the length rules:\n- ${problems.join("\n- ")}`);
	return out;
}

// ── Formatting ───────────────────────────────────────────────────────────

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtMs = (v) => (v === null ? "–" : v === 0 ? "0" : v < 1000 ? `${Math.round(v)} ms` : `${(v / 1000).toFixed(1)} s`);
const fmtBytes = (b) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : b < 500 ? "<1 KB" : `${Math.round(b / 1e3)} KB`);
const fmtMetric = (v, short) => (v === null ? "–" : short === "CLS" ? v.toFixed(2) : fmtMs(v));
const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0);
const fileLabel = (u) => {
	const { host, pathname } = new URL(u);
	const parts = pathname.split("/").filter(Boolean);
	return parts.length > 1 ? `${host}/…/${parts.at(-1)}` : `${host}${pathname}`;
};
const RATING_LABEL = { good: "Good", ni: "Needs improvement", poor: "Poor" };
const ICON = {
	good: '<svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="5.5"/><path d="m3.4 6.2 1.8 1.8 3.4-3.6" class="mark"/></svg>',
	ni: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 .6 11.6 11H.4z"/><path d="M6 4.6v3M6 9.2v.1" class="mark"/></svg>',
	poor: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 .2 11.8 6 6 11.8.2 6z"/><path d="m4.3 4.3 3.4 3.4m0-3.4-3.4 3.4" class="mark"/></svg>',
};
const rating = (r, label = RATING_LABEL[r]) => (r ? `<span class="rating r-${r}">${ICON[r]}${label ? `<span>${esc(label)}</span>` : `<span class="sr-only">${RATING_LABEL[r]}</span>`}</span>` : "");
const check = (key, value, text) => `<span data-check="${key}" data-value="${esc(value)}">${esc(text)}</span>`;
const unavailable = (reason) => `<p class="unavailable">Not available: ${esc(reason)}.</p>`;

function markdown(md) {
	const inline = (t) => esc(t).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/`([^`]+)`/g, "<code>$1</code>");
	return md
		.trim()
		.split(/\n{2,}/)
		.map((block) => {
			const lines = block.split("\n");
			if (lines.every((l) => /^\s*[-*] /.test(l))) return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*] /, ""))}</li>`).join("")}</ul>`;
			if (lines.every((l) => /^\s*\d+\. /.test(l))) return `<ol>${lines.map((l) => `<li>${inline(l.replace(/^\s*\d+\. /, ""))}</li>`).join("")}</ol>`;
			return `<p>${inline(lines.join(" "))}</p>`;
		})
		.join("\n");
}

// ── Rendering ────────────────────────────────────────────────────────────

function renderOverview(m, f) {
	const mob = m.lab.mobile;
	const { observatory: o, ssl } = m.security;
	const value = (key, v, r, label) => `<span class="tile-value">${check(key, v, v)}</span>${rating(r, label)}`;
	const cwv = m.crux.ok && !m.crux.assessment ? { ok: false, reason: "too few metrics in the Chrome UX Report" } : m.crux;
	const passed = m.crux.assessment === "Passed";
	const tiles = [
		["Core Web Vitals, real users", cwv, () => value("crux-assessment", m.crux.assessment, passed ? "good" : "poor", passed ? "All three good" : "At least one misses")],
		["Performance, mobile", mob, () => value("psi-mobile-performance", mob.scores.performance, rateScore(mob.scores.performance))],
		["Accessibility, mobile", mob, () => value("psi-mobile-accessibility", mob.scores.accessibility, rateScore(mob.scores.accessibility))],
		["Security headers", o, () => value("observatory-grade", o.grade, rateGrade(o.grade))],
		["TLS", ssl, () => value("ssl-grade", ssl.endpoints[0].grade, rateGrade(ssl.endpoints[0].grade))],
	].map(([label, src, body]) => `<li class="tile"><span class="tile-label">${label}</span>${src.ok ? body() : unavailable(src.reason)}</li>`);
	const prose = (heading, md) => `<div class="group prose"><h3>${heading}</h3>${md ? markdown(md) : unavailable("no findings were written for this run")}</div>`;
	return `<ul class="tiles">${tiles.join("")}</ul>
	<div class="cols cols-2">${prose("Summary", f.Summary)}${prose("What to fix first", f["What to fix first"])}</div>`;
}

function sparkline(t, x) {
	const vals = t.series[x.short] ?? [];
	if (!vals.some((v) => v !== null)) return `<p class="unavailable">No weekly history for ${x.short}.</p>`;
	const W = 300, H = 48, T = 4, B = 4;
	const max = Math.max(x.good * 1.2, ...vals.filter((v) => v !== null)) * 1.05;
	const px = (i) => (i * W) / (vals.length - 1);
	const py = (v) => T + (1 - v / max) * (H - T - B);
	const pts = vals.map((v, i) => (v === null ? null : [px(i), py(v)]));
	const line = pts.filter(Boolean).map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("");
	const last = pts.filter(Boolean).at(-1);
	const series = { label: x.short, cls: x.short === "CLS", dates: t.dates, values: vals, x: pts.map((p) => (p ? +p[0].toFixed(1) : null)), y: pts.map((p) => (p ? +p[1].toFixed(1) : null)) };
	return `<div class="trend" tabindex="0" role="group" aria-label="${x.short} p75 by week, ${t.scope}. Use the left and right arrow keys to read each week." data-series='${esc(JSON.stringify(series))}'>
		<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">
			<line class="threshold" x1="0" x2="${W}" y1="${py(x.good).toFixed(1)}" y2="${py(x.good).toFixed(1)}"/>
			<path class="line" d="${line}"/>
			<circle class="end" cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3"/>
			<line class="crosshair" y1="0" y2="${H}" visibility="hidden"/><circle class="hover-dot" r="3" visibility="hidden"/>
		</svg>
		<div class="trend-axis"><span>${t.dates[0].slice(5)}</span><span>25 weeks</span><span>${t.dates.at(-1).slice(5)}</span></div>
		<div class="tooltip" aria-live="polite" hidden></div>
	</div>`;
}

function renderVitals(m) {
	const c = m.crux;
	if (!c.ok) return `<div class="group"><h3>Real users</h3>${unavailable(c.reason)}</div>`;
	const cards = c.metrics
		.filter((x) => x.cwv)
		.map((x) => `<div class="vital">
			<p class="vital-name">${x.label} <span class="muted">${x.short}</span></p>
			<p class="vital-row"><span class="vital-value">${x.p75 === null ? "–" : check(`crux-${x.short.toLowerCase()}`, x.p75, fmtMetric(x.p75, x.short))}</span>${rating(x.rating)}</p>
			<p class="vital-th">Good ≤ ${fmtMetric(x.good, x.short)}, poor over ${fmtMetric(x.poor, x.short)}</p>
			${m.trend.ok ? sparkline(m.trend, x) : ""}
		</div>`)
		.join("");
	const site = c.showOrigin
		? `<p class="site-line">Whole site: ${c.originAssessment ? check("crux-origin-assessment", c.originAssessment, c.originAssessment) : "not enough data"}, ${c.metrics
				.filter((x) => x.cwv && x.originP75 !== null)
				.map((x) => `${x.short} ${check(`crux-origin-${x.short.toLowerCase()}`, x.originP75, fmtMetric(x.originP75, x.short))} ${rating(rateValue(x.originP75, x), "")}`)
				.join(", ")}</p>`
		: "";
	return `<div class="group"><h3>Real users <span class="muted">Chrome UX Report, ${esc(c.scope)}, 75th percentile over the 28 days to ${c.lastDate}</span></h3>
		<div class="vitals">${cards}</div>
		${m.trend.ok ? "" : unavailable(`weekly trend, ${m.trend.reason}`)}
		${site}</div>`;
}

function renderScores(m) {
	const both = [["mobile", m.lab.mobile], ["desktop", m.lab.desktop]];
	const rows = CATEGORIES.map(([k, label]) => `<tr><th scope="row">${label}</th>${both
		.map(([d, s]) => `<td class="num">${s.ok ? `${check(`psi-${d}-${k}`, s.scores[k], s.scores[k])}${rating(rateScore(s.scores[k]), "")}` : "–"}</td>`)
		.join("")}</tr>`).join("");
	const missing = both.filter(([, s]) => !s.ok).map(([d, s]) => unavailable(`${d}, ${s.reason}`)).join("");
	return `<div class="group"><h3>Lighthouse scores</h3>
		<table class="data"><thead><tr><th>Category</th><th class="num">Mobile</th><th class="num">Desktop</th></tr></thead><tbody>${rows}</tbody></table>
		${missing}
		<p class="key">${ICON.good} 90 to 100 ${ICON.ni} 50 to 89 ${ICON.poor} under 50</p></div>`;
}

function renderProblems(m) {
	const mob = m.lab.mobile;
	const body = !mob.ok
		? unavailable(mob.reason)
		: !mob.issues.length
			? "<p>No failing performance audits.</p>"
			: `<ol class="list">${mob.issues
					.slice(0, 3)
					.map((x) => {
						const where = x.examples.find((e) => e.where)?.where;
						const saves = [x.timeMs && check(`lab-saving-ms-${x.id}`, x.timeMs, fmtMs(x.timeMs)), x.bytes && check(`lab-saving-bytes-${x.id}`, x.bytes, fmtBytes(x.bytes))].filter(Boolean);
						return `<li><strong>${esc(x.title)}</strong>${saves.length ? `<span class="muted">Could save ${saves.join(" and ")}</span>` : ""}${where ? `<span class="url">${esc(fileLabel(where))}</span>` : ""}</li>`;
					})
					.join("")}</ol>`;
	return `<div class="group"><h3>Top lab problems <span class="muted">mobile</span></h3>${body}</div>`;
}

function renderThirdParties(m) {
	const mob = m.lab.mobile;
	const t = m.thirdParty;
	const top = mob.ok ? mob.thirdPartyCost.slice(0, 5) : [];
	const max = top[0]?.mainMs || 1;
	const table = !mob.ok
		? unavailable(mob.reason)
		: top.length
			? `<table class="data bars"><thead><tr><th>Third party</th><th class="num">Main thread</th></tr></thead><tbody>${top
					.map((c, i) => `<tr><th scope="row">${esc(c.entity)}<span class="bar" style="width:${Math.max(1, (c.mainMs / max) * 100).toFixed(0)}%"></span></th><td class="num">${check(`third-party-main-${i + 1}`, c.mainMs, fmtMs(c.mainMs))}</td></tr>`)
					.join("")}</tbody></table>`
			: "<p>No third-party scripts found.</p>";
	const share = t.ok
		? `<p class="share" data-first-party="${esc(t.firstParty.join(","))}">Third parties made ${pct(t.thirdRequests, t.requests)}% of requests (${check("third-party-requests", t.thirdRequests, t.thirdRequests)} of ${check("urlscan-requests", t.requests, t.requests)}) and ${pct(t.thirdBytes, t.bytes)}% of bytes (${check("third-party-bytes", t.thirdBytes, fmtBytes(t.thirdBytes))} of ${check("urlscan-bytes", t.bytes, fmtBytes(t.bytes))}) in one desktop load by urlscan.io.</p>`
		: unavailable(`third-party share, ${t.reason}`);
	return `<div class="group"><h3>Top third parties <span class="muted">mobile main-thread time</span></h3>${table}${share}</div>`;
}

const renderPerformance = (m) => `${renderVitals(m)}<div class="cols cols-3">${renderScores(m)}${renderProblems(m)}${renderThirdParties(m)}</div>`;

function renderA11ySecurity(m) {
	const mob = m.lab.mobile;
	const a11y = mob.ok
		? `<p class="headline">Score ${check("psi-mobile-accessibility", mob.scores.accessibility, mob.scores.accessibility)} <span class="muted">of 100, mobile</span> ${rating(rateScore(mob.scores.accessibility))}</p>
			${mob.a11y.length ? `<ol class="list">${mob.a11y.slice(0, 3).map((a) => `<li><strong>${esc(a.title)}</strong>${a.selector ? `<code>${esc(a.selector)}</code>` : ""}</li>`).join("")}</ol>` : "<p>All automated checks pass.</p>"}
			<p class="note">Automated checks catch only part of WCAG. Passing them is not a conformance claim.</p>`
		: unavailable(mob.reason);
	const { observatory: o, ssl } = m.security;
	const row = (label, tool, body) => `<div><dt>${label} <span class="muted">${tool}</span></dt><dd>${body}</dd></div>`;
	const failing = o.ok ? o.tests.filter((x) => x.pass === false).map((x) => esc(x.name)) : [];
	const grades = ssl.ok ? [...new Set(ssl.endpoints.map((e) => e.grade))] : [];
	return `<div class="cols cols-2">
		<div class="group"><h3>Accessibility <span class="muted">Lighthouse</span></h3>${a11y}</div>
		<div class="group"><h3>Security and hosting</h3><dl class="facts">
			${row("Security headers", "Mozilla HTTP Observatory", o.ok ? `Grade ${check("observatory-grade", o.grade, o.grade)}, score ${check("observatory-score", o.score, o.score)} of 100 ${rating(rateGrade(o.grade))}${failing.length ? `<span class="sub">Failing: ${failing.join(", ")}</span>` : ""}` : unavailable(o.reason))}
			${row("TLS", "Qualys SSL Labs", ssl.ok ? `Grade ${check("ssl-grade", ssl.endpoints[0].grade, ssl.endpoints[0].grade)}${grades.length > 1 ? `, other addresses ${esc(grades.slice(1).join(", "))}` : ` on all ${ssl.endpoints.length} server address${ssl.endpoints.length === 1 ? "" : "es"}`} ${rating(rateGrade(ssl.endpoints[0].grade))}` : unavailable(ssl.reason))}
			${row("HTML validity", "W3C Nu HTML Checker", m.nu.ok ? `${check("nu-errors", m.nu.errors, m.nu.errors)} errors in the HTML as served` : unavailable(m.nu.reason))}
			${row("Green hosting", "Green Web Foundation", m.green.ok ? `${check("green", m.green.green ? "yes" : "no", m.green.green ? "Yes" : "No")}${m.green.green && m.green.hostedBy ? `, ${esc(m.green.hostedBy)}` : m.green.green ? "" : ". The Green Web Foundation has no verified renewable energy record for this host."}` : unavailable(m.green.reason))}
		</dl></div>
	</div>`;
}

function renderDesign(m, review) {
	const shot = (label, s, cls) => (s.ok && s.screenshot ? `<figure class="${cls}"><img src="${s.screenshot}" alt="Screenshot of the page, ${label}"><figcaption>${label}</figcaption></figure>` : `<figure class="${cls}">${unavailable(`${label} screenshot, ${s.reason ?? "none in the PageSpeed result"}`)}</figure>`);
	return `<div class="design"><div class="shots">${shot("Mobile", m.lab.mobile, "phone")}${shot("Desktop", m.lab.desktop, "desktop")}</div>
	<div class="prose design-notes"><h3>Design review</h3>${review ? markdown(review) : unavailable("no design review was written for this run")}</div></div>`;
}

const TABS = [
	["overview", "Overview", renderOverview],
	["performance", "Performance", renderPerformance],
	["accessibility-security", "Accessibility and security", renderA11ySecurity],
	["design", "Design", (m, f) => renderDesign(m, f["Design review"])],
];

function inlineTokens(css) {
	const tokens = asset("tokens.css");
	const block = (sel) => new Map([...tokens.match(new RegExp(`(?:^|\\n)${sel}\\s*\\{([\\s\\S]*?)\\}`))[1].matchAll(/(--dt-[\w-]+):\s*([^;]+);/g)].map(([, k, v]) => [k, v.trim()]));
	const defs = block(":root");
	const dark = block("\\[data-theme=\"dark\"\\]");
	const need = new Set();
	const visit = (text) => {
		for (const [, k] of text.matchAll(/var\((--dt-[\w-]+)/g)) {
			if (need.has(k)) continue;
			if (!defs.has(k)) throw new Error(`report.css uses ${k}, which tokens.css does not define`);
			need.add(k);
			visit(defs.get(k));
		}
	};
	visit(css);
	need.add("--logo-ink");
	defs.set("--logo-ink", "#1a1a1a");
	dark.set("--logo-ink", "#fff");
	const vars = (map) => [...need].filter((k) => map.has(k)).map((k) => `${k}:${map.get(k)}`).join(";");
	return `:root{color-scheme:light;${vars(defs)}}html[data-theme="dark"]{color-scheme:dark;${vars(dark)}}`;
}

const fontFace = (file, weight) => `@font-face{font-family:DynatraceFlow;font-weight:${weight};font-display:swap;src:url(data:font/woff;base64,${asset(`fonts/${file}`, "base64")}) format("woff")}`;

const logo = () => asset("Dynatrace_Logo_color_positive_horizontal.svg")
	.replace(/<\?xml[^>]*>|<!--[\s\S]*?-->/g, "")
	.replace(/<g id="[^"]*">\s*<\/g>/g, "")
	.replace(/\s(x|y|width|height|enable-background|xml:space|version|xmlns:xlink)="[^"]*"/g, "")
	.replaceAll('fill="#1A1A1A"', 'class="logo-ink"')
	.replace("<svg", '<svg class="logo" role="img" aria-label="Dynatrace"')
	.replace(/\s+/g, " ")
	.trim();

export function render(m, findings = {}, preparedBy = "") {
	const host = m.meta.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
	const date = m.meta.startedAt.slice(0, 10);
	const css = asset("report.css");
	const list = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
	const tools = list(m.tools.map((t) => (t.link ? `<a href="${esc(t.link)}">${esc(t.label)}</a>` : esc(t.label))));
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page audit: ${esc(host)}</title>
<style>${fontFace("DTFlow-Regular.woff", 400)}${fontFace("DTFlow-Medium.woff", 500)}${inlineTokens(css)}${css}</style>
</head>
<body>
<div class="page strato-tabs">
<header class="masthead">
	<div class="masthead-row">
		${logo()}
		<div class="title"><h1>Page audit: ${esc(host)}</h1><p class="run">Run ${esc(date)}${preparedBy ? ` · Prepared by ${esc(preparedBy)}` : ""}</p></div>
	</div>
	<div class="strato-tabs__list" role="tablist" aria-label="Report sections">${TABS.map(([id, label], i) => `<button class="strato-tabs__tab" role="tab" type="button" id="tab-${id}" data-hash="${id}" aria-controls="panel-${id}" aria-selected="${i === 0}"${i ? ' tabindex="-1"' : ""}><span class="strato-tabs__label">${label}</span></button>`).join("")}</div>
</header>
<main>
${TABS.map(([id, label, fn]) => `<section class="strato-tabs__panel" role="tabpanel" id="panel-${id}" aria-labelledby="tab-${id}" tabindex="0"><h2 class="panel-title">${label}</h2>${fn(m, findings)}</section>`).join("\n")}
</main>
<footer>Data from ${tools}, collected ${esc(date)}.</footer>
</div>
<script>${asset("report.js")}</script>
</body>
</html>`;
}

// ── CLI ──────────────────────────────────────────────────────────────────

if (import.meta.url === `file://${process.argv[1]}`) {
	const { values: args } = parseArgs({
		options: {
			data: { type: "string" },
			findings: { type: "string" },
			"first-party": { type: "string", default: "" },
			"prepared-by": { type: "string", default: "" },
			out: { type: "string" },
			"print-context": { type: "boolean" },
		},
	});
	if (!args.data) {
		console.error("usage: node build.mjs --data <dir> [--findings f.md] [--first-party a.com,b.net] [--prepared-by 'Name, Team'] [--out r.html] [--print-context]");
		process.exit(2);
	}
	const model = buildModel(args.data, args["first-party"].split(",").map((s) => s.trim()).filter(Boolean));
	if (args["print-context"]) {
		console.log(JSON.stringify(model, (k, v) => (k === "screenshot" ? undefined : v)));
		process.exit(0);
	}
	let findings = {};
	if (args.findings) {
		try {
			findings = readFindings(fs.readFileSync(args.findings, "utf8"));
		} catch (e) {
			console.error(e.message);
			process.exit(1);
		}
	}
	const out = args.out ?? path.join(args.data, "report.html");
	fs.writeFileSync(out, render(model, findings, args["prepared-by"]));
	console.log(`Report: ${out}`);
}
