# Visualizations

The only valid `visualization` values, by how common they are on live dashboards. **Mockup** gives the spec fields that model each one. Live JSON nests settings as `visualizationSettings.chartSettings.*`, `.singleValue.*`, `.table.*`; copy that shape from an export.

| viz | Use | Options that change the look | Mockup |
|---|---|---|---|
| `singleValue` | very common | `colorThresholdTarget`: `background` fills the whole tile (about 40% of single values) or `value` colours the number. `trend` (absolute or relative), sparkline, `labelMode`, `prefixIcon`. One record; a trend or sparkline needs a time series | `colorTarget`, `delta`, `sparkline`, `caption`, `thresholds` |
| `lineChart` | very common | `legend` hidden, right or bottom. `curve` linear or smooth. `pointsDisplay`, `gapPolicy`. A series can be a bar (`geometry`). y label, min/max; a right axis exists, so avoid it. `thresholdRules` draw lines or ranges | `legend`, `curve`, `series[].geometry`, `thresholds`, `yLabel` |
| `table` | very common | `rowDensity`, sparklines, background colouring, markdown or log-content columns, column order, width, pinning, sort | `columns`, `rows`; cells `ok`, `warn`, `crit` |
| `categoricalBarChart` | common | `layout` horizontal or vertical, `groupMode` stacked or grouped, axis labels, value labels. Legend usually hidden | `bars`, `layout` |
| `barChart` | common | Time buckets stacked by series; legend; series overrides | as lineChart |
| `areaChart` | common | As lineChart. Areas are not stacked | as lineChart |
| `donutChart` / `pieChart` | common | `valueType`, grouping into "Other", `showTotalValue` (donut), labels | `slices`, `valueType`, `center`, `legend` |
| `honeycomb` | moderate | `shape` hexagon or square, `labels.showLabels`, legend, palette or colour rules, min/max | `cells` or `count`/`warn`/`crit`, `shape`, `labels` |
| `davis` | moderate | A Davis forecast or anomaly result | placeholder |
| `gauge` / `meterBar` | uncommon | Bounds (a custom value or `maxDataField`), label, icon, colour per range | `value`, `max`, `thresholds` |
| `choropleth` | uncommon | `countryCode` or a region dimension, palette, map view | placeholder |
| `histogram` | uncommon | Bins from DQL `range(field, 1s)`; y label, palette | `buckets` |
| `heatmap` | uncommon | `xAxis`, `yAxis`, `bucketValue`, `numericColorPalette` | `rows`, `cols` |
| `recordView` / `raw` | rare | A single record, or raw JSON | as table |
| `bubbleMap` / `dotMap` / `connectionMap` | rare | lat/long, radius range, pin, shape or emoji, line style | placeholder |
| `scatterplot` | rare | x/y labels and min/max | `points`, `xLabel` |
| `treemap` | rare | `nodes`, legend | `items` |
| `bandChart` | unused | In the docs only | `series[].band` |

**Names:** `choropleth`, not `choroplethMap`. Use `recordView`, the live name (the docs call it `recordList`). `topList` is legacy, so don't use it.

