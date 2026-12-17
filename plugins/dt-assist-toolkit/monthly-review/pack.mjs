#!/usr/bin/env node
// Packs monthly-review, the prompt-only Dynatrace Assist edition of the monthly deck (no engine, no new Function):
//   node monthly-review/pack.mjs [--out <dir>]          writes <out>/monthly-review.zip, default ~/Downloads
// The zip holds skill/SKILL.md and skill/references, plus two generated references: queries.md from queries/*.dql, and
// findings-prompt.md from insights-toolkit's monthly-deck, with its input section pointed at these queries.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PACKER = path.join(HERE, "..", "..", "development", "skills", "dt-assist-build", "scripts", "pack.mjs");
const PROMPT = path.join(HERE, "..", "..", "insights-toolkit", "skills", "monthly-deck", "references", "findings-prompt.md");
const read = (f) => fs.readFileSync(f, "utf8");

// The order Step 3 of SKILL.md runs them in, and what each returns.
export const QUERIES = {
  kpis: "One row: this month and the previous month, with the change in percent and a rating for each Core Web Vital.",
  daily: "One row per day of the month: sessions by device and the daily p75 of each Core Web Vital, with chart heights and threshold positions.",
  devices: "One row per device type: sessions, share, page loads and p75s.",
  tiers: "One row: the share of page loads rated good, needs improvement and poor, per Core Web Vital. Sampled.",
  pages: "The 10 busiest pages: visits, p75s, errors per page load and bar widths. Sampled.",
  "error-rates": "One row per day: the share of sessions with a request error and with a JS error, with chart heights.",
  "error-events": "One row per day: request and JS error events, with chart heights.",
  "top-exceptions": "The 8 most frequent JavaScript exceptions, with bar widths. Sampled.",
  "top-request-errors": "The 8 most frequent failed requests, with bar widths. Sampled.",
};

export function queriesMd() {
  const block = (name, why) => `## ${name}\n\n${why}\n\n\`\`\`dql\n${read(path.join(HERE, "queries", `${name}.dql`)).trim()}\n\`\`\`\n`;
  return `# Queries\n\nEach query is DQL with \`{{.frontend}}\` as its only variable, which \`--set frontend=…\` fills. Copy a block exactly as it is into \`/tmp/monthly-review/<name>.dql\` with \`write_file\`; never edit the DQL.\n\n` +
    block("frontends", "The busiest frontends, by page loads in the last 7 days. Run it with no `--set`.") +
    block("probe", "The sampling probe: run it with `--default-sampling-ratio 1000` and read `metadata.scannedBytes`.") +
    Object.entries(QUERIES).map(([n, why]) => block(n, why)).join("\n");
}

const swap = (src, from, to) => {
  if (!src.includes(from)) throw new Error(`findings-prompt.md: "${from.slice(0, 50)}…" not found; update monthly-review/pack.mjs`);
  return src.split(from).join(to);
};
export function findingsPrompt() {
  let s = read(PROMPT);
  const i = s.indexOf("## 2. Input"), j = s.indexOf("## 3. Audience");
  if (i < 0 || j < i) throw new Error("findings-prompt.md: sections 2 and 3 not found; update monthly-review/pack.mjs");
  s = s.slice(0, i) + `## 2. Input

Analyse only the query results from SKILL.md, Step 3. The tables named below are these results:

| Below | Query |
|---|---|
| Month over Month | \`kpis\`: this month against \`*_prev\`, with \`*_change_pct\` |
| Daily Sessions, Daily CWV p75 | \`daily\` |
| Device Comparison | \`devices\` |
| CWV Tiers | \`tiers\` |
| Top Pages | \`pages\` |
| Daily Error Rates | \`error-rates\` (share of sessions) |
| Daily Error Counts | \`error-events\` (events) |
| Top Exceptions, Top Request Errors | \`top-exceptions\`, \`top-request-errors\` |

Format numbers as \`references/slides.md\` says (\`1.55s\`, \`180ms\`, CLS to 3 decimals, thousands separators). A null means not measured; never treat it as zero. Ignore the \`*_h\` and \`*_w\` fields: they only size the charts.

` + s.slice(j);
  s = swap(s, "Write exactly these sections. `build-deck.mjs` exits with code 3 and lists\nevery rule a file breaks; fix those and rebuild.",
    "Write exactly these sections. Nothing checks them for you: go through every\nrule below before you build the deck.");
  s = swap(s, "- Don't write a `## Raw Data` section. The skill appends the printed tables\n  after your sections, and the build ignores them.\n", "");
  if (/SKILL_BASE_DIR|build-deck|\$WORK|print-tables/.test(s)) throw new Error("findings-prompt.md: CLI wording left after the swaps; update monthly-review/pack.mjs");
  return s;
}

export function writeSource(dir) {
  fs.cpSync(path.join(HERE, "skill"), dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "references", "queries.md"), queriesMd());
  fs.writeFileSync(path.join(dir, "references", "findings-prompt.md"), findingsPrompt());
  return dir;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values: a } = parseArgs({ options: { out: { type: "string", default: path.join(os.homedir(), "Downloads") } } });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "monthly-review-"));
  const r = spawnSync(process.execPath, [PACKER, "--src", writeSource(path.join(tmp, "skill")), "--out", a.out], { stdio: "inherit" });
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(r.status ?? 1);
}
