#!/usr/bin/env node
// What Claude reads before (and while) writing suggestions: folders whose children vary, busiest views,
// merge candidates, built-in recommendations, all after the suggestions written so far. And the per-suggestion check.
//   node digest-views.mjs --data <dtctl views output> [--claude <suggestions.json>] [--top 40]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { readRecords } from "./build-html.mjs";

const { values } = parseArgs({ options: { data: { type: "string" }, claude: { type: "string" }, top: { type: "string" } } });
if (!values.data) {
  console.error("usage: node digest-views.mjs --data <dtctl views output> [--claude <suggestions.json>] [--top 40]");
  process.exit(1);
}
const { digest, checkSuggestions } = await import(path.join(path.dirname(fileURLToPath(import.meta.url)), "../viewer/dist/lib.mjs"));
const records = readRecords(fs.readFileSync(values.data, "utf8"));
const claude = values.claude && fs.existsSync(values.claude) ? JSON.parse(fs.readFileSync(values.claude, "utf8")) : [];
console.log(digest(records, claude, Number(values.top ?? 40)));
if (claude.length) console.log(["", "SUGGESTIONS:", ...checkSuggestions(records, claude)].join("\n"));
