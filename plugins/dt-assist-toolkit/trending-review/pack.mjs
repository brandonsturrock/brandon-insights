#!/usr/bin/env node
// Packs trending-review, the prompt-only Dynatrace Assist edition of the trending deck (no engine, no new Function):
//   node trending-review/pack.mjs [--out <dir>]          writes <out>/trending-review.zip, default ~/Downloads
// The zip holds skill/SKILL.md and skill/references, plus two generated references: queries.md from queries/*.dql (and
// monthly-review's frontends.dql), and findings-prompt.md from insights-toolkit's trending-deck, with its input section
// pointed at these queries. The slides use monthly-review's theme, so there is no theme of its own.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PACKER = path.join(HERE, "..", "..", "development", "skills", "dt-assist-build", "scripts", "pack.mjs");
const PROMPT = path.join(HERE, "..", "..", "insights-toolkit", "skills", "trending-deck", "references", "findings-prompt.md");
const FRONTENDS = path.join(HERE, "..", "monthly-review", "queries", "frontends.dql");
const read = (f) => fs.readFileSync(f, "utf8");

// The order Step 2 of SKILL.md runs them in, and what each returns.
export const QUERIES = {
  traffic: "One row per month: sessions, navigations and XHR requests, the change on the month before, and the desktop share. `period` names the six months.",
  "cwv-monthly": "One row per month: the p75 of each Core Web Vital, blended across devices, with a rating.",
  weekly: "One row per week: sessions and the p75 of each Core Web Vital, with chart heights and threshold positions.",
  "weekly-device": "One row per week and device type: the p75 of each Core Web Vital. For the findings only.",
  browsers: "The top 6 browser × device panels by last month's visits: one row per panel and month, with the panel's latest p75s and share, and each month's visits, chart height and p75s.",
};

export function queriesMd() {
  const block = (name, why, file = path.join(HERE, "queries", `${name}.dql`)) => `## ${name}\n\n${why}\n\n\`\`\`dql\n${read(file).trim()}\n\`\`\`\n`;
  return `# Queries\n\nEach query is DQL with \`{{.frontend}}\` as its only variable, which \`--set frontend=…\` fills. Copy a block exactly as it is into \`/tmp/trending-review/<name>.dql\` with \`write_file\`; never edit the DQL. None of them needs sampling.\n\n` +
    block("frontends", "The busiest frontends, by page loads in the last 7 days. Run it with no `--set`.", FRONTENDS) +
    Object.entries(QUERIES).map(([n, why]) => block(n, why)).join("\n");
}

const swap = (src, from, to) => {
  if (!src.includes(from)) throw new Error(`findings-prompt.md: "${from.slice(0, 50)}…" not found; update trending-review/pack.mjs`);
  return src.split(from).join(to);
};
export function findingsPrompt() {
  let s = read(PROMPT);
  const i = s.indexOf("## 2. Input"), j = s.indexOf("## 3. Audience");
  if (i < 0 || j < i) throw new Error("findings-prompt.md: sections 2 and 3 not found; update trending-review/pack.mjs");
  s = s.slice(0, i) + `## 2. Input

Analyse only the query results from SKILL.md, Step 2. The tables named below are these results:

| Below | Query |
|---|---|
| Monthly Traffic | \`traffic\`: \`desktop_pct\` is the desktop share, \`*_change_pct\` the change on the month before |
| Monthly CWV p75 | \`cwv-monthly\`, blended across devices |
| Weekly CWV p75 | \`weekly\`, blended |
| Weekly CWV p75 by Device | \`weekly-device\`. If it has no rows, make no device-level trend claims |
| Browser & Device | \`browsers\`: \`month_lcp_ms\`, \`month_inp_ms\` and \`month_cls\` are each month's p75s; \`lcp_ms\`, \`inp_ms\` and \`cls\` the latest month's |

Format numbers as \`references/slides.md\` says (\`1.55s\`, \`180ms\`, CLS to 3 decimals, thousands separators). A null means not measured; never treat it as zero. Months before the frontend has data have null or 0 sessions and visits throughout; skip them when judging trends. Ignore the \`*_h\` fields: they only size the charts.

` + s.slice(j);
  s = swap(s, "month tiles and browser panels already show", "monthly table and browser table already show");
  s = swap(s, "slide 3 (weekly sessions, month tiles)", "slide 3 (weekly sessions, monthly table)");
  s = swap(s, "slide 5 (top browser × device panels)", "slide 5 (top browser × device table)");
  s = swap(s, "## 7. Output format (the build enforces it)", "## 7. Output format");
  s = swap(s, "Write exactly these sections. `build-deck.mjs` exits with code 3 and lists\nevery rule a file breaks; fix those and rebuild.",
    "Write exactly these sections. Nothing checks them for you: go through every\nrule below before you build the deck.");
  s = swap(s, "- Don't write a `## Raw Data` section. The skill appends the printed tables\n  after your sections, and the build ignores them.\n", "");
  if (/SKILL_BASE_DIR|build-deck|\$WORK|print-tables|the build/.test(s)) throw new Error("findings-prompt.md: CLI wording left after the swaps; update trending-review/pack.mjs");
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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "trending-review-"));
  const r = spawnSync(process.execPath, [PACKER, "--src", writeSource(path.join(tmp, "skill")), "--out", a.out], { stdio: "inherit" });
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(r.status ?? 1);
}
