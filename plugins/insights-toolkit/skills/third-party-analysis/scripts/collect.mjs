#!/usr/bin/env node
// Usage: node collect.mjs <url> --out <dir>
// Writes <dir>/meta.json and <dir>/raw/<source>.json per source that answered,
// or <dir>/raw/<source>.error.txt with the reason it is unavailable.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

const { values: args, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: "string" } } });
const target = new URL(positionals[0] ?? "");
if (!/^https?:$/.test(target.protocol) || !args.out) {
	console.error("usage: node collect.mjs <http(s) url> --out <dir>");
	process.exit(2);
}
const url = target.href;
const host = target.hostname;
const rawDir = path.join(args.out, "raw");
fs.mkdirSync(rawDir, { recursive: true });

// Read every key once, before the parallel requests: execFileSync blocks the event loop,
// and a keychain prompt would otherwise stall every source while it waits.
const KEYCHAIN = path.join(process.env.HOME, "Library/Keychains/work-tokens.keychain-db");
const KEYS = Object.fromEntries(["crUX", "pagespeed", "urlscan", "wpt"].map((service) => {
	try {
		return [service, execFileSync("security", ["find-generic-password", "-s", service, "-w", KEYCHAIN], { stdio: ["ignore", "pipe", "ignore"], timeout: 30_000 }).toString().trim()];
	} catch (e) {
		return [service, e.code === "ETIMEDOUT" ? "timeout" : null];
	}
}));
function key(service) {
	if (KEYS[service] === "timeout") throw new Error("keychain did not answer within 30s (locked?)");
	if (!KEYS[service]) throw new Error(`no API key: \`token ${service}\` returned nothing`);
	return KEYS[service];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function http(u, { method = "GET", headers = {}, body, timeout = 60_000, ok = [200] } = {}) {
	const res = await fetch(u, {
		method,
		headers: { "User-Agent": "third-party-analysis/1.0", ...headers },
		body: body && JSON.stringify(body),
		signal: AbortSignal.timeout(timeout),
	});
	const text = await res.text();
	if (!ok.includes(res.status)) {
		let msg = text.slice(0, 200);
		try { msg = JSON.parse(text).error?.message ?? JSON.parse(text).message ?? msg; } catch {}
		const err = new Error(`HTTP ${res.status}: ${msg}`);
		err.status = res.status;
		throw err;
	}
	return { status: res.status, json: () => JSON.parse(text) };
}

async function poll(fn, { every, maxMs, what }) {
	const end = Date.now() + maxMs;
	while (Date.now() < end) {
		const done = await fn();
		if (done) return done;
		await sleep(every);
	}
	throw new Error(`${what} not ready after ${maxMs / 1000}s`);
}

async function crux(body) {
	try {
		const res = await http(`https://chromeuxreport.googleapis.com/v1/records:${body.collectionPeriodCount ? "queryHistoryRecord" : "queryRecord"}?key=${key("crUX")}`, {
			method: "POST", headers: { "Content-Type": "application/json" }, body,
		});
		return res.json();
	} catch (e) {
		if (e.status === 404) throw new Error("not enough Chrome traffic for a CrUX record");
		throw e;
	}
}

const psi = (strategy) => async () => {
	const q = new URLSearchParams({ url, strategy, key: key("pagespeed") });
	for (const c of ["performance", "accessibility", "best-practices", "seo"]) q.append("category", c);
	const result = (await http(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${q}`, { timeout: 150_000 })).json();
	const shot = result.lighthouseResult?.audits?.["final-screenshot"]?.details?.data;
	if (shot) fs.writeFileSync(path.join(args.out, `psi-${strategy}.jpg`), Buffer.from(shot.split(",")[1], "base64"));
	return result;
};

const SOURCES = {
	"crux-url": () => crux({ url }),
	"crux-origin": () => crux({ origin: target.origin }),
	// URL history first; a page without enough traffic falls back to the origin's history.
	"crux-history": async () => {
		try {
			return await crux({ url, collectionPeriodCount: 25 });
		} catch {
			return crux({ origin: target.origin, collectionPeriodCount: 25 });
		}
	},
	"psi-mobile": psi("mobile"),
	"psi-desktop": psi("desktop"),
	urlscan: async () => {
		const headers = { "API-Key": key("urlscan"), "Content-Type": "application/json" };
		const { uuid } = (await http("https://urlscan.io/api/v1/scan/", { method: "POST", headers, body: { url, visibility: "unlisted" } })).json();
		await sleep(10_000);
		const result = await poll(async () => {
			const r = await http(`https://urlscan.io/api/v1/result/${uuid}/`, { headers, ok: [200, 404] });
			return r.status === 200 && r.json();
		}, { every: 5_000, maxMs: 120_000, what: "urlscan result" });
		const shot = await fetch(`https://urlscan.io/screenshots/${uuid}.png`, { signal: AbortSignal.timeout(30_000) });
		if (shot.ok) fs.writeFileSync(path.join(args.out, "urlscan.png"), Buffer.from(await shot.arrayBuffer()));
		return result;
	},
	observatory: async () => {
		await http(`https://observatory-api.mdn.mozilla.net/api/v2/scan?host=${host}`, { method: "POST" });
		return (await http(`https://observatory-api.mdn.mozilla.net/api/v2/analyze?host=${host}`)).json();
	},
	"w3c-nu": async () => (await http(`https://validator.w3.org/nu/?doc=${encodeURIComponent(url)}&out=json`, { timeout: 90_000 })).json(),
	ssllabs: async () => {
		const base = `https://api.ssllabs.com/api/v3/analyze?host=${host}`;
		let first = true;
		return poll(async () => {
			const r = (await http(first ? `${base}&fromCache=on&maxAge=24` : base)).json();
			first = false;
			if (r.status === "ERROR") throw new Error(r.statusMessage);
			return r.status === "READY" && r;
		}, { every: 15_000, maxMs: 180_000, what: "SSL Labs scan" });
	},
	greencheck: async () => (await http(`https://api.thegreenwebfoundation.org/api/v3/greencheck/${host}`)).json(),
	wpt: async () => {
		// ponytail: untested, no API key yet. Legacy runtest/jsonResult flow from docs.webpagetest.org.
		const k = key("wpt");
		const started = (await http(`https://www.webpagetest.org/runtest.php?url=${encodeURIComponent(url)}&f=json&runs=1&mobile=1`, { headers: { "X-WPT-API-KEY": k } })).json();
		if (started.statusCode !== 200) throw new Error(started.statusText);
		return poll(async () => {
			const r = (await http(`https://www.webpagetest.org/jsonResult.php?test=${started.data.testId}`, { headers: { "X-WPT-API-KEY": k } })).json();
			if (r.statusCode >= 400) throw new Error(r.statusText);
			return r.statusCode === 200 && r;
		}, { every: 10_000, maxMs: 300_000, what: "WebPageTest run" });
	},
};

fs.writeFileSync(path.join(args.out, "meta.json"), JSON.stringify({ url, host, startedAt: new Date().toISOString() }, null, "\t"));

const results = await Promise.all(Object.entries(SOURCES).map(async ([name, run]) => {
	const t0 = Date.now();
	for (const f of [`${name}.json`, `${name}.error.txt`]) fs.rmSync(path.join(rawDir, f), { force: true });
	try {
		fs.writeFileSync(path.join(rawDir, `${name}.json`), JSON.stringify(await run()));
		return `${name}: ok (${Math.round((Date.now() - t0) / 1000)}s)`;
	} catch (e) {
		const reason = e.name === "TimeoutError" ? "request timed out" : e.message;
		fs.writeFileSync(path.join(rawDir, `${name}.error.txt`), reason);
		return `${name}: unavailable: ${reason}`;
	}
}));
console.log(results.join("\n"));
