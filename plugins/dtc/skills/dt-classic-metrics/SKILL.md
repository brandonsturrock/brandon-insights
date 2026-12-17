---
name: dt-classic-metrics
description: Use when querying Dynatrace classic timeseries through the Metrics API v2 — /api/v2/metrics/query, metric selectors and transformations (splitBy, filter, fold, sort, limit, names, percentile, timeshift, rollup, default, partition), metric expressions, builtin:/calc:/ext: metric keys, web or mobile RUM KPIs, Data Explorer "Code" selectors, or long-range trends (months, up to 5 years) that Grail can't reach. Also when a selector errors or returns nothing ("maximum is 10 080", "metric has no such key", ":default operator could not be applied", "non-matching dimension-keys", "Entity type mismatch", "maximum of 32"). Not for Grail timeseries/DQL (dt-dql-essentials) or session-level RUM (dt-usql).
---

# Classic metrics (Metrics API v2)

Pre-aggregated timeseries: longer retention than raw data, but only the dimensions each metric was written with. Use it for trends over months or years, for KPIs per application, service, host or browser, and to reproduce Data Explorer charts. For per-session or per-page detail use USQL (`dt-usql`) or Grail.

Sources: [Metrics API](https://docs.dynatrace.com/classic/reference/api-environment-v2/metrics), [metric selector](https://docs.dynatrace.com/classic/reference/api-environment-v2/metrics/metric-selector.md), [metric expressions](https://docs.dynatrace.com/classic/reference/api-environment-v2/metrics/metric-expressions.md). Everything below was checked on a live tenant (December 2026).

## Run it

```bash
dtc metrics [SELECTOR|-] [--from WHEN] [--to WHEN] [--res R] [--entity SEL] [--mz NAME] [--tz IANA] [--csv|--json] [--width N] [-q K=V ...]

dtc metrics --from 2026-12-01 --to 2026-12-15 --res 1d --tz America/New_York --entity 'type(APPLICATION),entityName.equals("MyApp")' <<'EOF'
builtin:apps.web.largestContentfulPaint.load.userType:filter(eq("User type","Real users")):splitBy():percentile(75),builtin:apps.web.startedSessions:splitBy():sum
EOF

dtc get metrics -q 'metricSelector=builtin:apps.web.*' --table   # id | unit | default agg | dims (fields default to +unit,+defaultAggregation,+aggregationTypes,+dimensionDefinitions,+transformations)
dtc get metrics <metricKey>                                       # one descriptor
dtc get metrics -q 'metricSelector=calc:*' --table                # calculated metrics an admin defined
```

- **Token:** `dtc` sends a classic access token. **`metrics.read`** covers query, list and descriptors. Using `entitySelector` inside a query needs nothing more, but `/api/v2/entities` needs `entities.read`.
- **Window:**
  - `WHEN` is relative (`30m`, `2h`, `7d`, `2w`), an ISO date or datetime, or epoch ms. Anything starting with `now` passes through raw (`now-2w/w`, `now/w`).
  - A date-only `--to` includes that whole day. Defaults: `--from 2h`, `--to` now.
  - `--res` defaults to **`Inf`**. `--entity` sets `entitySelector`; `--mz NAME` sends `mzSelector=mzName("NAME")`.
  - `-q K=V` is applied last and overrides any default.
- **Output:**
  - One row per (dimension tuple, time), outer-joined across metrics **by metricId**. Columns are the dimension keys, then `time` (left out at Inf), then one column per metric.
  - A ` (µs)` suffix marks MicroSecond metrics. Expressions get no unit hint.
  - `time` is the **slot START** in `--tz` (default local). A UTC-day `1d` slot shows as `…T19:00-05:00`. For `1M`/`1y`, stderr says `time = slot END`.
  - Table mode rounds floats to 2 decimals; `--csv` keeps full precision; `--width N` truncates.
- **stderr:**
  - always `# window …` and `# resolution <returned>`;
  - `# WARNING: asked for resolution X, got Y` when retention downgraded it;
  - every API warning as `# warning…`;
  - `# <metricId>: 0 series` for every empty result.
  - **Read all of them.**
- **Errors:** `dtc: metrics error: <message>` (plus the constraint violations), exit 1. Raw `dtc api /api/v2/metrics/query -q metricSelector=…` still works and gets the same error formatting.
- **Quoting:** the selector goes on stdin through a quoted heredoc, or in single quotes. Selectors contain `"`, `(`, `:` and `~`. In zsh, **never write `"$VAR:…"`**: `$VAR:s…` is a zsh modifier and mangles the selector. Write `"${VAR}:…"`.
- The query endpoint has **no series cap** (2,000+ series come back whole), so mind the output size. To copy a chart, open Data Explorer → **Code** and paste the selector verbatim.

## Response

```
{ resolution, totalCount, warnings?, result: [ { metricId, warnings?, data: [ { dimensionMap: {…}, timestamps: [ms…], values: [n|null…] } ] } ] }
```

- One `result` per selector, **but selectors with no data are omitted**, so match results by `metricId`, not position. `timestamps[i]` pairs with `values[i]`, and `null` means no data was written in that slot.
- **Each timestamp marks the END of its slot.** A 1h query from 13:30 to 17:30 returns slots stamped 14:00…18:00 (covering 13:00–18:00): the window snaps outward, and the last slot is partial.
- **Invalid entity ID in a filter returns EVERYTHING.** `filter(eq("dt.entity.application","APPLICATION-NOPE"))` warns "The entity id … is invalid" and **drops the filter**: every app came back, and the rows look valid. Always read the warnings; never pass names where IDs are expected.
- **Silent empties.** Three cases return 200 with zero series:
  - a wrong dimension KEY (with a warning);
  - an entity type mismatch (with a warning);
  - a wrong dimension VALUE, with **no warning at all** (`eq("User type","Real User")` when the value is `Real users`).
  - Read `warnings` at both levels, and treat 0 series as suspect.

## Time and resolution

- `from` / `to`: `now-2h` (the default), `now-30d`, `now-2w/w` (aligned to the week), UTC ms, or `2026-12-01T00:00:00-05:00`. `to` defaults to now.
- `resolution`:
  - a step: `1m 5m 1h 6h 1d 1w 1M 1q 1y`; non-standard steps like `3h` and `7m` work too;
  - **`Inf`** for one value over the whole window, the right choice for tables and KPIs;
  - per expression: `resolution=0:Inf,1:1h`;
  - with no resolution, the step depends on the window (7 days gave `1h`), so read it from the response.
- **`1d` slots are UTC days** whatever offset `from` carries, and the API has no time-zone parameter. For local-time days, query `1h` and roll up client-side.
- **A step that doesn't match the window gives partial slots:** `resolution=7d` on `now-7d` returns 2 points. Use `Inf`, or align the window (`from=now-2w/w&to=now/w&resolution=1w`).
- **At most 10,080 points per series.** For example, `now-20d` at `1m` is refused ("…up to 28 800 time slots…, but the maximum is 10 080").

### Retention by resolution (measured)

| Step | Kept for | Asking for it on older data |
|---|---|---|
| 1 minute | 14 days | **silently** returns 5 m |
| 5 minutes | 28 days | silently returns 1 h |
| 1 hour | 400 days | silently returns 1 d |
| 1 day | 5 years | — |

**Always check `resolution` in the response.** It's the step you actually got, and no warning is given when it's coarser.

## Selector

`<metricKey>[:transformation…]`, applied left to right. **Up to 32 metrics per query**, comma-separated. Siblings can share a prefix: `builtin:host.cpu.(idle,user)`.

- **Key prefixes:**
  - `builtin:` (Dynatrace);
  - `calc:` (calculated metrics, often action- or error-level slices the builtins lack, e.g. `calc:apps.web.<app>.<name>`);
  - `ext:` and plain keys (extensions and ingested metrics).
- **Dimensions** are fixed per metric: read `dimensionDefinitions` before splitting or filtering.
  - **Values are display strings:** `User type` is `Real users`, `Synthetic`, `Robots`; `Action type` is `LOAD`, `XHR`; `Apdex category` is `SATISFIED`, `TOLERATING`, `FRUSTRATED`; `Error type` is `JavaScript`, `Request`.
  - List the values first with `:splitBy("dim"):sum` at `Inf`.
- **Entity dimensions** (`dt.entity.application`, `dt.entity.browser`, …) filter by ID or `in(…entitySelector…)`, not by name. `filter(contains("dt.entity.browser.name",…))` is rejected; use `in("dt.entity.browser",entitySelector("type(BROWSER),entityName.contains(~"Chrome~")"))`.
  - Several entities can share a display name (two "Chrome Mobile" browsers). `dt.entity.browser` also has generic "Desktop Browser" and "Mobile Browser" buckets for unrecognised agents, and these can be the largest.
- **Escaping:** inside a quoted string, write `~"` for a quote and `~~` for a tilde.

| Transformation | Use |
|---|---|
| `:splitBy("dim",…)` | keep these dimensions and merge the rest. `:splitBy()` merges everything into one series. A series missing any listed dimension is dropped |
| `:merge("dim",…)` | drop these dimensions |
| `:filter(cond,…)` | all conditions must hold. Conditions: `eq`, `ne`, `prefix`, `suffix`, `contains`, `existsKey`, `in("dim",entitySelector("…"))`, `and`, `or`, `not`, and `series(agg, gt(n))` (`lt le eq ne gt ge`) |
| `filter(series(count,…))` | **counts data points (slots), not samples.** At `Inf` every series has 1 point, so `series(count,gt(1))` silently drops everything. For a sample-volume threshold use the pairing trick (Patterns) |
| `:avg :sum :min :max :count :median :value :percentile(75) :auto` | aggregation. `:auto` (or none) = the metric's default. Check `aggregationTypes`: count-type metrics only take `:value` / `:sum` |
| `:fold(agg)` | collapse the window into one point. **`fold` of a percentile is not the window percentile** (hourly p75 → `fold(avg)` 2,252 vs true p75 2,536). Use `resolution=Inf` for percentiles |
| `:names` | add `<dim>.name` for entity dimensions. Sort by it with `:sort(dimension("dt.entity.application.name",ascending))` |
| `:parents` | add the parent entity: APPLICATION_METHOD→APPLICATION, SERVICE_METHOD→SERVICE, PGI/DISK/NIC→HOST, synthetic steps→test |
| `:sort(value(agg,descending))`, `:sort(dimension("dim",ascending))` | order series. Then `:limit(n)` keeps the first n |
| `:timeshift(-7d)` | the same window shifted back (s m h d w, up to 5 years). Timestamps map back to the current window, for week-over-week comparison |
| `:default(0)` / `:default(0,always)` | fill nulls. **Rejected with `resolution=Inf`**: use `resolution=1d` then `:default(0):fold(sum)`. Without `always` an empty metric gives a warning and no series. `always` works after `:splitBy()` or `:splitBy("dim"):agg` |
| `:rollup(agg,15m)` | trailing window, at most 60 minutes, a multiple of the resolution. Older than 2 weeks gives a 400 |
| `:rate(1s)` / `:delta` | per-unit rate (default per minute) / change from the previous point (the first point is null). Both need an aggregation first |
| `:partition("dim", value("good",lt(2500)), value("ni",range(2500,4000)), value("poor",otherwise))` | bucket points into a new dimension; the first match wins; one series per bucket, null elsewhere |
| `:last` / `:lastReal` | the most recent point (lastReal uses each series' own last timestamp) |
| `:toUnit(MicroSecond,Minute)` | convert values (`:setUnit` changes only the label) |

## Entity scoping

- **Query parameter:** `entitySelector=type(APPLICATION),entityName.equals("MyApp")`. `entityName.equals` is case-insensitive; `entityName.startsWith`, `tag("key:value")`, `mzName("…")`, `entityId("…")`, `not(…)` and relationships also work. At most 2,000 characters.
- **It must match the metric's primary entity.** `type(APPLICATION)` on an `apps.web.action.*` metric returns 0 series with the warning "Entity type mismatch… Possible primary entity types: [APPLICATION_METHOD]". Go through a relationship:
  `entitySelector=type(APPLICATION_METHOD),fromRelationships.isApplicationMethodOf(type(APPLICATION),entityName.equals("MyApp"))`
- **Inside the selector:** `:filter(in("dt.entity.application_method",entitySelector("type(APPLICATION_METHOD),fromRelationships.isApplicationMethodOf(type(APPLICATION),entityName.equals(~"MyApp~"))")))`.
- **Management zone:** `mzSelector=mzName("Prod")`. List the zones with `dtc api /api/config/v1/managementZones`.
- Classic application names are the RUM application names, not Grail `frontend.name` values. Mobile apps are `type(MOBILE_APPLICATION)` with dimension `dt.entity.device_application`.

## Expressions

`(sel1) / (sel2) * 100`, using `+ - * /`, negation, constants and parentheses. An expression counts as one metric.

- Operands must have the **same dimension keys**. Mismatched keys are a **400** ("non-matching dimension-keys… apply `:splitBy(…)`"). A dimensionless operand (`:splitBy()`) or a constant pairs with every tuple, e.g. share of total: `(x:splitBy("app"):sum / x:splitBy():sum * 100)`.
- **Same keys, unpaired values are silently dropped,** and null on either side gives null. The pairing trick below relies on this.
- Put `:names`, `:sort` and `:limit` on the whole expression: `(a / b * 100):names:sort(value(auto,descending)):limit(10)`.
- Operands with more than one point need the same resolution.

## Web RUM metrics (builtin:apps.web.*)

- **Application level** (`dt.entity.application`, plus the dimension named by the suffix: `.browser` → `dt.entity.browser`; `.userType` → `User type`; `.geo` → `dt.entity.geolocation`):
  - **Counts:** `actionCount.{load,xhr,custom}.browser`, `actionCount.category` (Apdex category; its total = load + xhr), `startedSessions`, `endedSessions`, `activeSessions`, `activeUsersEst`, `converted`, `event.count.rageClick`.
  - **`actionCount.summary` undercounts.** One app showed XHR 67k vs 897k in `xhr.browser` and USQL. Use it only for geo, user-type or action-type shares, never totals.
  - **Vitals and timings (ms):**
    - `largestContentfulPaint.load.*`, `cumulativeLayoutShift.load.*`, `firstInputDelay.load.*`;
    - `interactionToNextPaint` (dims: app, browser, User type, geo; default percentile). **Use p75 only**: INP p50 is about 1 ms because many values sit near zero;
    - `firstByte.{load,xhr}.browser`, `visuallyComplete.{load,xhr}.browser`, `speedIndex.load.browser`, `domInteractive.load.browser`, `loadEventStart/End.load.browser`, `responseEnd.{load,xhr}.browser`;
    - `actionDuration.{load,xhr,custom}.browser`, `server/networkContribution.{load,xhr}` (User type).
  - **Sessions:** `sessionDuration` (**MicroSecond**), `actionsPerSession`, `bouncedSessionRatio`, `conversionRate`, `apdex.userType(.geoBig)`, `affectedUas`.
  - **Errors** (dims `User type`, `Error type`, `Error origin`):
    - `countOfErrors` = `countOfErrorsDuringUserActions` + `countOfStandaloneErrors`;
    - `jsErrorsDuringUa`, `jsErrorsWithoutUa`, `countOfUserActionsWithErrors`, `percentageOfUserActionsAffectedByErrors`, `errorCountForDavis` (+ `Error context`);
    - standalone request errors appear only here, not in USQL.
- **Action level** (`builtin:apps.web.action.*`, dimension `dt.entity.application_method`): **key user actions only**, mirroring the app-level metrics. Use `:parents` to add the application, the relationship selector above to scope to one app, and USQL for actions that aren't key user actions.
- **Pick the variant whose dimension you need.** `actionCount.load.browser` has no geolocation, so splitting it by geo returns 0 series with a warning.
- **Metrics are app-scoped; USQL sessions are not.**
  - **One web app, metrics:** `actionsPerSession` 6.1, `sessionDuration` 199 s.
  - **Same app, USQL:** 21.7 actions and 360 s, because USQL sessions include other apps' actions.
  - Take per-app session depth and length from metrics.

## Mobile and custom apps (builtin:apps.other.*)

- **Dimensions:** `dt.entity.device_application` and `dt.entity.os`. **`dt.entity.os` is the OS family only (Android, iOS)**; OS version is in USQL only.
- **Version dimension:** `App Version` on the `*-std` metrics, `Version` on `crashCount.osAndVersion`.
  - **The `*-std` metrics cap `App Version` at the top 9 values** ("Metric data is missing from the result!…").
  - Prefer `crashCount.osAndVersion` (`Version`, no cap) for crash breakdowns.
- **Crashes and users:** `crashCount.{osAndVersion,osAndVersion-std,osAndGeo}`, `crashAffectedUsers*`, `crashFreeUsersRate.os`, `newUsers.os`, `userCount.*`.
- **Sessions and actions:** `sessionCount.{osAndVersion-std,osAndGeo,agentVersionAndOs,osAndCrashReportingLevel,osAndDataCollectionLevel}`, `uaCount.*`, `uaDuration.osAndVersion` (**MicroSecond**), `apdex.*`.
- **Requests** (mobile backend and third-party calls appear only here; USQL has none): `requestCount / requestErrorCount / requestErrorRate / requestTimes` `.osAndProvider` (dims `Provider Type`, `Provider`) or `.osAndVersion`.
- **Key user actions:** `keyUserActions.*` (`dt.entity.device_application_method`); `duration` is **MicroSecond**.

Services: `builtin:service.*`. Hosts: `builtin:host.*`. Synthetic: `builtin:synthetic.*`. Billing: `builtin:billing.*`.

## Agreement with USQL and Grail

The same app, day and population (real users, Load actions) agreed within about 2%: p75 LCP +1.9%, medians within 0.6%, counts −0.4%. A bigger gap means a different population:
- cross-app USQL sessions;
- `.summary`;
- synthetic or robot traffic left in (filter `User type` = `Real users`);
- a data gap. A `null` daily point is real data loss, so check it with a daily `resolution=1d` series.

## Patterns

Each pattern below shows `-q` params for `dtc api /api/v2/metrics/query`. With `dtc metrics`, pass the selector as the argument (or on stdin), `--entity` for entitySelector, `--from` for from, and `--res` for resolution.

```bash
# Top 5 applications by load actions, last 30d, one value each
-q 'metricSelector=builtin:apps.web.actionCount.load.browser:splitBy("dt.entity.application"):names:sum:sort(value(sum,descending)):limit(5)' -q from=now-30d -q resolution=Inf

# p75 LCP for one application, monthly, last year (real users)
-q 'metricSelector=builtin:apps.web.largestContentfulPaint.load.userType:filter(eq("User type","Real users")):splitBy():percentile(75)' -q 'entitySelector=type(APPLICATION),entityName.equals("MyApp")' -q from=now-1y/M -q resolution=1M

# p75 LCP by browser, but only browsers with > 20k samples (pairing trick: the count side keeps only big tuples, ×0 adds nothing)
-q 'metricSelector=(builtin:apps.web.largestContentfulPaint.load.browser:splitBy("dt.entity.browser"):percentile(75) + builtin:apps.web.largestContentfulPaint.load.browser:splitBy("dt.entity.browser"):count:filter(series(sum,gt(20000))) * 0):names:sort(value(auto,descending))' -q resolution=Inf

# Share of frustrated actions per app (%), one value; :default needs a non-Inf resolution, then fold
-q 'metricSelector=(builtin:apps.web.actionCount.category:filter(eq("Apdex category","FRUSTRATED")):splitBy("dt.entity.application"):sum:default(0):fold(sum) / builtin:apps.web.actionCount.category:splitBy("dt.entity.application"):sum:fold(sum) * 100):names:sort(value(auto,descending)):limit(10)' -q from=now-7d -q resolution=1d

# Week-over-week change (%) in sessions per app, biggest drops first
-q 'metricSelector=((builtin:apps.web.startedSessions:splitBy("dt.entity.application"):sum - builtin:apps.web.startedSessions:splitBy("dt.entity.application"):sum:timeshift(-7d)) / builtin:apps.web.startedSessions:splitBy("dt.entity.application"):sum:timeshift(-7d) * 100):names:sort(value(auto,ascending)):limit(5)' -q from=now-7d -q resolution=Inf

# Share of total per app
-q 'metricSelector=(builtin:apps.web.actionCount.category:splitBy("dt.entity.application"):sum / builtin:apps.web.actionCount.category:splitBy():sum * 100):names:sort(value(auto,descending)):limit(10)' -q resolution=Inf

# JS and request errors: during actions vs standalone
-q 'metricSelector=builtin:apps.web.countOfErrorsDuringUserActions:splitBy("Error type"):sum,builtin:apps.web.countOfStandaloneErrors:splitBy("Error type"):sum' -q 'entitySelector=type(APPLICATION),entityName.equals("MyApp")' -q resolution=Inf

# Slowest key user actions of one app, with the app attached
-q 'metricSelector=builtin:apps.web.action.duration.load.browser:splitBy("dt.entity.application_method"):median:names:sort(value(auto,descending)):limit(10)' -q 'entitySelector=type(APPLICATION_METHOD),fromRelationships.isApplicationMethodOf(type(APPLICATION),entityName.equals("MyApp"))' -q resolution=Inf

# CWV-style bucketing of hourly p75 LCP
-q 'metricSelector=builtin:apps.web.largestContentfulPaint.load.browser:splitBy():percentile(75):partition("lcp",value("good",lt(2500)),value("ni",lt(4000)),value("poor",otherwise))' -q from=now-2d -q resolution=1h

# Mobile: crashes by app version (no top-9 cap), mobile backend requests by provider
-q 'metricSelector=builtin:apps.other.crashCount.osAndVersion:splitBy("Version"):sum:sort(value(sum,descending)):limit(10)' -q 'entitySelector=type(MOBILE_APPLICATION),entityName.equals("MyMobileApp")' -q resolution=Inf
-q 'metricSelector=builtin:apps.other.requestTimes.osAndProvider:splitBy("Provider"):median:sort(value(auto,descending)):limit(10)' -q 'entitySelector=type(MOBILE_APPLICATION),entityName.equals("MyMobileApp")' -q resolution=Inf

# Session length in minutes (the metric is µs)
-q 'metricSelector=builtin:apps.web.sessionDuration:filter(eq("User type","Real users")):splitBy():avg:toUnit(MicroSecond,Minute)' -q resolution=Inf
```

## Errors and traps

| Symptom | Cause and fix |
|---|---|
| `…time slots…, but the maximum is 10 080` | the window is too long for the step: coarsen `resolution` |
| `…exceeding the maximum of 32` | more than 32 metrics in one query: split the query |
| 200, no series, warning `metric has no such key` | the dimension isn't on this metric: check `dimensionDefinitions` and pick the right variant |
| 200, no series, **no warning** | a wrong dimension VALUE (`Real User` vs `Real users`), or `filter(series(count,…))` counting slots: list the values with `splitBy`; use the pairing trick |
| 200, no series, warning `Entity type mismatch` | entitySelector type ≠ the metric's primary entity: use a relationship selector |
| warning `Consider using an entity selector instead` | filtering on `<dim>.name`: use `in(…, entitySelector(…))` |
| warning `:default operator could not be applied` | no data in the window: use `:default(0,always)` after `:splitBy()` |
| 400 `default operator is only supported for resolutions other than Inf` | use `resolution=1d` with `:default(…):fold(sum)` |
| 400 `non-matching dimension-keys` | `:splitBy` the same keys on every operand (or `splitBy()` on one side) |
| 400 `:rollup can only be used in the timeframe of the last two weeks` | shorten the window or drop the rollup |
| warning `Metric data is missing… top 9 dimension values` | a `*-std` mobile metric caps `App Version`: use the non-std variant |
| `resolution` in the response is coarser than asked | data older than that step's retention (see the table) |
| a percentile from `fold` differs from the `Inf` one | fold re-aggregates slot percentiles: use `resolution=Inf` |
| one series per day looks shifted by hours | `1d` slots are UTC days and timestamps mark the slot end |
| `No metric found using the Metric Id "…mangled…"` | zsh expanded `$VAR:s…`: write `${VAR}` |
| Session length per app looks too short next to USQL | metrics are app-scoped; USQL sessions span apps |
| rows look fine but cover every entity, warning `entity id … is invalid` | the filter was dropped: use a real ID or `in(…, entitySelector(…))` |
| 403 `entities.read` | only `/api/v2/entities` needs it; `entitySelector` inside a metrics query doesn't |
