---
name: dt-dashboard-mockup
description: Use when someone wants to see what a Dynatrace dashboard would look like before building it: a mockup, wireframe, sketch or prototype of a dashboard. Covers which tiles, how they are laid out, which visualization each uses and what data each shows, with sample data and no DQL. Triggers include "mock up a dashboard", "what would a dashboard for X look like", "design a dashboard for", "dashboard wireframe" and "sketch a dashboard". Not for building or deploying a real dashboard with queries (use dt-app-dashboards).
---

# Dynatrace dashboard mockup

Turns a description of a dashboard into a **spec** (JSON), then a self-contained **HTML mockup**. The mockup looks like a Gen3 dashboard, dark by default: the dashboard toolbar (title, Share, add, segments, timeframe with step arrows, auto-refresh and refresh, full screen, settings), the filter and variable row, and tiles on the 24-column grid. Charts have Strato-style axes: gridlines both ways, 12-hour time ticks at round times, and pan arrows. It uses real visualization types and sample data, and has no queries. A "Mockup notes" table under the dashboard lists each tile's data and notes.

All styling comes from `assets/strato.css`: the real Strato design tokens (`@dynatrace/strato-design-tokens` 1.8.1, matched against a live Gen3 dashboard) for both themes, trimmed to what the renderer uses. They cover surfaces, text, borders, the categorical, sequential and threshold chart palettes, radii and typography. To refresh the tokens, regenerate that file from the package's `styles/variables.css` and `styles/variables-dark.css`. Keep the token names, and keep dark on `:root` and light on `html[data-theme="light"]`: the renderer refers to them as `var(--dt-…)`.

## Workflow

1. **Understand the ask.** You need four things: the **audience**, the **questions** the dashboard answers, the **data domain** (RUM/frontends, services, Kubernetes, hosts, logs, business events, costs…), and the **scope** (which apps, services or clusters). If the request covers them, state your assumptions in one line and go on. If the purpose or the domain is missing, ask one round of at most 3 questions.
2. **Design the dashboard** using the rules below and what a real Gen3 dashboard allows, learnt from 593 live dashboards. Don't mock up anything these references rule out:
   - `references/visualizations.md`: every valid visualization, its options and the matching spec fields. Read it every time.
   - `references/tile-types.md`: data, markdown, code, SLO and image tiles, the fields on every tile, colour and limits.
   - `references/dashboard-structure.md`: grid, settings, variables, collapsible rows, base queries, annotations, and what a dashboard can't do.
 Write the spec to `./<slug>.mockup.json` in the user's working directory.
3. **Render:** `node <skill-dir>/scripts/render-mockup.mjs <slug>.mockup.json`. This writes `<slug>.html` next to the spec. If it prints `Fix these:`, fix every listed problem in one edit and render again.
4. **Open it** (`open <slug>.html` on macOS, `start` on Windows). Reply in a few lines: the file path, the sections, and the assumptions you made.
5. **Iterate.** For requests like "make errors bigger" or "swap the pie for a bar", edit the JSON and render again. Never hand-edit the HTML.
6. **Next step, only if asked:** to build the real dashboard, use the `dt-app-dashboards` skill. Each tile's `x/y/w/h` maps 1:1 to `layouts`, `viz` maps to `visualization`, and `data` is the brief for writing each DQL query.

## Design rules

- **Story top to bottom:** headline KPIs, then trends, then breakdowns, then detail tables. Use a `markdown` tile (`w:24, h:1`, `## Heading`) to head each section.
- **Sizes:** KPI 4–6 wide × 3 high (4 or more high adds a sparkline). Trend charts 12–16 wide × 6–8 high. Breakdowns 8–12 wide × 6–8 high. Tables 12–24 wide × 7 or more high. Rows should add up to 24.
- **8–15 data tiles.** More than that means two dashboards. Say so.
- **Pick the viz by the job it does:**

| Job | viz |
|---|---|
| One headline number | `singleValue`; `gauge` / `meterBar` against a target or capacity |
| Change over time | `lineChart`; `areaChart` for volume; `barChart` for stacked counts per bucket; `bandChart` for a range or baseline |
| Compare categories | `categoricalBarChart` (sorted, 10 bars at most) |
| Part of a whole, 2–5 parts | `donutChart` / `pieChart` |
| Distribution | `histogram` |
| Many entities' health | `honeycomb` |
| Two dimensions (hour × day, service × region) | `heatmap` |
| Correlation | `scatterplot` |
| Lists to act on | `table` (`recordView` / `raw` render the same here) |
| Share of a total across many parts | `treemap` |
| Geography | `choropleth`, `dotMap`, `bubbleMap`, `connectionMap` (drawn as a placeholder) |
| Davis forecast / anomaly result | `davis` (placeholder) |

