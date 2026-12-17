---
name: dt-dashboard-mockup
description: Use when someone wants to see what a Dynatrace frontend dashboard (RUM web or mobile, synthetic monitoring, digital experience, Core Web Vitals) would look like before building it: a mockup, wireframe, sketch or prototype of a dashboard. Covers which tiles, how they are laid out, which visualization each uses and what data each shows, with sample data. Triggers include "mock up a dashboard", "what would a dashboard for X look like", "design a dashboard for", "dashboard wireframe" and "sketch a dashboard". Not for building a real dashboard on live data (use dt-app-dashboards).
---

# Dynatrace dashboard mockup

The spec **is a real Gen3 dashboard document**: `content.tiles`, `layouts`, `variables`, `settings`, with every tile using a real `visualization` and real `visualizationSettings`. The one addition is a `mock` block on each data tile. It holds sample result records in place of the query, plus `data`, a brief for the real query. Rendering it gives `<slug>.html`: the dashboard alone, nothing a real dashboard couldn't show, drawn from those settings and records in the Gen3 look (dark by default; the toolbar, variable row and 24-column grid). Colours, surfaces and type come from the Strato tokens in `assets/strato.css`, and the DT Flow font from `assets/fonts/` is embedded under the family name those tokens use (`DynatraceFlow`).

**No invented options.** Every settings path, enum value and tile field is checked against `assets/options.json`, the options set on 822 live dashboards across three tenants. A path or value that no live dashboard uses fails the render. So does a field reference (such as `recordField`, `hiddenColumns` or `dataMappings.value`) that names a field missing from the records, and so does a record shape the visualization can't draw.

## Workflow

1. **Classify the ask** into one dashboard type and set `mockup.type`: `executive` (leaders: is digital experience healthy, is it trending the right way), `devops` (on-call/SRE: is it broken right now, where), `errors` (what is failing, for how many users, since when), `frontend-performance` (how fast is the frontend, where is it slow) or `page-level` (one page or journey in depth). If the ask fits none clearly, ask which one, with the audience and the questions it must answer, in one round of at most 3 questions. Note the scope (frontends, pages, apps, monitors) and data (RUM web, mobile, synthetics). Backend tiles are fine as support; the dashboard is about the frontend.
2. **Design it.** Read `references/dashboard-types.md` and follow your type's section: tile budget, sections in order, allowed and banned visualizations, timeframe, variables and the layout skeleton. Read `assets/examples/<type>.mockup.json` for the pattern: settings shapes, sizes and how records look. It is not a template. Design every tile for this ask's questions and scope, and write your own titles, names, records and briefs; use the user's app, page and monitor names, or plain ones (`web-app`, `/checkout`) when none are given. Read `references/visualizations.md` and `references/frontend-data.md` every time; the second holds the real field names for `mock.data`. For variables, per-tile timeframes and what a dashboard can't do, see `references/dashboard-structure.md` and `references/tile-types.md`. To check an option, run `node <skill-dir>/scripts/list-options.mjs <viz> [path-prefix]` and use only what it lists. Its list includes leftovers that live tiles carry from other visualizations (such as `chartSettings.*` on a honeycomb); `visualizations.md` says which options the mockup draws. Write the spec to `./<slug>.mockup.json`.
3. **Render:** `node <skill-dir>/scripts/render-mockup.mjs <slug>.mockup.json` (`<skill-dir>` is the folder holding this file). It writes `<slug>.html` beside the spec, prints `Checked: <type>, N data tiles, N warnings`, then its path. If it prints `Fix these:`, fix every listed problem in one edit and render again. `Warning:` lines mean the HTML was written but the dashboard breaks its type's rules; fix them too unless the user asked for the exception, and say so.
4. **Open it** (`open <slug>.html` on macOS, `start` on Windows), unless you were told not to or have no display. Reply in a few lines: the file path, the sections and your assumptions.
5. **Iterate** by editing the spec and rendering again. Never hand-edit the HTML.
6. **Only if asked** for the dashboard itself, render with `--export`. That also writes `<slug>.dashboard.json`, where each `mock` becomes a `data record(...)` query returning the sample records. `node <skill-dir>/scripts/verify-export.mjs <slug>.dashboard.json` runs those queries on the current dtctl context, read-only. `dtctl apply -f <slug>.dashboard.json` creates the dashboard; confirm the tenant first. To build it on real data, use `dt-app-dashboards` and write the DQL each tile's `mock.data` describes; the field names in `mock.records` are the output contract.

