# Monthly Report — Queries

The `.dql` files in `references/queries/` are the source of truth; this file is the map. Each uses `{{.frontend}}` as its only template variable (Go-template syntax, filled by `--set frontend=<name>`). Window: the last full calendar month, `from: (now()-1M)@M, to: now()@M`; daily timeseries start 2 days earlier as warm-up and `data.mjs` strips those days.

## Running

```bash
node scripts/run-queries.mjs --frontend "<name>" --out <dir> [--context <ctx>]
```

Runs every `references/queries/*.dql` concurrently through `dtctl query -f <file> --set frontend=<name> -o json --agent --spill=never`, writes each raw envelope to `<dir>/<query>.json`, and prints `<query>: N rows` or `<query>: FAILED <error>`. Exit 1 if any query failed, 2 if `dtctl` is missing.

`node scripts/run-queries.mjs --list-frontends [--context <ctx>]` runs `references/frontends.dql` (7-day page loads per frontend, top 30) and prints `<page_loads>` TAB `<frontend.name>`.

## Filename map

`build-deck.mjs --data <dir>` reads these exact names (`<query>.dql` -> `<query>.json`):

`cm-daily-device`, `cm-daily-cwv`, `cm-device-compare`, `cm-cwv-tier`, `cm-top-pages`, `cm-top-exceptions`, `cm-top-request-errors`, `cm-error-count`, `cm-errors`, `cm-prev-month` (optional: a data dir without it builds with no month-over-month figures).

## Unit conversions

- Timeseries metrics (`dt.frontend.web.page.*`): LCP/INP already **ms**; CLS is stored **x10000**, so `data.mjs` divides by `10000`.
- `fetch user.events` queries (`cm-cwv-tier`, `cm-top-pages`): LCP/INP are converted ns -> ms inside the DQL; CLS is already a real decimal, no scaling.
- LCP/INP of `0` = not measured (INP needs an interaction); `data.mjs` turns it into null / "—". CLS `0` is a real value.
- Thresholds: LCP good `<2500ms` / poor `>=4000ms`; INP good `<200ms` / poor `>=500ms`; CLS good `<0.1` / poor `>=0.25`.

## Queries

- `cm-daily-device` — daily sessions by device (slide 3 chart, title-slide art). Columns: `day`, `sessions`, `device.type`.
- `cm-daily-cwv` — daily LCP/INP/CLS p75 by device (slide 4 daily trend charts). Columns: `day`, `lcp`, `inp`, `cls` (x10000), `device.type`.
- `cm-device-compare` — one row per device (slide 3 device table; the page-load-weighted blend feeds the slide 2 KPIs and slide 4 p75s). Columns: `device_type`, `sessions`, `page_loads`, `lcp_p75`, `inp_p75`, `cls_p75` (x10000).
- `cm-cwv-tier` — single row of good / needs-improvement / poor counts (slide 4 share-of-page-loads bars). Columns: `lcp_good`, `lcp_ni`, `lcp_poor`, `lcp_total`, and the same four for `inp_` and `cls_`.
- `cm-prev-month` — the same per-device rollup as `cm-device-compare` for the month before (`from: (now()-2M)@M, to: (now()-1M)@M`). Feeds the Sessions / Page Loads MoM badges and the `Month over Month` findings table (blended p75s, mobile share). Columns as `cm-device-compare`.
- `cm-top-pages` — top 10 pages by page loads (slide 5 table). Columns: `page.name`, `count`, `lcp`, `inp`, `cls`, `exceptions` (avg per load), `request_errors` (avg 4xx+5xx per load).
- `cm-top-exceptions` — top 10 exceptions (slide 7 table). Columns: `count`, `exception.type`, `exception.message`, `error.source`.
- `cm-top-request-errors` — top 10 failed requests (slide 7 table). Columns: `count`, `http.request.method`, `http.response.status_code`, `url.host`, `url.path`.
- `cm-error-count` — daily error counts by device and error type (slide 6 stacked chart; JS = `exception`, Request = `request`). Columns: `day`, `error_count`, `device.type`, `error.type`.
- `cm-errors` — daily session-level error rates by device from `user.sessions` (slide 6 error-rate chart; counts arrive as strings; `frontend.name` is an array there, hence `in()`). Columns: `day`, `device.type`, `total_sessions`, `js_error_sessions`, `req_error_sessions`.

## `union: true`

Multi-metric `timeseries` queries (`cm-daily-cwv`, `cm-device-compare`) set `union: true`. Without it the metrics are inner-joined on dimensions, so when one metric (e.g. INP) has no `device.type` split the query returns 0 rows and the report shows "0 sessions / 0 page loads" and blank CWV tiles. Keep it on any new multi-metric `timeseries`.

## Sampling

`run-queries.mjs` probes each `fetch user.*` query (its fetch + frontend filter lines, at 1:1000) and runs it with `--default-sampling-ratio` 1/10/100/1000 so the estimated scan stays under 100 GB. Displayed counts therefore use `sum(dt.system.sampling_ratio)`, never `count()`; ratios of counts (CWV tiers, error rates) need no scaling. Pages or exceptions with only a handful of events can drop out when sampled. A scan-limit warning fails the query instead of returning a partial month.
