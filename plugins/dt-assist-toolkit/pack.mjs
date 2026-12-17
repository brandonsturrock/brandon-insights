#!/usr/bin/env node
// Packs the Dynatrace Assist skills as Knowledge Base zips:
//   node pack.mjs [page-tour] [monthly-deck] [trending-deck] [monthly-review] [trending-review] [frontend-memory] [insights-context] [--out <dir>]     all by default; --out default ~/Downloads
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILLS = { "page-tour": ["page-tour/pack.mjs"], "monthly-deck": ["decks/gen.mjs", "monthly-deck"], "trending-deck": ["decks/gen.mjs", "trending-deck"], "monthly-review": ["monthly-review/pack.mjs"], "trending-review": ["trending-review/pack.mjs"], "frontend-memory": ["frontend-memory/pack.mjs"], "insights-context": ["../development/skills/dt-assist-build/scripts/pack.mjs", "--src", path.join(HERE, "insights-context", "skill")] };
const { values: a, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: "string", default: path.join(os.homedir(), "Downloads") } } });
const unknown = positionals.filter((s) => !SKILLS[s]);
if (unknown.length) { console.error(`unknown skill ${unknown.join(", ")}; pick from ${Object.keys(SKILLS).join(", ")}`); process.exit(1); }
fs.mkdirSync(a.out, { recursive: true });
let status = 0;
for (const s of positionals.length ? positionals : Object.keys(SKILLS)) {
  const [script, ...args] = SKILLS[s];
  status ||= spawnSync(process.execPath, [path.join(HERE, script), ...args, "--out", a.out], { stdio: "inherit" }).status ?? 1;
}
process.exit(status);
