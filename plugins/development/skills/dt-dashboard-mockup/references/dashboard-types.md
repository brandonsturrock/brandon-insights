# Dashboard types

Every mockup has one `mockup.type`. The type sets who the dashboard is for, how much it shows and how it is laid out. Density follows the audience: an executive dashboard is a short glance, and the technical types are denser.

Skeletons list rows top to bottom: `viz what [w×h]`, `×3` after the size means three of them side by side, and `|` separates tiles in one row. They are the minimum shape; add rows within the budget when the ask needs them.

**Everywhere:**
- The first row of data tiles is a band of `singleValue` headline numbers. Put the most important number top-left.
- Every tile is a data tile or organizational markdown: section headings, or link-only lines to other dashboards. Findings, advice and numbers in markdown go stale; the render warns about them.
- Head sections with `### Heading` markdown tiles (`h: 1`): `w: 24`, or two `w: 12` headings over a 12+12 pair.
- Headline `singleValue` tiles are 3 rows high without a sparkline and 4 with one (the sparkline needs the height).
- Pair charts 12+12 or 16+8. Put a number beside its trend.
- Show percentiles (p75, plus p90 for tails), never averages, for durations.
- Use status colours only from `thresholds`. Use `meterBar` where you would reach for a gauge.
- Use `pieChart`/`donutChart` only for 2–4 parts, one of them dominant.
- Separate RUM (field) tiles from synthetic (lab) tiles, and say which is which in titles.

The render prints `Warning:` lines when a spec breaks its type's rules (budget, banned visualization, missing headline row). Fix them unless the user asked for the exception.

## executive
- **For:** VPs, CIO/CTO, digital and business leaders. **Questions:** Are we on track against targets? Is the digital experience costing us revenue? Where should we invest?
- **Budget:** 4–14 data tiles (4–6 headline numbers, then charts and short tables). About two screens.
- **Sections:** 1. Headline numbers, pairing business with experience (conversion, orders or revenue, sessions, Core Web Vitals pass rate, availability, users hit by errors), each against a target. 2. Trends of the same numbers over weeks. 3. Errors: what users hit, ranked by users affected. 4. One comparison (by page, device, region or journey step).
- **Use:** `singleValue` with thresholds (`colorThresholdTarget: "background"` sparingly) and trend, `meterBar`, `lineChart`, stacked `barChart` for errors by type, sorted `categoricalBarChart`, `table` of 10 rows at most.
- **Banned:** `gauge`, `histogram`, `heatmap`, `scatterplot`, `honeycomb`, and tables over 10 rows.
- **Timeframe:** `now()-30d`, with trends at daily or weekly intervals. **Variables:** none, or one frontend picker when one dashboard serves several apps.
- **Skeleton:**
```
singleValue ×4–6 [4×3 or 6×3]
lineChart business trend [12×6] | lineChart experience trend, threshold band [12×6]
categoricalBarChart comparison [24×5]
```

## devops
- **For:** on-call engineers, SREs, the ops team for a frontend and the services behind it. **Questions:** Is it broken right now, for whom, since when? What changed? Where do I look next?
- **Budget:** 12–24 data tiles.
- **Sections:** 1. Health band: availability (synthetic), error rate, p75 latency vital, traffic, each with thresholds. 2. Golden signals, with traffic and errors on the left and latency on the right. 3. Synthetic monitors. 4. Ranked tables of what is failing or slow.
- **Use:**
  - Status codes as a stacked `barChart`.
  - p75/p90 `lineChart` with `thresholdRules`.
  - `heatmap` for a distribution by hour.
  - `honeycomb` for many monitors or services.
  - `table` sorted by impact, with sparklines.
- **Banned:** `gauge`, averages for durations.
- **Timeframe:** `now()-2h` (live triage). **Variables:** frontend, environment.
- **Skeleton:**
```
singleValue ×5–6 [4×3]
### Traffic and errors | ### Latency
barChart requests by status class [12×6] | lineChart p75/p90 [12×6]
### Synthetic
honeycomb monitors [8×6] | lineChart availability by monitor [16×6]
### Where to look
table failing requests [12×7] | table slowest pages [12×7]
```

