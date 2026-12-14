#!/usr/bin/env node
// Picks one real page load near the page's LCP p75 and runs every query the tour
// needs through dtctl (no shell, no /tmp).
//   node run-queries.mjs --list-frontends [--context <ctx>]
//   node run-queries.mjs --list-pages --frontend <name> [--context <ctx>]        pages with ≥ MIN_LOADS hard navigations
//   node run-queries.mjs --list-browsers --frontend <name> --page <page> [--context <ctx>]
//   node run-queries.mjs --frontend <name> --page <page> --out <dir> [--context <ctx>] [--browser <name>] [--pick 0|1|2]
// Writes <out>/data/*.json (the full-page-analysis files) and <out>/meta.json.
// Exit 1: a query failed. Exit 2: dtctl missing. Exit 4: too few loads, or no load matched (the message says which).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { PARTIAL, TourError, collect, listBrowsers, listFrontends, listPages } from "./lib/tour.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const Q = path.join(HERE, "..", "references", "queries");

export function resolveDtctl(env = process.env, platform = process.platform, exists = fs.existsSync) {
  const p = platform === "win32" ? path.win32 : path.posix;
  for (const dir of (env.PATH || "").split(p.delimiter).filter(Boolean)) {
    if (exists(p.join(dir, "dtctl")) || exists(p.join(dir, "dtctl.exe"))) return "dtctl";
  }
  const fallbacks = platform === "win32"
    ? (env.LOCALAPPDATA ? [path.win32.join(env.LOCALAPPDATA, "dtctl", "dtctl.exe")] : [])
    : [path.join(os.homedir(), ".local/bin/dtctl"), "/usr/local/bin/dtctl", "/opt/homebrew/bin/dtctl"];
  return fallbacks.find((f) => exists(f)) ?? null;
}

let DTCTL = null, CONTEXT = null;
function exec(args) {
  return new Promise((resolve) => {
    let stdout = "", stderr = "";
    const child = spawn(DTCTL, args, { stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e) => resolve({ stdout, stderr: e.message }));
    child.on("close", () => resolve({ stdout, stderr }));
  });
}

// One query → { ok, rows, error, scannedBytes }.
export function parseEnvelope(stdout, stderr = "") {
  let env = null;
  try { env = JSON.parse(stdout.split("\n").find((l) => l.startsWith("{")) || ""); } catch { /* below */ }
  if (env?.ok === true && env.result?.kind === "records") {
    const partial = (env.context?.warnings ?? []).find((w) => PARTIAL.test(w));
    if (partial) return { ok: false, rows: [], error: `PARTIAL result (scan limit reached): ${partial}` };
    // --agent moves columns identical in every row into result.constant.
    const rows = (env.result.records ?? []).map((r) => ({ ...(env.result.constant || {}), ...r }));
    return { ok: true, rows, scannedBytes: env.metadata?.scannedBytes };
  }
  return { ok: false, rows: [], error: env?.error?.message ?? (stderr.split("\n")[0].trim() || "unparseable dtctl output (dtctl too old? run the setup skill)") };
}
async function query(file, params) {
  const set = Object.entries(params).flatMap(([k, v]) => ["--set", `${k}=${v}`]);
  const { stdout, stderr } = await exec(["query", "-f", path.join(Q, file), ...set, "-o", "json", "--agent", "--spill=never", ...(CONTEXT ? ["--context", CONTEXT] : [])]);
  return parseEnvelope(stdout, stderr);
}

const die = (msg, code = 1) => { console.error(msg); process.exit(code); };

async function main() {
  const { values: a } = parseArgs({ options: {
    "list-frontends": { type: "boolean" }, "list-pages": { type: "boolean" }, "list-browsers": { type: "boolean" }, help: { type: "boolean" }, frontend: { type: "string" }, page: { type: "string" },
    out: { type: "string" }, context: { type: "string" }, browser: { type: "string" }, pick: { type: "string", default: "0" } } });
  if (a.help) { console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 10).join("\n")); return; }
  DTCTL = resolveDtctl();
  if (!DTCTL) die("dtctl not found: run the setup skill (/tools:setup), then restart Claude Code", 2);
  CONTEXT = a.context || null;
  if (a["list-frontends"]) return console.log((await listFrontends(query)).join("\n"));
  if (!a.frontend) die("missing --frontend");
  if (a["list-pages"]) return console.log((await listPages(query, a.frontend)).join("\n"));
  if (!a.page) die("missing --page");
  if (a["list-browsers"]) return console.log((await listBrowsers(query, a.frontend, a.page)).join("\n"));
  if (!a.out) die("missing --out");
  const { meta, data } = await collect(query, { ...a, context: CONTEXT }, console.log);
  fs.mkdirSync(path.join(a.out, "data"), { recursive: true });
  for (const [name, env] of Object.entries(data)) fs.writeFileSync(path.join(a.out, "data", `${name}.json`), JSON.stringify(env));
  fs.writeFileSync(path.join(a.out, "meta.json"), JSON.stringify(meta, null, 1));
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); } catch (e) { die(e.message, e instanceof TourError ? e.code : 1); }
}
