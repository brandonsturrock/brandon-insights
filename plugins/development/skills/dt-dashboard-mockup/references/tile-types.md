# Tile types and tile fields

## Types
| type | What it is | Key fields |
|---|---|---|
| `data` | DQL query plus a visualization. Most tiles | `query`, `visualization`, `visualizationSettings`, `querySettings` |
| `markdown` | Text. `###` is the usual section label; links, bullets, bold, `---`, tables and images work; no HTML | `content` |
| `code` | JavaScript (SDK calls) returning data for any visualization. For logic DQL can't do: joining APIs, rate cards | `input`, `visualization` |
| `slo` | An SLO by id: status, error budget, target, period | `input`; `options.colorizeBackground`, `showLabels` |
| `annotation` | A sticky note with markdown (getting-started text). Not a chart annotation | `content` |
| `image` | A static image | `imageSettings` (source, sizing, alignment) |

## Variants of a `data` tile
- **Explore:** has `queryConfig`, built with the no-code metric builder. Capped at 4,000 data points per query.
- **Prompt:** `subType: "davis-copilot"` plus `davisCopilot.prompt`. Its DQL came from natural language.
- **Base query:** `baseQueryKey` extends a shared query (see `dashboard-structure.md`).

## Fields on every data tile
| Field | Effect |
|---|---|
| `title` | One line, truncated when long |
| `description` | Shown behind an info icon. Common |
| `timeframe` | `{tileTimeframe: {from, to}, tileTimeframeEnabled}`, a per-tile override shown in the header |
| `segments` | A per-tile segment filter |
| `davis` | Anomaly-detection overlay: `{enabled, davisVisualization}` |
| `querySettings` | `maxResultRecords` (default 1,000), `maxResultMegaBytes`, `defaultScanLimitGbytes` (default 500; a partial result shows a warning), sampling |
| `unitsOverrides` | Unit category, base and display unit, decimals, suffix per field |
| `customLinkSettings` | Links out |

## Colour
- **`thresholds`:** `[{field, rules: [{comparator, value, color}]}]`. Colours are Strato status tokens (`status-ideal`, `-warning`, `-critical`).
- **`coloring.colorRules`:** per field, by comparator (`=`, `>`, `≥`, `≤`) and value. Modes: `color-palette`, `single-color`, `custom-color`.
- **Palettes:**
  - `categorical` by default.
  - Themes: `blue-steel`, `purple-rain`, `swamps`, `fireplace`, `aurora`, `neon`, `overdrive`, `tide`.
  - Single hues: `blue`, `magenta`…
  - `apdex` and `security-risk-level`.
- **Series override:** `seriesOverrides: [{seriesId, override: {color | geometry}}]`.

## Limits
- One query per tile. Two unrelated results need two tiles, or a code tile.
- Tables show up to 1,000 records by default and scroll sideways when wide.
- Long dashboards should put detail sections in collapsed rows.
