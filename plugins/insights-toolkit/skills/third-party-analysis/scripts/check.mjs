#!/usr/bin/env node
// Usage: node check.mjs --data <dir> [--report report.html]
// Reads values straight from raw/*.json (not through build.mjs) and checks that every
// data-check number in the report matches, both its data-value and the text a reader sees.
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({ options: { data: { type: "string" }, report: { type: "string" } } });
const dir = args.data;
const html = fs.readFileSync(args.report ?? path.join(dir, "report.html"), "utf8");
const raw = (id) => {
	const f = path.join(dir, "raw", `${id}.json`);
	return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null;
};

const CWV = { lcp: ["largest_contentful_paint", 2500], inp: ["interaction_to_next_paint", 200], cls: ["cumulative_layout_shift", 0.1] };
const p75s = (rec) => Object.fromEntries(Object.entries(CWV).map(([k, [key]]) => [k, rec.metrics[key]?.percentiles.p75 ?? null]));
const assessment = (vals) => {
	const present = Object.entries(vals).filter(([, v]) => v !== null);
	return present.length < 2 ? undefined : present.every(([k, v]) => Number(v) <= CWV[k][1]) ? "Passed" : "Failed";
};

const expected = {};
const cruxUrl = raw("crux-url");
const cruxOrigin = raw("crux-origin");
const crux = cruxUrl ?? cruxOrigin;
if (crux) {
	const vals = p75s(crux.record);
	for (const [k, v] of Object.entries(vals)) expected[`crux-${k}`] = v;
	expected["crux-assessment"] = assessment(vals);
}
if (cruxUrl && cruxOrigin) {
	const vals = p75s(cruxOrigin.record);
	for (const [k, v] of Object.entries(vals)) expected[`crux-origin-${k}`] = v;
	expected["crux-origin-assessment"] = assessment(vals);
}
const lhr = { mobile: raw("psi-mobile")?.lighthouseResult, desktop: raw("psi-desktop")?.lighthouseResult };
for (const [device, l] of Object.entries(lhr)) {
	if (!l) continue;
	for (const c of ["performance", "accessibility", "best-practices", "seo"]) expected[`psi-${device}-${c}`] = Math.round(l.categories[c].score * 100);
}
if (lhr.mobile) {
	const tp = (lhr.mobile.audits["third-parties-insight"]?.details?.items ?? []).map((i) => i.mainThreadTime ?? 0).sort((p, q) => q - p);
	tp.slice(0, 5).forEach((ms, i) => (expected[`third-party-main-${i + 1}`] = ms));
}
const scan = raw("urlscan");
if (scan) {
	const firstParty = [scan.page.apexDomain, ...(html.match(/data-first-party="([^"]*)"/)?.[1].split(",").filter(Boolean) ?? [])];
	const third = scan.stats.domainStats.filter((d) => !firstParty.some((f) => d.domain === f || d.domain.endsWith(`.${f}`)));
	expected["urlscan-requests"] = scan.stats.domainStats.reduce((t, d) => t + d.count, 0);
	expected["urlscan-bytes"] = scan.stats.domainStats.reduce((t, d) => t + (d.encodedSize ?? 0), 0);
	expected["third-party-requests"] = third.reduce((t, d) => t + d.count, 0);
	expected["third-party-bytes"] = third.reduce((t, d) => t + (d.encodedSize ?? 0), 0);
}
const obs = raw("observatory");
if (obs) Object.assign(expected, { "observatory-grade": obs.scan.grade, "observatory-score": obs.scan.score });
const ssl = raw("ssllabs");
if (ssl) expected["ssl-grade"] = ssl.endpoints[0].grade;
const nu = raw("w3c-nu");
if (nu) expected["nu-errors"] = nu.messages.filter((m) => m.type === "error").length;
const green = raw("greencheck");
if (green) expected.green = green.green ? "yes" : "no";

// The report shows only the top lab problems, so their savings are checked when present, not required.
function optional(key) {
	const m = key.match(/^lab-saving-(ms|bytes)-(.+)$/);
	const audit = m && lhr.mobile?.audits[m[2]];
	if (!audit) return undefined;
	if (m[1] === "ms") return Math.max(0, ...Object.values(audit.metricSavings ?? {}).filter((v) => v > 0));
	return audit.details?.overallSavingsBytes ?? audit.details?.debugData?.wastedBytes;
}

// "2.4 s" → 2400, "182 ms" → 182, "8.2 MB" → 8.2e6, "<1 KB" → 0, "0.00" → 0, "Yes" → "yes"
function parseShown(text) {
	const m = text.trim().match(/^<?([\d.,]+)\s*(ms|s|KB|MB)?$/);
	if (!m) return text.trim().toLowerCase();
	const n = Number(m[1].replace(/,/g, ""));
	return { ms: n, s: n * 1000, KB: n * 1e3, MB: n * 1e6 }[m[2]] ?? n;
}
// Tolerance is the rounding each display format applies.
const close = (shown, want) => Math.abs(shown - want) <= Math.max(0.006, Math.abs(want) * 0.03, want >= 1000 && want < 1e5 ? 50 : 0, want >= 1e5 ? 5e4 : 0);

const found = [...html.matchAll(/data-check="([^"]+)" data-value="([^"]*)">([^<]*)</g)].map(([, key, value, text]) => ({ key, value, text }));

let failures = 0;
const fail = (msg) => {
	failures++;
	console.log(`FAIL ${msg}`);
};
function compare(key, want, got) {
	if (typeof want === "string" && want.trim() !== "" && !Number.isNaN(Number(want))) want = Number(want); // CrUX sends CLS as "0.05"
	if (typeof want === "number") {
		if (Number(got.value) !== want) fail(`${key}: data-value ${got.value} != raw ${want}`);
		const shown = parseShown(got.text);
		if (typeof shown !== "number" || !close(shown, want)) fail(`${key}: shown "${got.text}" doesn't match raw ${want}`);
	} else if (got.value.toLowerCase() !== String(want).toLowerCase()) fail(`${key}: "${got.value}" != raw "${want}"`);
}
for (const [key, want] of Object.entries(expected)) {
	if (want === undefined || want === null) continue;
	if (!found.some((f) => f.key === key)) fail(`${key}: expected ${want}, not in report`);
}
for (const got of found) {
	const want = got.key in expected ? expected[got.key] : optional(got.key);
	if (want === undefined || want === null) fail(`${got.key}: in report but no raw source to check it against`);
	else compare(got.key, want, got);
}

const panels = [...html.matchAll(/<section [^>]*role="tabpanel"[^>]*>([\s\S]*?)<\/section>/g)];
if (panels.length !== 4) fail(`expected 4 tab panels, found ${panels.length}`);
for (const [tag, body] of panels) {
	const text = body.replace(/<h2 class="panel-title">[^<]*<\/h2>/, "").replace(/<[^>]+>/g, "").trim();
	if (text.length < 20) fail(`tab panel ${tag.match(/id="([^"]+)"/)?.[1]} is empty`);
}

console.log(`${found.length} values checked against raw JSON, ${panels.length} tab panels, ${failures} failures.`);
process.exit(failures ? 1 : 0);
