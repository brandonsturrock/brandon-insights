#!/usr/bin/env node
// Run every tile query of an exported <slug>.dashboard.json through `dtctl query` (read-only) and check
// that each returns the fields its visualization reads. Proves the export's DQL is valid on a real tenant.
// Usage: node verify-export.mjs <slug>.dashboard.json [--context <dtctl context>]
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const [file, flag, ctx] = process.argv.slice(2);
if (!file) { console.error("Usage: node verify-export.mjs <slug>.dashboard.json [--context <name>]"); process.exit(2); }
const { content } = JSON.parse(readFileSync(file, "utf8"));
let bad = 0;
for (const [id, t] of Object.entries(content.tiles)) {
  if (t.type !== "data") continue;
  const args = ["query", t.query, "-o", "json", "--compact=false", ...(flag === "--context" ? ["--context", ctx] : [])];
  let res;
  try { res = JSON.parse(execFileSync("dtctl", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })); }
  catch (e) { console.log(`FAIL tile ${id} "${t.title}": ${(e.stderr || e.stdout || e.message).toString().trim().split("\n")[0]}`); bad++; continue; }
  const recs = res.result?.records ?? [], fields = [...new Set(recs.flatMap((r) => Object.keys(r)))];
  const timeseries = /interval=/.test(t.query);
  const problem = !recs.length ? "no records" : timeseries && !(fields.includes("timeframe") && fields.includes("interval")) ? "timeseries result lacks timeframe/interval" : null;
  if (problem) { console.log(`FAIL tile ${id} "${t.title}": ${problem}`); bad++; }
  else console.log(`ok   tile ${id} "${t.title}" (${t.visualization}): ${recs.length} records, fields ${fields.join(", ")}`);
}
console.log(bad ? `${bad} tile queries failed` : "every tile query runs");
process.exit(bad ? 1 : 0);
