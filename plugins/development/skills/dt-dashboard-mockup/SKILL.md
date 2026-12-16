---
name: dt-dashboard-mockup
description: Use when someone wants to see what a Dynatrace frontend dashboard (RUM web or mobile, synthetic monitoring, digital experience, Core Web Vitals) would look like before building it: a mockup, wireframe, sketch or prototype of a dashboard. Covers which tiles, how they are laid out, which visualization each uses and what data each shows, with sample data. Triggers include "mock up a dashboard", "what would a dashboard for X look like", "design a dashboard for", "dashboard wireframe" and "sketch a dashboard". Not for building a real dashboard on live data (use dt-app-dashboards).
---

# Dynatrace dashboard mockup

The spec **is a real Gen3 dashboard document**: `content.tiles`, `layouts`, `variables`, `settings`, with every tile using a real `visualization` and real `visualizationSettings`. The one addition is a `mock` block on each data tile. It holds sample result records in place of the query, plus `data`, a brief for the real query. One render gives you two files:

- `<slug>.html`: the mockup, drawn from those settings and records in the Gen3 look (dark by default; the toolbar, variable row and 24-column grid; Strato tokens from `assets/strato.css`).
- `<slug>.dashboard.json`: the same dashboard ready for `dtctl apply`. Each `mock` becomes a `data record(...)` query that returns the sample records, so Dynatrace draws what the mockup shows. Replacing each query with the real DQL described in its comment turns it into the production dashboard.

**No invented options.** Every settings path, enum value and tile field is checked against `assets/options.json`, the options set on 822 live dashboards across three tenants. A path or value that no live dashboard uses fails the render. So does a field reference (such as `recordField`, `hiddenColumns` or `dataMappings.value`) that names a field missing from the records, and so does a record shape the visualization can't draw.

## Workflow

1. **Understand the ask:** the audience, the questions the dashboard answers, the scope (which frontends, pages, apps or monitors) and the data: RUM web, mobile, synthetics, or a mix. Backend tiles (services behind a page, for example) are fine as support, but the dashboard is about the frontend. If the request covers them, state your assumptions in one line and go on. If the purpose or the domain is missing, ask one round of at most 3 questions.
2. **Design it.** Read `references/visualizations.md` and `references/frontend-data.md` every time; the second holds the real field names for `mock.data`. For variables, per-tile timeframes and what a dashboard can't do, see `references/dashboard-structure.md` and `references/tile-types.md`. Before your first spec, read `assets/example.mockup.json`, which uses every mockable visualization. To check an option, run `node <skill-dir>/scripts/list-options.mjs <viz> [path-prefix]` and use only what it lists. Its list includes leftovers that live tiles carry from other visualizations (such as `chartSettings.*` on a honeycomb); `visualizations.md` says which options the mockup draws. Write the spec to `./<slug>.mockup.json`.
3. **Render:** `node <skill-dir>/scripts/render-mockup.mjs <slug>.mockup.json`. If it prints `Fix these:`, fix every listed problem in one edit and render again.
4. **Prove the export:** `node <skill-dir>/scripts/verify-export.mjs <slug>.dashboard.json`. This runs every tile query on the current dtctl context, read-only. If dtctl isn't set up, say the export is unverified.
5. **Open it** (`open <slug>.html` on macOS, `start` on Windows). Reply in a few lines: both file paths, the sections, your assumptions, and the verify result.
6. **Iterate** by editing the spec and rendering again. Never hand-edit the HTML or the export.
7. **Only if asked**, put it in Dynatrace: `dtctl apply -f <slug>.dashboard.json` creates the dashboard with the sample data. Confirm the tenant first. To build it on real data, use `dt-app-dashboards` and write the DQL each tile's `mock.data` describes; the field names in `mock.records` are the output contract.

## Design rules

- **Story top to bottom:** headline KPIs, then trends, then breakdowns, then detail tables. Head each section with a markdown tile (`w: 24, h: 1`, `## Heading`).
- **Sizes:** KPI 4–6 × 3–4 (a sparkline needs 4). Trends 12–24 × 6–8. Breakdowns 8–12 × 6–8. Tables 12–24 × 7 or more. Rows add up to 24, and tiles never overlap.
- **8–15 data tiles.** More than that means two dashboards. Say so.
- **Pick the viz by the job it does:** one number → `singleValue`, or `gauge`/`meterBar` against a target. Change over time → `lineChart`, `areaChart` for volume, `barChart` for stacked counts. Compare categories → `categoricalBarChart` (sorted, 10 bars at most). Part of a whole with 2–5 parts → `donutChart`/`pieChart`. Distribution → `histogram`. Many entities' health → `honeycomb`. Two dimensions → `heatmap`. Correlation → `scatterplot`. Lists to act on → `table`.
- **Frontend first:** headline numbers are things like p75 LCP/INP/CLS against the Core Web Vitals thresholds, sessions, bounce rate, error rate, conversion, synthetic availability and crash-free rate. Breakdowns go by page, browser, device, country or monitor location.
- **Records are the real result shape:** the fields and types the real query would return (`summarize … by:{…}` gives one record per group; `timeseries`/`makeTimeseries` gives `interval` plus arrays). Use plausible values with real-looking names (LCP 1.5–4 s, error rates 0.1–5%), and the user's own app, service and page names when given.
- **Units** come only from `unitsOverrides`. Good/warning/critical colours come from `thresholds` or colour rules; a palette (`colorPalette`) shades by magnitude. The example shows all three.
- **`mock.data`** says what the real query returns and from where, in one line. **`mock.notes`** holds thresholds, drill-downs and caveats.

## Spec format

```jsonc
{
  "name": "Checkout health",                        // the dashboard's title
  "mockup": { "description": "Who it's for", "theme": "dark" },   // mockup only; "light" works too
  "content": {
    "version": 21,
    "settings": { "defaultTimeframe": { "enabled": true, "value": { "from": "now()-24h", "to": "now()" } } },
    "variables": [{ "key": "Frontend", "type": "csv", "input": "a,b", "multiple": false, "defaultValue": "a", "visible": true, "editable": true, "version": 2 }],
    "tiles": {
      "0": { "type": "markdown", "content": "## Right now" },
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

- Self-check: `node scripts/test-render-mockup.mjs` prints `ok`.
- Refresh the allowlist: export the dashboards of one or more tenants (ids from `dtctl get dashboards --limit 0 -o json`, then `dtctl get dashboard <id> -o json > <dir>/<id>.json`). Then run `node scripts/harvest-options.mjs <dir>... > assets/options.json`.
- Refresh the tokens: `node scripts/build-strato-css.mjs <node_modules>/@dynatrace/strato-design-tokens`.
