#!/usr/bin/env node
// Look up real options in assets/options.json: how many live tiles set each path, and its values when it's an enum.
// Usage: node list-options.mjs <visualization|tile|document> [path-prefix]
//   node list-options.mjs lineChart chartSettings.legend
//   node list-options.mjs tile timeframe
import { readFileSync } from "node:fs";

const o = JSON.parse(readFileSync(new URL("../assets/options.json", import.meta.url), "utf8"));
const [what, prefix = ""] = process.argv.slice(2);
const bag = what === "document" ? o.document : what === "tile" ? o.tile.data : o.viz[what]?.paths;
if (!bag) { console.error(`Usage: node list-options.mjs <${Object.keys(o.viz).join("|")}|tile|document> [path-prefix]`); process.exit(2); }
console.log(`${o.source}${o.viz[what] ? `; ${o.viz[what].tiles} ${what} tiles` : ""}`);
for (const [p, e] of Object.entries(bag)) if (p.startsWith(prefix))
  console.log(`${String(e.n).padStart(5)}  ${p}${e.values ? `  = ${e.values.map((v) => JSON.stringify(v)).join(" | ")}` : e.field ? "  (a field of the records)" : ""}`);