## Design rules

`references/dashboard-types.md` decides the structure: tile budget, section order, visualizations and layout per type. Beyond it:

- **Headings:** `### Heading` markdown tiles, `w: 24, h: 1`. Markdown tiles never scroll: the render fails if the content won't fit, and says what `h` it needs.
- **Sizes:** KPI 4–6 × 3–4 (a sparkline needs 4). Trends 12–24 × 6–8. Breakdowns 8–12 × 6–8. Tables 12–24 × 7 or more. Rows add up to 24, and tiles never overlap.
- **Records are the real result shape:** the fields and types the real query would return (`summarize … by:{…}` gives one record per group; `timeseries`/`makeTimeseries` gives `interval` plus arrays). Use plausible values with real-looking names (LCP 1.5–4 s, error rates 0.1–5%), and the user's own app, service and page names when given.
- **Units** come only from `unitsOverrides`. Good/warning/critical colours come from `thresholds` or colour rules; a palette (`colorPalette`) shades by magnitude.
- **`mock.data`** says what the real query returns and from where, in one line. **`mock.notes`** holds thresholds and caveats for you and the export; they are never drawn. Tell the user what matters in your reply, not in a tile.

## Spec format

```jsonc
{
  "name": "Checkout health",                        // the dashboard's title
  "mockup": { "type": "devops", "description": "Who it's for", "theme": "dark" },   // mockup only; type is required, "light" theme works too
  "content": {
    "version": 21,
    "settings": { "defaultTimeframe": { "enabled": true, "value": { "from": "now()-24h", "to": "now()" } } },
    "variables": [{ "key": "Frontend", "type": "csv", "input": "a,b", "multiple": false, "defaultValue": "a", "visible": true, "editable": true, "version": 2 }],
    "tiles": {
      "0": { "type": "markdown", "content": "### Right now" },
      "1": { "type": "data", "title": "p75 LCP", "visualization": "singleValue",
             "visualizationSettings": { "singleValue": { "recordField": "lcp" } },
             "timeframe": { "tileTimeframe": { "from": "now()-7d", "to": "now()" }, "tileTimeframeEnabled": true },  // optional override
             "mock": { "data": "p75 LCP of page summaries", "notes": "Good < 2.5 s", "records": [{ "lcp": 2860 }] } }
    },
    "layouts": { "0": { "x": 0, "y": 0, "w": 24, "h": 1 }, "1": { "x": 0, "y": 1, "w": 6, "h": 4 } }
  }
}
```

Only `data` and `markdown` tiles are mocked. Collapsible `rows`, `baseQueries` and `annotations` aren't.

## Maintenance

- Self-check: `node <skill-dir>/scripts/test-render-mockup.mjs` prints `ok`. It renders `scripts/fixtures/catalogue.mockup.json`, which uses every mockable visualization (and so breaks type rules on purpose).
- Refresh the allowlist: export the dashboards of one or more tenants (ids from `dtctl get dashboards --limit 0 -o json`, then `dtctl get dashboard <id> -o json > <dir>/<id>.json`). Then run `node scripts/harvest-options.mjs <dir>... > assets/options.json`.
- Refresh the tokens: `node scripts/build-strato-css.mjs <node_modules>/@dynatrace/strato-design-tokens`.