## errors
- **For:** frontend and mobile developers, release managers. **Questions:** What is new? What regressed since the last release? What hurts the most users, and where (page, browser, version)? Is it growing?
- **Budget:** 8–18 data tiles.
- **Sections:** 1. Health band: error rate with its denominator, users or sessions affected, crash-free sessions % for mobile (target 99.9%, critical 99%), new error groups. 2. Trend by error type. Keep request errors, exceptions, CSP, crashes and ANRs separate. 3. Breakdowns by browser, page and version. 4. The top 10 errors, ranked by users affected (distinct `dt.rum.instance.id`).
- **Use:**
  - `singleValue` with thresholds.
  - Stacked `barChart` by error type.
  - Sorted `categoricalBarChart` breakdowns.
  - A `table` with users affected, occurrences, a trend sparkline and first seen.
- **Banned:** `gauge`, and raw counts as the headline without a rate. Rank tables by users affected, not occurrences.
- **Timeframe:** `now()-24h` or `now()-7d`. **Variables:** frontend, version (mobile), error type.
- **Skeleton:**
```
singleValue ×4 [6×3]
### Trend
barChart errors by type [16×6] | categoricalBarChart by browser [8×6]
### Where
categoricalBarChart by page [12×6] | categoricalBarChart by version or OS [12×6]
### Top errors
table top 10 by users affected [24×7]
```

## frontend-performance
- **For:** performance engineers, frontend leads, product and SEO. **Questions:** Are we passing Core Web Vitals? Which vital fails, for which device, browser, country or page? Did a release regress it?
- **Budget:** 12–24 data tiles.
- **Sections:** 1. Status band: p75 LCP, INP, CLS (each its own tile; CLS is unitless), plus TTFB and page views, coloured by the CWV thresholds. 2. p75 trends with threshold bands. 3. Distribution: good / needs improvement / poor share over time, and a histogram of the failing vital. 4. Segments. 5. Worst pages.
- **Use:**
  - `singleValue` with CWV thresholds.
  - `lineChart` with `thresholdRules`.
  - `barChart` with `valueRepresentation: "relative"` for good/NI/poor share.
  - `histogram`.
  - Sorted `categoricalBarChart`.
  - A `table` with threshold colouring.
- **Banned:** `gauge`, averages, ms and CLS on one axis, blending mobile and desktop. Split them with a device variable or separate tiles.
- **Timeframe:** `now()-7d` (`now()-28d` to compare with CrUX). **Variables:** frontend, device type.
- **Skeleton:**
```
singleValue LCP, INP, CLS, TTFB, page views [~5×3]
### Trends
lineChart p75 LCP, threshold band [12×6] | lineChart p75 INP, threshold band [12×6]
### Distribution
barChart LCP good/NI/poor, relative [12×6] | histogram LCP [12×6]
### Segments
categoricalBarChart p75 LCP by browser / country / page [8×6 ×3]
### Worst pages
table pages: views, p75 LCP, INP, CLS, thresholds [24×7]
```

## page-level
- **For:** the owner or developer of one page or page group. **Questions:** Why is this page slow? Which phase dominates (server, resources, render, interaction, stability)? Which requests, errors or segments? Did the last release change it?
- **Budget:** 14–28 data tiles. Dense is fine for this audience.
- **Sections:** 1. Page KPIs: page views (the sample size), p75 LCP, INP, CLS, TTFB, error rate. 2. This page against the site baseline. 3. In loading order: server time (TTFB parts), requests, interactivity (INP), stability (CLS). 4. Segments: browser, device, country. 5. Detail tables: requests, exceptions on the page.
- **Use:**
  - p50/p75/p90 `lineChart`.
  - Stacked `barChart` of the RUM `ttfb.*` parts (`frontend-data.md`).
  - `histogram`.
  - A `table` for page vs site.
  - Tables of requests and exceptions.
  - Sorted `categoricalBarChart` segments.
  - Use only confirmed fields (`references/frontend-data.md`): no LCP or INP sub-parts.
- **Banned:** `gauge`, averages.
- **Timeframe:** `now()-7d`. **Variables:** frontend, page, device type.
- **Skeleton:**
```
singleValue views, LCP, INP, CLS, TTFB, error rate [4×3 ×6]
lineChart LCP p50/p75/p90 [16×6] | table this page vs site [8×6]
### Server and requests
barChart TTFB parts [12×6] | table top requests: count, p75 duration, failed [12×6]
### Interactivity and stability
lineChart p75 INP [12×5] | lineChart p75 CLS [12×5]
### Segments
categoricalBarChart p75 LCP by browser / device / country [8×6 ×3]
### Errors on this page
table exceptions: message, sessions, occurrences, trend [24×6]
```