- **Sample data must be plausible** for the domain, units included: LCP around 1.5–4 s, error rates around 0.1–5%, real-looking page, service and error names. Use the user's names (apps, services, pages) when they give them.
- **`data` says what the tile shows and where it comes from**, in one line, e.g. `p75 LCP by page.name, user.events page summaries`. It is the handoff to whoever writes the query.
- **`notes`** hold thresholds, drill-downs and caveats. Leave them out when there are none.
- **Colour:** series take Strato categorical colour 07 first (the teal Dashboards draws a single series in), then 01–06 and 08 (colour 02 is near-white in dark mode and near-black in light mode, as in Dynatrace). Use at most 8 series or slices and fold the rest into "Other". Status colours (ok/warn/crit, from the Strato threshold tokens) come only from `thresholds` or `status`, never from a series.

## Spec format

```jsonc
{
  "title": "Checkout health",                     // required
  "description": "Who it's for and what it answers",
  "timeframe": "Last 24 hours",                   // drives the time-axis labels (m / h / d / w)
  "theme": "dark",                                // default; "light" also works. The settings (gear) button toggles
  "variables": [{ "name": "Frontend", "value": "astroshop-web" }],  // an array value is a multi-select
  "tiles": [ /* in reading order */ ]
}
```

Every tile has `viz`, `w` (1–24) and `h` (rows of 40 px; data tiles need 2 or more). `x`/`y` are optional: tiles without them flow into the first free slot in reading order. Give both or neither. Data tiles also need `title` and `data`, and can take `notes`, `description` (shown behind an info icon), `timeframe` (a per-tile override such as "Last 7 days", shown in the tile header) and `unit` (`ms` shows as seconds once it reaches 1000; `%`; anything else is appended).

| viz | Fields |
|---|---|
| `markdown` | `text` (`#`/`##`/`###`, `- ` bullets, `**bold**`, `` `code` ``) |
| `lineChart` `areaChart` `barChart` `bandChart` | `series: [{ name, base, noise?=0.1, trend?=0, spike?: { at: 0–1, x: multiplier }, values?: [...], band?: 0.25, geometry?: "bar" }]`, `legend?: "bottom"\|"right"\|"hidden"`, `curve?: "smooth"`, `thresholds?: [low, high]` (dashed lines), `yLabel?`. A series is generated around `base` unless `values` are given. Use `trend: 0.2` for +20% over the window, and a `spike` to show an incident |
| `categoricalBarChart` | `bars: [[label, value], ...]`, sorted; `layout?: "vertical"` for columns |
| `pieChart` `donutChart` | `slices: [[label, value], ...]`, `center?` (donut centre text), `valueType?: "absolute"` (legend shows values, not %), `legend?: "hidden"` |
| `treemap` | `items: [[label, value], ...]` |
| `singleValue` | `value` (number or string), `delta?` ("+6%", "-340 ms"), `good?: "up"\|"down"` (which way is better, default up), `thresholds?: [low, high]`, `colorTarget?: "background"` (fills the whole tile with the status colour, which is common in Dashboards), `status?`, `caption?`, `sparkline?: false` |
| `meterBar` `gauge` | `value`, `max?=100`, `thresholds?: [low, high]`, `good?`, `caption?` |
| `table` `recordView` `raw` | `columns: [...]`, `rows: [[...], ...]`. A cell of exactly `ok` / `warn` / `crit` renders as a status chip |
| `histogram` | `buckets: [[label, count], ...]` |
| `honeycomb` | `cells: [{ label, status }]`, or `count` + `warn?` + `crit?` + `cellLabel?`; `shape?: "square"`, `labels?: true` (shown when they fit) |
| `heatmap` | `rows: [labels]`, `cols`: labels or a count (a count gives time buckets), `values?: [[...]]` |
| `scatterplot` | `points?: [[x, y]]` or `count?=80`, `xLabel?` |
| maps, `davis` | only `data` |

Thresholds are always ascending `[low, high]`. Higher values are worse unless `good: "up"`: then values at or below `low` are critical and values at or below `high` are a warning.

A complete example covering every viz is in `assets/example.mockup.json`. Read it before your first spec.

## Check the renderer

`node <skill-dir>/scripts/test-render-mockup.mjs` prints `ok`.
