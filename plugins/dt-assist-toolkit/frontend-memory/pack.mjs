#!/usr/bin/env node
// Packs frontend-memory, a prompt-only Dynatrace Assist skill that writes per-frontend memory files:
//   node frontend-memory/pack.mjs [--out <dir>]          writes <out>/frontend-memory.zip, default ~/Downloads
// The zip holds skill/SKILL.md and skill/references, plus references/queries.md generated from queries/*.dql.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PACKER = path.join(HERE, "..", "..", "development", "skills", "dt-assist-build", "scripts", "pack.mjs");
const FRONTENDS = path.join(HERE, "..", "monthly-review", "queries", "frontends.dql");
const read = (f) => fs.readFileSync(f, "utf8");

// The order Step 3 of SKILL.md runs them in, and what each returns.
export const QUERIES = {
  "app-id": "The frontend's `dt.rum.application.entity` (settings scope), `dt.smartscape.frontend` and `frontend.type`, from the last hour.",
  overview: "One row: sessions, % signed in, % mobile, median session seconds, median interactions, sessions with Session Replay, top countries. Sampled.",
  views: "The 40 most-visited `view.name` values: navigations, sessions, the detected name and up to 5 raw URL paths. Sampled.",
  actions: "The 60 most frequent user actions: name, type (hard_navigation, soft_navigation, same_view), count, sessions, % with requests, the views they land on and the element tags clicked. Sampled.",
  "action-requests": "Per user action, its total first-party non-static requests and its top 4 as `METHOD path (count)` (`?` when the method isn't recorded), over the last `{{.hours}}` hours. Not sampled: it joins two reads.",
  "name-shapes": "User action and view names that differ only by an ID or number: the shape with `:id:`, how many names it splits into, events and 3 examples. Last 24 hours.",
  "property-sample": "One example event per property kind (event, session) and event type, with every property field on it. Shows which keys exist.",
};
const LATER = {
  "property-values": "For one property (`--set property=<full field name>`): events, sessions, distinct values, up to 8 values and the event types it is on. Run after the others, once per key.",
};

export function queriesMd() {
  const block = (name, why, file = path.join(HERE, "queries", `${name}.dql`)) => `## ${name}\n\n${why}\n\n\`\`\`dql\n${read(file).trim()}\n\`\`\`\n`;
  return `# Queries\n\nEach query is DQL with \`{{.frontend}}\` as its variable (and \`{{.hours}}\` or \`{{.property}}\` where shown), which \`--set\` fills. Copy a block exactly as it is into \`/tmp/frontend-memory/<name>.dql\` with \`write_file\`; never edit the DQL.\n\n` +
    block("frontends", "The busiest frontends, by page loads in the last 7 days. Run it with no `--set`.", FRONTENDS) +
    block("probe", "The sampling probe: run it with `--default-sampling-ratio 1000` and read `metadata.scannedBytes`.") +
    Object.entries({ ...QUERIES, ...LATER }).map(([n, why]) => block(n, why)).join("\n");
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values: a } = parseArgs({ options: { out: { type: "string", default: path.join(os.homedir(), "Downloads") } } });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "frontend-memory-"));
  const dir = path.join(tmp, "skill");
  fs.cpSync(path.join(HERE, "skill"), dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "references", "queries.md"), queriesMd());
  const r = spawnSync(process.execPath, [PACKER, "--src", dir, "--out", a.out], { stdio: "inherit" });
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(r.status ?? 1);
}
