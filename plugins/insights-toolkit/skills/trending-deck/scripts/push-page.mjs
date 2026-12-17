#!/usr/bin/env node
// push-page.mjs: shared by monthly-deck and trending-deck (byte-identical copies).
// Creates or updates a Dynatrace Pages page from one HTML file. Node port of the dt-pages push-page.sh; needs only dtctl.
//   node push-page.mjs --in <page.html> --name "<name>" --description "<desc>" [--context <ctx>] [--note "<snapshot note>"]
// The first run creates the page and writes <page.html>.docid. Later runs update that page in place and keep the
// previous version as a snapshot. Prints "created: <url>" or "updated: <url>" (the view-page link).
// Exit 1: dtctl refused (its output is printed). Exit 2: dtctl not found.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { resolveDtctl } from "./run-queries.mjs";

export function manifest(html, name, description) {
  return { type: "page", name, description, content: { version: 1, html } };
}

export function viewUrl(environment, id) {
  return `${environment.replace(/\/+$/, "")}/ui/intent/dynatrace.pages/view-page#${encodeURIComponent(JSON.stringify({ "dt.document.id": id }))}`;
}

function dtctl(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* reported below */ }
  return { json, text: (r.stdout + r.stderr).trim() || r.error?.message || "" };
}

async function main() {
  const { values: a } = parseArgs({ options: { in: { type: "string" }, name: { type: "string" }, description: { type: "string" }, context: { type: "string" }, note: { type: "string" } } });
  if (!a.in || !a.name) { console.error('usage: push-page.mjs --in <page.html> --name "<name>" [--description "<desc>"] [--context <ctx>] [--note "<snapshot note>"]'); process.exit(1); }
  const html = fs.readFileSync(a.in, "utf8");
  if (!/^<!DOCTYPE html>/i.test(html)) { console.error("page must start with <!DOCTYPE html>"); process.exit(1); }
  const cmd = resolveDtctl();
  if (!cmd) { console.error("dtctl not found: run the setup skill (/tools:setup), then restart Claude Code"); process.exit(2); }
  const ctx = a.context ? ["--context", a.context] : [];

  const idFile = `${a.in}.docid`;
  const id = fs.existsSync(idFile) ? fs.readFileSync(idFile, "utf8").trim() : "";
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "push-page-"));
  const manFile = path.join(tmp, "page.json");
  fs.writeFileSync(manFile, JSON.stringify(manifest(html, a.name, a.description || "")));
  const snapshot = id ? ["--id", id, "--create-snapshot", "--snapshot-description", (a.note || "Before: update from Claude Code").slice(0, 128)] : [];
  const out = dtctl(cmd, ["apply", "-f", manFile, ...snapshot, "-o", "json", "--plain", "--agent", ...ctx]);
  fs.rmSync(tmp, { recursive: true, force: true });
  if (!out.json?.ok || !out.json.result?.id) { console.error(out.text); process.exit(1); }
  fs.writeFileSync(idFile, out.json.result.id + "\n");

  const contexts = dtctl(cmd, ["config", "get-contexts", "-o", "json", "--plain", "--agent"]).json?.result || [];
  const want = a.context || dtctl(cmd, ["config", "current-context", "--plain"]).text;
  const env = contexts.find((c) => c.Name === want)?.Environment;
  console.log(`${out.json.result.action || (id ? "updated" : "created")}: ${env ? viewUrl(env, out.json.result.id) : `document ${out.json.result.id}`}`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
