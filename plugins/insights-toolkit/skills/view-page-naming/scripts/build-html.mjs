#!/usr/bin/env node
// dtctl views-query output (views.dql) -> one self-contained, interactive HTML file.
//   node build-html.mjs --data <dtctl -o json output | .jsonl> --frontend "<name>" --environment <url> \
//     --from <ISO> --to <ISO> --out <file.html>
// --data accepts dtctl's JSON envelope (inline records, or a "result-file" pointer to JSONL), a JSON
// array of records, or JSONL. Needs viewer/dist (node viewer/build.mjs), which ships prebuilt.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(HERE, "../viewer/dist");

const jsonl = (text) => text.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
const withConstant = (records, constant) => (constant ? records.map((r) => ({ ...constant, ...r })) : records);

/** Records from any of the dtctl output shapes (dtctl hoists constant columns; big results go to a file). */
export function readRecords(text, readFile = (p) => fs.readFileSync(p, "utf8")) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    return jsonl(text);
  }
  if (Array.isArray(doc)) return doc;
  const result = doc?.result ?? doc;
  if (result?.kind === "result-file") return withConstant(jsonl(readFile(result.path)), result.constant);
  if (Array.isArray(result?.records)) return withConstant(result.records, result.constant);
  // One-line JSONL: a single record, not an envelope.
  if (doc && typeof doc === "object" && !["result", "records", "ok", "error", "kind"].some((k) => k in doc)) return [doc];
  throw new Error("No records found in --data (expected dtctl query output)");
}

/** JSON or JS that is safe inside <script>: no "</script" can close the element early. */
const scriptSafe = (s) => s.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");

export function buildHtml({ records, frontend, environment, from, to, generatedAt, claude = [] }, js, css) {
  const data = JSON.stringify({ frontend, environment, timeframe: { from, to }, generatedAt, records, claude }).replace(/</g, "\\u003c");
  const title = `${frontend} · view names`.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${css.replace(/<\/(style)/gi, "<\\/$1")}</style>
</head>
<body>
<div id="root"></div>
<script id="uae-data" type="application/json">${data}</script>
<script>${scriptSafe(js)}</script>
</body>
</html>
`;
}

async function main() {
  const { values } = parseArgs({
    options: { data: { type: "string" }, frontend: { type: "string" }, environment: { type: "string" }, from: { type: "string" }, to: { type: "string" }, out: { type: "string" }, claude: { type: "string" } },
  });
  const missing = ["data", "frontend", "environment", "from", "to", "out"].filter((k) => !values[k]);
  if (missing.length) {
    console.error(`missing --${missing.join(", --")}\nusage: node build-html.mjs --data <dtctl output> --frontend "<name>" --environment <url> --from <ISO> --to <ISO> --out <file.html> [--claude <suggestions.json>]`);
    process.exit(1);
  }
  const js = path.join(DIST, "viewer.js"), css = path.join(DIST, "viewer.css");
  if (!fs.existsSync(js)) {
    console.error(`viewer bundle missing: ${js} (run node viewer/build.mjs)`);
    process.exit(2);
  }
  const records = readRecords(fs.readFileSync(values.data, "utf8"));
  // Claude's own suggestions: [{ id, title, why, rules: Rule[] }], see viewer/src/data.ts and SKILL.md.
  const claude = values.claude ? JSON.parse(fs.readFileSync(values.claude, "utf8")) : [];
  const { checkSuggestions } = await import(path.join(DIST, "lib.mjs"));
  const html = buildHtml({ records, frontend: values.frontend, environment: values.environment, from: values.from, to: values.to, generatedAt: new Date().toISOString(), claude },
    fs.readFileSync(js, "utf8"), fs.existsSync(css) ? fs.readFileSync(css, "utf8") : "");
  fs.writeFileSync(values.out, html);
  console.log([`records: ${records.length}, claude suggestions: ${claude.length}`, ...checkSuggestions(records, claude), `html: ${values.out} (${Math.round(html.length / 1024)} KB)`].join("\n"));
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
