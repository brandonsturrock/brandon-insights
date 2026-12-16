# Visualizations

What each mockable visualization needs in `mock.records` (the shape its real query returns) and which `visualizationSettings` the mockup draws. Any other option in `assets/options.json` passes validation but isn't drawn. Look one up with `node scripts/list-options.mjs <viz> [prefix]`.

`{"gen": {base, noise?, trend?, spike?: {at, x}, decimals?}}` in a record makes a numeric array with one value per `interval` of the timeframe: `trend: 0.2` is +20% across it, and a spike marks an incident.

| viz | Records | Settings the mockup draws |
|---|---|---|
| `lineChart` `areaChart` `barChart` | One per series: `interval` ("30m"), a `gen` array per metric, string dimensions name the series | `chartSettings`: `legend.hidden`, `legend.position`, `curve`, `pointsDisplay`, `colorPalette`, `seriesOverrides[{seriesId: [name], override: {geometry, color}}]`, `leftYAxisSettings` (`label`, `isLabelVisible`, `min`/`max` `{mode, value}`), `thresholdRules[{mode: "range", min, max, color}]`. barChart stacks; barChart `valueRepresentation: "relative"` draws 100% stacked bars |
| `singleValue` | One record: a scalar value field; an optional `gen` array (with `interval`) for the sparkline and trend | `singleValue`: `recordField`, `label`, `labelMode`, `showLabel`, `prefixIcon`, `alignment`, `colorThresholdTarget`, `trend.isVisible`/`isInverseTrend`/`isRelative`, `sparklineSettings.isVisible`/`record`/`variant`/`lineType`/`color`; `thresholds` |
| `gauge` `meterBar` | One record, numeric value. The type rules ban gauge; use meterBar | `dataMapping.value`, `dataMapping.maxDataField`, `valueBoundaries.min`/`.max` `{mode: "custom", value}` (meterBar: max only), `label.label`/`showLabel`, `thresholds` |
| `categoricalBarChart` | One per category: string category, numeric value(s) | `chartSettings.categoricalBarChartSettings`: `layout`, `groupMode`, `isCategoryLabelVisible`, `isValueLabelVisible`, `categoryAxis[]`, `valueAxis[]`; `chartSettings.colorPalette`, `categoryOverrides` |
| `pieChart` `donutChart` | One per slice: string label, numeric value | `chartSettings.circleChartSettings`: `valueType`, `showTotalValue`, `totalValueLabel`, `hideLabels`, `groupingThresholdType`/`Value`/`groupingName` (folds slices into "Other"); `chartSettings.legend` |
| `table` | Any. Every field is a column. A record with `interval` also gets `timeframe` (as DQL timeseries return it); hide both with `hiddenColumns` unless they help. Tables don't scroll in the mockup: rows past the tile height are cut, so size the tile to the rows | `table`: `rowDensity`, `hiddenColumns` (`[["field"]]`), `columnOrder`, `sortBy[{columnId: "[\"field\"]", direction}]`, `enableSparklines`, `columnTypeOverrides[{fields, value: "sparkline"\|"meterbar"\|"markdown"…}]`, `linewrapEnabled`, `colorThresholdTarget`; `thresholds`; `coloring.colorRules` with `metadata.applyTo` |
| `recordView` `raw` | Any | none |
| `honeycomb` | One per cell: name fields plus a numeric (or string status) value | `honeycomb`: `shape` (hexagon, square, circle), `labels.showLabels`, `dataMappings.value`, `displayedFields`, `colorMode`, `colorPalette`, `customColors`, `min`/`max`; `thresholds` |
| `histogram` | One per bin: `{"start", "end"}` range field plus a count (`summarize count(), by:{range(x, w)}`) | none |
| `heatmap` | One per cell: two string axis fields (never timestamps) plus a numeric value | `dataMapping.xAxis`, `yAxis`, `bucketValue` |
| `scatterplot` | One per point: two numerics | `dataMapping.xAxis`, `yAxis` |
| `treemap` | One per node: string plus numeric | `dataMapping.nodes` |

**Not mockable:** `davis`, the maps (`choropleth`, `bubbleMap`, `dotMap`, `connectionMap`), `bandChart` (no live use) and `topList` (legacy).

## Shared settings
- **`unitsOverrides`** `[{identifier: field, unitCategory, baseUnit, displayUnit: null, decimals, suffix: "", delimiter: false}]` formats a field. Common pairs: `time`/`millisecond` (or `nanosecond`, `second`), `percentage`/`percent`, `data`/`byte`, `currency`/`usd`, `unspecified`/`count`. Without one a number shows compact (48.2k). `decimals` applies after scaling to the display unit: 3870 ms with `decimals: 0` shows "4 s", so leave `decimals: null` on durations.
- **`thresholds`** `[{id, field, title: "", isEnabled: true, rules: [{id, comparator: "≥", value, label: "", color: {"Default": "var(--dt-colors-charts-status-ideal-default, #2f6863)"}}]}]`. The last matching rule wins, so list rules in ascending order. Status tokens: `status-ideal`, `status-warning`, `status-critical`.
- **Colours** are Strato tokens written `var(--dt-colors-charts-…-default, #fallback)`. Palettes: `categorical` and the themed `blue-steel`, `purple-rain`, `swamps`, `fireplace`, `aurora`, `neon`, `overdrive`, `tide`.
