# Dashboard structure

What a Gen3 dashboard document holds above tile level. Source: live dashboards on three tenants (Dec 2026; the counts behind `assets/options.json`), plus the Dynatrace docs.

## Document
- Required: `version` (21), `variables`, `tiles`, `layouts`. Ids in `tiles` and `layouts` must match.
- Optional: `settings`, `annotations`, `rows`, `baseQueries`.
- Fails validation: the dashboard won't load (from 1.344). An invalid `querySettings` or `davis` block is stripped from its tile (from 1.350).

## Grid
- 24 columns. `gridColumnsCount: 48` exists but is rare.
- Layout entries are `{x, y, w, h}`. A tile past the right edge wraps.
- No documented maximum. The largest live dashboard: 183 tiles, 24 variables, 5 rows.

## Settings
- `defaultTimeframe {enabled, value: {from, to}}`, e.g. `now()-2h` or `-30d@d` to `@d`.
- `refreshRate`: auto-refresh in ms (0 = off).
- `defaultSegments`: a filter on every tile (the cube button).
- `allowEmptyTiles`: tile ids that may render with no data.

## Toolbar (fixed)
Title, Share, add, segments, timeframe with ‹ ›, auto-refresh and refresh, full screen, settings. Variables sit in one row below it.

## Variables
| type | Use |
|---|---|
| `query` | DQL returning exactly one field. The most common type |
| `text` | Free input, such as a threshold |
| `csv` | A fixed list, `"a,b,c"` |
| `code` | JavaScript helper, usually `visible: false` |

- Fields: `key`, `type`, `visible`, `editable`, `multiple`, `defaultValue`, `version: 2`.
- The "all" default is a wildcard id ending in `*`.
- In DQL: `$key`. For multi-select, `in(field, array($key))`. Modifiers: `:noquote`, `:backtick`, `:triplequote`.
- Variables are dashboard-wide only. Values over 30 KB don't fit in the URL.

## Rows (collapsible groups)
```json
{"id": "…", "title": "Performance", "description": "…", "color": "#E6E6FA",
 "defaultState": "collapsed", "layouts": {"10": {"x": 0, "y": 0, "w": 24, "h": 4}}}
```
- Tiles in a row are placed in the row's own `layouts`, with `y` counted from the top of the row, not in the top-level `layouts`.
- Each row draws as a pale coloured header bar. Every live row starts collapsed.
- Collapsed rows don't run their queries. Use them for detail sections.

## Base queries
- `baseQueries: [{key, name, query}]` holds DQL defined once.
- A tile sets `baseQueryKey`, and its own `query` continues the pipeline. Variables work inside.

## Annotations (event markers on time charts)
```json
{"key": "…", "name": "Deployments", "type": "query", "input": "fetch events | …",
 "dataMapping": {"name": {"field": "…"}, "start": {"field": "timestamp"}},
 "displaySettings": {"referenceIds": ["38"], "color": "#eca440", "pinned": false}}
```
They draw on line, area and bar charts. `referenceIds` are the tile ids to mark.

## Can't do
- Click a tile to filter others. Variables are the only cross-tile filter.
- Free-form interaction beyond tooltips, zoom/pan, links (`customLinkSettings`) and intents.
- Custom chart types. Only the visualizations in `visualizations.md` exist.
