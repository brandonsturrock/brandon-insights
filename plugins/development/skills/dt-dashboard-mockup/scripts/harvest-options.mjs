#!/usr/bin/env node
// Build assets/options.json, the allowlist of real dashboard options, from exported Gen3 dashboards.
// Usage: node harvest-options.mjs <dir-of-dtctl-dashboard-json>... > ../assets/options.json
// Export a tenant: ids from `dtctl get dashboards --limit 0 -o json`, then `dtctl get dashboard <id> -o json` per id.
// Each path records how many tiles of that visualization set it, and for enum-like options the values seen.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const MIN = 3, ENUM_MAX = 16;
// options whose value names a result field: validated against the mock records, never enumerated
export const FIELD = /(^|\.)(recordField|recordLabel|record|trendField|field|fields\[\]+|dataMappings?\.\w+|displayedFields\[\]|leftAxisValues\[\]|leftAxisDimensions\[\]|timestamp|lower|upper|time|valueAxis\[\]|categoryAxis\[\]|hiddenColumns\[\]+|columnId|identifier|selectedColumnForRowThreshold|pinnedColumns\.\w+\[\]|lineWrapIds\[\]+|monospacedFontColumns\[\]+|columnOrder\[\]|referenceIds\[\])$/;
const ENUMISH = (v) => typeof v === "boolean" || (typeof v === "string" && (/^[a-z][a-zA-Z-]*$/.test(v) || /^(=|!=|<|>|≤|≥|= \*value\*|!= \*value\*)$/.test(v)));
// maps keyed by user data (series names, field names, tile ids, theme names): their keys collapse to "*"
const FREE_MAP = /^(seriesOverrides|categoryOverrides|customCategoryColors|seriesCustomColors|columnWidths|color|customColor|downward|upward|neutral|analyzerHints|inputData|layouts)$/;

// [path, leaf] for every leaf; array items share one "[]" segment; empty arrays and objects are leaves too
export function* leaves(o, path = "") {
  if (Array.isArray(o)) {
    if (!o.length) yield [`${path}[]`, undefined];
    for (const x of o) yield* leaves(x, `${path}[]`);
  } else if (o && typeof o === "object") {
    const keys = Object.keys(o), free = FREE_MAP.test(path.split(".").at(-1) ?? "");
    if (!keys.length) yield [path, undefined];
    for (const k of keys) yield* leaves(o[k], path ? `${path}.${free ? "*" : k}` : k);
  } else yield [path, o];
}

function harvest(dirs) {
  const viz = {}, doc = {}, tile = {};
  let dashboards = 0;
  const add = (bag, obj) => {
    for (const [path, v] of leaves(obj)) {
      const e = (bag[path] ??= { n: 0, values: new Map(), free: false });
      e.n++;
      if (v == null) continue;
      if (!ENUMISH(v)) e.free = true;
      else e.values.set(v, (e.values.get(v) ?? 0) + 1);
    }
  };
  for (const dir of dirs) for (const f of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    const content = JSON.parse(readFileSync(join(dir, f), "utf8")).result?.content;
    if (!content?.tiles) continue;
    dashboards++;
    const { tiles, layouts, ...rest } = content;
    add(doc, rest);
    for (const t of Object.values(tiles)) {
      const { visualizationSettings: vs, query, input, content: _c, ...fields } = t;
      add((tile[t.type] ??= {}), fields);
      if (t.type !== "data" && t.type !== "code") continue;
      const v = (viz[t.visualization] ??= { tiles: 0, paths: {} });
      v.tiles++;
      if (vs) add(v.paths, vs);
    }
  }
  // keep options set on at least MIN tiles; enum options list their values, most used first
  const tidy = (bag) => Object.fromEntries(Object.entries(bag).filter(([, e]) => e.n >= MIN).sort(([a], [b]) => a.localeCompare(b)).map(([k, e]) => {
    if (FIELD.test(k)) return [k, { n: e.n, field: true }];
    const enumerable = !e.free && e.values.size && e.values.size <= ENUM_MAX;
    return [k, enumerable ? { n: e.n, values: [...e.values].sort((a, b) => b[1] - a[1]).map(([x]) => x) } : { n: e.n }];
  }));
  const out = { source: `${dashboards} live Gen3 dashboards`, document: tidy(doc), tile: {}, viz: {} };
  for (const [k, b] of Object.entries(tile)) out.tile[k] = tidy(b);
  for (const [k, v] of Object.entries(viz).sort((a, b) => b[1].tiles - a[1].tiles)) out.viz[k] = { tiles: v.tiles, paths: tidy(v.paths) };
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length < 3) { console.error("Usage: node harvest-options.mjs <dir>... > ../assets/options.json"); process.exit(2); }
  process.stdout.write(JSON.stringify(harvest(process.argv.slice(2))) + "\n");
}
