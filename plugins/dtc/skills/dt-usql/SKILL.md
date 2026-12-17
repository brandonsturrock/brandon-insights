---
name: dt-usql
description: Use when writing, fixing or running a USQL (User Sessions Query Language) query against Dynatrace classic RUM data — web, mobile or custom apps; usersession, useraction, userevent, usererror tables; FUNNEL, CONDITION, KEYS, session/action properties, crashes, rage clicks, Session Replay links, Query user sessions page, /api/v1/userSessionQueryLanguage — or when a USQL query errors ("Two different fields can't be compared", "maximum limit for result documents", "Unknown field", "Math Operations can not be accessed", "affect more than 100000 buckets"). Not for Grail user.events / user.sessions (that's DQL: dt-obs-frontends, dt-dql-essentials) or classic metrics (dt-classic-metrics).
---

# USQL: Dynatrace classic user session queries

USQL is SQL-like, not SQL: one table per query, no joins, no subqueries, and no comparing two fields. It reads classic RUM sessions (Gen2 / classic environment), not Grail. Source: [Custom queries, segmentation, and aggregation of session data](https://docs.dynatrace.com/classic/observe/rum/session-segmentation/custom-queries-segmentation-and-aggregation-of-session-data). Everything below was checked against a live tenant (December 2026).

## Defaults (unless the user says otherwise)

- **MEDIAN** for every metric aggregation, not AVG. AVG is skewed by long tails: an AVG action duration came out about 2.6× the median.
- **Real users only:** `userType = "REAL_USER"` on `FROM usersession`, `usersession.userType = "REAL_USER"` on the other tables. Synthetic monitors and robots are included otherwise.
- **Stay in USQL** unless the user allows otherwise. Where USQL can't answer, name the `dt-classic-metrics` alternative instead of switching silently. That covers complete error totals, standalone request errors, mobile request/provider data, and per-app session length/depth.
- Say in one line which assumptions you made (app name, window, metric, "page" definition), then proceed.

## Run it

```bash
dtc usql [QUERY|-] [--from WHEN] [--to WHEN] [--tz IANA] [--links] [--csv|--json] [--width N] [-q K=V ...]

dtc usql --from 2026-12-01 --to 2026-12-15 --tz America/New_York <<'EOF'
SELECT name, COUNT(*) AS n, MEDIAN(duration) FROM useraction
WHERE application = "MyApp" AND usersession.userType = "REAL_USER" AND name != 'click on "Submit" on page /x'
GROUP BY name ORDER BY n DESC LIMIT 20
EOF
```

- **Token:** `dtc` (bundled with this plugin; source github.com/brandonsturrock/dtc) sends a classic access token with **`DTAQLAccess`** ("User sessions"). Personal access tokens can't get that scope. Setup: `dtc config set-context`, then `pbpaste | dtc config set-credentials <name>`. Never take a token in chat.
- **Window:** `WHEN` is relative (`30m`, `2h`, `7d`, `2w`), an ISO date or datetime (`2026-12-01`, `2026-12-01T08:00`, offsets allowed), or epoch ms.
  - Naive dates are read in `--tz`, or local time if no `--tz`.
  - A date-only `--to` includes that whole day.
  - Defaults: `--from 2h`, `--to` now.
- **Time zone:** `--tz` sends `offsetUTC` from the window start (DST-aware) and defaults to local time. It shifts `HOUR()`, `DAY()` and `DATETIME()` buckets. Raw API calls without `offsetUTC` bucket in UTC.
- **stderr headers:** always `# window … (offsetUTC …)`.
  - When the level isn't 1: `# extrapolationLevel N: counts are scaled estimates`.
  - When a GROUP BY returns exactly 1000 rows: a cap warning.
  - **Read them before reporting.**
- **Errors:** a bad query prints `dtc: USQL error: <message>` and exits 1. The API itself returns HTTP 404 or 400 for query errors.
- **Output:**
  - Table mode rounds floats to 2 decimals and joins lists with `, `.
  - `--width N` truncates text cells.
  - `--csv` keeps full precision and feeds charts or spreadsheets.
  - `--json` gives the raw response, including `extrapolationLevel`.
- **`--links`** appends a Session Replay `replay` column to **non-aggregated** usersession or useraction rows. It uses the `addDeepLinkFields=true` API param, which returns `usersession.internalUserId`, `userId`, `startTime`, `endTime` and `applicationType` per row. `playerTime` is the action start − 2.5 s, or the session start.
  - Verified: the session `startTime`/`endTime` from deep-link fields work in the player URL, even when `endTime` is later than the last action's end.
- **`-q K=V`** passes any API param through and overrides the defaults: `pageSize`, `explain=true`, `offsetUTC`, `startTimestamp`… Raw route: `dtc api /api/v1/userSessionQueryLanguage/table` (flat) or `/tree` (nested) with `-q query=… -q startTimestamp=<ms> -q endTimestamp=<ms>`.
- **Timeframe semantics:** the window filters **sessions**, so `FROM useraction` can include actions that started just before it. To bound actions too, add `startTime BETWEEN $TIME_FRAME_START AND $TIME_FRAME_END`. Only closed sessions are queried, so the newest hour is partial.
- **Quoting:** USQL strings take `'…'` or `"…"`, and a quote is escaped by doubling it (`'it''s'`). Action names contain double quotes (`click on "Submit" on page …`), so write them as single-quoted USQL strings and pass the query on stdin through a **quoted heredoc** (`<<'EOF'`). `\"` inside a double-quoted USQL string is a syntax error. `$NOW` and `$TIME_FRAME_START` are USQL variables, so never let the shell expand them.

## Before reporting a number

1. **Find the real app name.** User names differ from configured ones ("Acme Web Shop" may be configured as `Acme`, and some apps carry ID suffixes): `SELECT application, COUNT(*) FROM useraction GROUP BY application ORDER BY COUNT(*) DESC`.
2. **Check for gaps and regime changes.** A gap that also shows as `null` daily points in classic metrics is real data loss, not a USQL artefact. Run a daily `COUNT(*)` for the app (`DATETIME(startTime, "yyyy-MM-dd", "1d")` with `--tz`) and compare it with the tenant total. **Empty buckets are dropped, not zero-filled**, so an hourly series silently starts after an outage. A whole-period median that spans a release or outage blends two regimes.
3. **Read the `# extrapolationLevel` header** (see below). For distinct counts, rare events and rates, get it down to 1.
4. **Check field coverage** with `COUNT(field)` next to `COUNT(*)`. Paint and W3C timings, `domain`, `pageReferrer` and properties are often partly or entirely null, and aggregates skip nulls.
5. **Check the first and last time buckets.** They're partial.

## Extrapolation (sampling)

On busy windows USQL samples and scales. The response field `extrapolationLevel` is 1 for exact, or 4 / 16 / … for a 1/N sample scaled ×N.

- **Scaled:** `COUNT(*)`, `SUM`, and `CONDITION(COUNT(*)…)`. These come back as multiples of N, which is how to spot one.
- **Not scaled: `COUNT(DISTINCT …)`.** At level 4 it returned more distinct userIds than non-null userIds, and in small groups exactly `COUNT(*)/4`. Never compare or report distinct counts at level >1.
- **Rare events break.** At level 16, `CONDITION(COUNT(*), WHERE hasCrash = true)` returned 64 (4 sampled × 16) where the exact count was 176.
- **Getting to level 1:** put the condition in `WHERE` (e.g. `hasCrash = true`, `userId IS NOT NULL`, `osFamily = "Linux"`), filter to one app, or shorten the window. The same days gave about 1–3% different medians at level 4 and level 1.
- MEDIAN and PERCENTILE are estimates even at level 1, so they come back fractional. Round them.

## Shape and limits

```
SELECT [DISTINCT] <cols | functions | JSON> FROM <table> [WHERE …] [GROUP BY …] [ORDER BY …] [LIMIT n]
```

- Keywords, functions and column names are case-insensitive. **String comparisons are case-sensitive**, and values aren't normalized: `"Loading of page"` vs `"loading of page"` across apps, `residential` vs `RESIDENTIAL`, trailing spaces like `"ISP name "`. Look at the distinct values before filtering.
- **LIMIT:** 50 rows by default and 5000 at most for raw rows (`LIMIT 5001` is rejected). **Aggregated (GROUP BY) results stop at 1000 rows whatever the LIMIT.** `pageSize` and `pageOffset` don't help, and nothing flags the truncation. Order by the thing you need complete (e.g. `COUNT(*) DESC`).
- **Bucket limit:** "Queries should not affect more than 100000 buckets". Every grouped field or date function multiplies the buckets. Drop a dimension, shorten the window, or use TOP().
- **Unique counts:** prefer the tightest WHERE and level 1 (see Extrapolation).

## Tables

| Table | One row per | Reach |
|---|---|---|
| `usersession` | session | its own fields plus every secondary table: `useraction.*`, `userevent.*`, `usererror.*` |
| `useraction` | user action | its own fields plus `usersession.*` (the prefix is required: bare `browserFamily` is `Unknown field`) |
| `userevent` | event | its own fields plus `usersession.*` |
| `usererror` | error or crash | its own fields plus `usersession.*` |

- A secondary table can't reach another secondary table: `FROM userevent` with `useraction.name` gives "Unknown field", and so does `usersession.useraction.name`.
- `*` is the main table's columns only. `useraction.*` and `usersession.*` also work.
- **Sessions span apps.** One session can touch many apps of the same environment; one web app's sessions touched 17 others. Anything session-level (`totalErrorCount`, `userActionCount`, `duration`, `useraction.*` aggregates from usersession, session properties, entry/exit) includes every app in the session. Classic metrics are app-scoped instead: one app's `actionsPerSession` was 6.1 vs USQL 21.7, and `sessionDuration` 199 s vs 360 s. For per-app session length or depth, prefer `dt-classic-metrics`.
- **USQL can't express "sessions that never touched app X".** `useraction.application != "X"` means "has some action not in X".

## Cross-table semantics (read this before mixing tables)

**FROM usersession, using `useraction.*`:**

| Construct | Behaviour |
|---|---|
| `COUNT(*)` | sessions |
| `COUNT(useraction.name)` | every action of the matched sessions (= `SUM(userActionCount)`) |
| `WHERE useraction.a = x AND useraction.b = y` | each condition can be met by a **different** action ("session contains both"). On `FROM useraction` the same WHERE tests one action and can return 0 |
| `WHERE useraction.f …` plus `AGG(useraction.g)` | WHERE picks sessions; the aggregate runs over **all actions of those sessions**, not just the matching ones. Measured: median 1,023 ms vs a true 2,329 ms. `CONDITION(MEDIAN(useraction.g), WHERE useraction.f = x)` has the same trap |
| `GROUP BY useraction.type / name / DATETIME(useraction.startTime)` | sessions containing that value. **A session counts in every group it matches**, so groups don't sum to the total |
| `GROUP BY useraction.name` plus `AGG(useraction.g)` | **undefined**: matches neither "matching actions" nor "all actions". Never use it |
| non-aggregated `useraction.f` | one **array per session row**, index-aligned across all `useraction.*` columns (the same for `usererror.*` and `userevent.*`). LIMIT counts sessions |
| `ORDER BY` an array column | accepted, but the order is undefined |

**FROM useraction / userevent / usererror, using `usersession.*`:**

| Construct | Behaviour |
|---|---|
| `COUNT(*)` | rows of the main table (actions, events, errors) |
| `AGG(usersession.f)` | **evaluated once per session, not weighted per action**: `SUM(usersession.duration)` and `AVG(usersession.duration)` per group match the session table exactly. Mixing it with `COUNT(*)` gives mixed grain, which is fine if labelled |
| `COUNT(DISTINCT usersession.userSessionId)` | sessions. Close at level 1, unreliable above it |
| `FUNNEL()` | accepted, but **every step must match the same action**, so step 2+ is 0. Always build funnels `FROM usersession` |

**Rules:**
- **Metrics about specific actions:** `FROM useraction` with the filter on the action. Never use `AGG(useraction.x)` from usersession together with an action filter.
- **Per-app metrics:** `FROM useraction WHERE application = "X"`, not `FROM usersession WHERE useraction.application = "X"`. The latter mixed in other apps and skewed medians by 30–40%.
- **Ratios across tables** (errors per session, crash rate): run one query per table and divide client-side. There's no math with GROUP BY.
- **Joining secondary tables:** select the needed `useraction.*`, `usererror.*` and `userevent.*` columns non-aggregated `FROM usersession … LIMIT ≤5000`, zip the arrays per session, and time-join client-side (pattern below).

## Fields

Unsure about a field? `SELECT * FROM <table> LIMIT 1`, or `SELECT JSON FROM usersession LIMIT 1` for the whole document including actions, events and errors. **Some JSON keys aren't queryable** (`clientType`, `tenantId`, `partNumber`, `syntheticEvents` give `Unknown field`), so test a field with `SELECT <f> … LIMIT 1` before building on it.

**usersession**
- **Identity:** `userSessionId` (web `<32 letters>-0`, mobile `<internalUserId>_<n>-0`), `userId` (= **the user tag**: identifyUser or a tagging rule; null when untagged; often a real name or email, so treat it as PII), `internalUserId` (Dynatrace's own visitor ID), `userType` (REAL_USER, SYNTHETIC, ROBOT), `applicationType` (WEB_APPLICATION, MOBILE_APPLICATION, CUSTOM_APPLICATION), `newUser`.
- **Shape:** `startTime`, `endTime`, `duration`, `userActionCount`, `bounce`, `endReason` (TIMEOUT, END_EVENT, USER_ACTION_LIMIT).
- **Outcome:** `totalErrorCount` (≈ the sum of JS, request and custom error counts over **all apps'** actions in the session), `hasError`, `hasCrash`, `userExperienceScore` (SATISFIED, TOLERATED, FRUSTRATED), `numberOfRageClicks`, `numberOfRageTaps`, `hasSessionReplay`, `matchingConversionGoalsCount`, `totalLicenseCreditCount`.
- **Client:** `browserFamily`, `browserType` (Desktop Browser, Mobile Browser, Tablet Browser, Other), `browserMajorVersion` ("Chrome 158"), `osFamily`, `osVersion`, `screenWidth`, `screenHeight`, `displayResolution`, `screenOrientation`.
- **Network and geo:** `country`, `region`, `city`, `continent`, `isp`, `ip`, `connectionType`.
  - `ip` can be masked (last octet `.0`) or a proxy or internal address shared by thousands of sessions.
  - `isp` and `city` still resolve per client behind a proxy, so prefer `isp` + `city` over `ip`.
- **Mobile only** (OS *version* exists only here; classic metrics have OS family only, but they do have mobile request and provider timings that USQL lacks): `appVersion`, `crashGroupId` (session-level: one group per session), `device`, `manufacturer` (case varies: "samsung", "Apple"), `carrier` ("-" on Wi-Fi), `networkTechnology` (802.11x, 5G, 4G…), `rootedOrJailbroken`, `reasonForNoSessionReplayMobile`. `connectionType` is WIFI, MOBILE, OFFLINE or LAN.

**useraction**
- **Identity:** `name`, `type` (web: Load, Xhr, Custom; **mobile: always Custom**), `application`, `targetUrl`, `domain`, `startTime`, `endTime`, `keyUserAction`, `isEntryAction`, `isExitAction`, `internalApplicationId`, `internalKeyUserActionId`, `syntheticEvent`.
  - `targetUrl` is the **page** for click, scroll and change actions, not the XHR endpoint. Query params come back `<masked>`, so one action has many URLs.
  - `domain` can be null for a whole app; derive the host from `targetUrl` client-side.
- **Timing:** `duration`, `apdexCategory` (SATISFIED, TOLERATING, FRUSTRATED), `serverTime`, `networkTime`, `frontendTime`, `visuallyCompleteTime`, `speedIndex`, `largestContentfulPaint`, `cumulativeLayoutShift`, `firstInputDelay`, `totalBlockingTime`.
  - XHR durations cap at **180000 ms** (a timeout).
  - Visually complete and speed index exist on about 95% of web Loads but only about 13% of XHRs, so filter `type = "Load"` for paint metrics.
- **W3C navigation timing** (ms offsets from `navigationStart`, which is itself an epoch timestamp): `requestStart`, `responseStart`, `responseEnd`, `documentInteractiveTime` (domInteractive), `domContentLoadedTime`, `domCompleteTime`, `loadEventStart`, `loadEventEnd`.
  - **Not available:** redirect, DNS, connect/TLS, fetchStart, unload.
  - Coverage differs per field (80–98%), so independent medians can come out of order. Add `IS NOT NULL` on all of them for a consistent waterfall.
- **Errors:** `javascriptErrorCount`, `requestErrorCount`, `customErrorCount`. Request errors usually dominate, so report JS and request errors separately.
- **Resources:** `firstPartyResources`, `thirdPartyResources`, `cdnResources`, `*BusyTime`.
- **Mobile actions** only populate `duration`, `apdexCategory`, `requestErrorCount`, `keyUserAction` and `hasCrash`. There are no server, network, paint or W3C timings. Names are agent-generated (`Loading <Activity>`, `Touch on <label>`, `Loading UIWindowScene`) and differ between iOS and Android, so **don't compare durations across OSes**. Auth or login "Loading" actions include the user's typing time.

**userevent:** `type`, `name`, `page`, `pageGroup`, `pageReferrer`, `pageReferrerGroup`, `application`, `domain`, `startTime`.
- Types: web `PageChange`, `RageClick`, `UserTagFromMetaData`; mobile `RageTap`, `UserTag`; custom apps `UserTag`.
- **`page` and `pageGroup` are set only on PageChange.** `pageReferrer` is set on about half. Rage events carry no page.
- `name` is constant per type ("Page change", "Rage click"); for tag events it's the tag value.
- PageChange includes soft navigations, so it ranks pages differently from Load actions.

**usererror:** `type`, `name`, `application`, `domain`, `startTime`, `internalApplicationId`. That's all of it: no stack, URL, page or action link.
- Types: web `Error` (JS only); mobile `Crash` (name = exception class or signal, e.g. `java.lang.IllegalStateException`, `SIGSEGV`); custom apps `Crash` and `Error`. There are no request-error rows.
- **usererror rows are standalone JS errors: errors that happened outside any user action.** One app's rows (17.6k) matched metric `builtin:apps.web.jsErrorsWithoutUa` (23.1k, all user types). The action counters (`javascriptErrorCount`, `requestErrorCount`) are errors **during** actions, matching `jsErrorsDuringUa` and `countOfErrorsDuringUserActions`. So the two sets are disjoint by definition, and **standalone request errors are in neither** (metrics only: `countOfStandaloneErrors{Error type=Request}`).
  - In a 500-session test, 72% of rows fell between actions. Of the rows inside an action, 96% sat in actions with `javascriptErrorCount = 0`. Only 1 of 719 actions with JS errors had a usererror row in its window.
  - Use usererror for "which standalone error messages or crashes", and the action counters for "how many errors during actions". Complete totals need metrics. "Which action threw which error" can't be answered for standalone errors (they have no action), and the messages of during-action errors aren't exposed. Nearest-preceding-action proximity (below) is the only substitute, and it must be labelled as proximity.

**Custom properties:** `stringProperties.<key>`, `longProperties.<key>`, `doubleProperties.<key>`, `dateProperties.<key>`, on sessions or (`useraction.`-prefixed) on actions.
- Discover them with `SELECT KEYS(stringProperties), COUNT(*) FROM usersession GROUP BY KEYS(stringProperties)`: one query per type, and run it again with `useraction.stringProperties`.
- **`KEYS()` only works on property fields**, and **several KEYS() in one SELECT silently return 0 rows**.

Times are epoch ms; durations and timings are ms.

## WHERE

- **Operators:** `=`, `!=`, `<>`, `<`, `>`, `<=`, `>=`, `IS`, `IS NOT`, `IS NULL`, `IS NOT NULL`, `IN (…)`, `NOT IN (…)`, `BETWEEN a AND b`, `NOT … BETWEEN`, `STARTSWITH`, `NOT f STARTSWITH`, `LIKE`, `NOT f LIKE`, with `AND`, `OR` and nested parentheses.
- **The right side must be a constant or a `$variable`.** `duration > serverTime` is rejected.
- No aggregates in `WHERE`: use `FILTER` or `CONDITION`.
- **Prefer `IN` / `NOT IN`** over chains of `OR` / `<>`; it's faster.
- **`LIKE`** is case-sensitive. `%` or `*` matches any run of characters and `?` one character. Escape them as `\%`, `\*`, `\?`, and a backslash as `\\`.
  - A query with **11 or more `LIKE`s that have a leading or inner wildcard** is rejected. Each `FUNNEL` step counts cumulatively.
  - Action names embed the page path, so `LIKE "*pay*"` also matches `/billing-and-payments/`. Anchor the pattern (`"click on*Pay*"`).
- Null strings come back as the string `'null'` in results, but test them with `IS NULL`.
- **Dates:** epoch ms, `"2026-12-01T00:00:00+01:00"`, `"2026-12-01 21:00"`, `"12/01/2026"`, `"01.12.2026 21:00:00"`.
- **Relative time:** `$NOW - DURATION("2h")`, with units `y q M w d h m s`. Window variables: `$TIME_FRAME_START`, `$TIME_FRAME_END`.

## Functions

| Function | Notes |
|---|---|
| `COUNT(*)`, `COUNT(f)`, `COUNT(DISTINCT f)` | `COUNT(f)` skips nulls. `COUNT(DISTINCT)` is approximate, **not scaled under extrapolation**, and refused on very high-cardinality fields (times, durations) |
| `SUM`, `AVG`, `MIN`, `MAX`, `MEDIAN` | numeric or date fields. `AVG` of an always-null field is `NaN` |
| `PERCENTILE(f, n)` | decimals work: `PERCENTILE(duration, 97.5)`. Several per query are fine |
| `TOP(f, n)` | n from 1 to 1000. **f must be a bare column** (`TOP(HOUR(startTime),5)` is rejected). As a list-in-one-cell it needs a GROUP BY on another field; with only aggregates it errors "add GROUP BY f" |
| `YEAR`, `MONTH`, `DAY`, `HOUR`, `MINUTE` | date parts, in the `--tz` zone (raw API: UTC unless `offsetUTC` is set). `HOUR()` returns ints |
| `DATETIME(f [, fmt [, interval]])` | format `yyyy-MM-dd HH:mm` by default; letters `y M d H h m s E`. Buckets: `DATETIME(startTime, "yyyy-MM-dd HH:mm", "1h")`, `"5m"`, `"1d"`, `"week"`, `"month"`. `"HH"` gives zero-padded strings. Also formats aggregates: `DATETIME(MAX(startTime))` |
| `CONDITION(agg, WHERE …)` | an aggregate over a subset; works with COUNT, SUM, AVG, MIN, MAX, MEDIAN and PERCENTILE, inside GROUP BY, and with OR. Scaled under extrapolation, so it's unreliable for rare events |
| `KEYS(<type>Properties)` | property keys only; one KEYS per SELECT |
| `FUNNEL(cond AS "label", …)` | per-step session counts, up to 10 steps, `FROM usersession` only |

- **Arithmetic** (`+ - * / % MOD`) only works **without GROUP BY** ("Math Operations can not be accessed when using GROUP BY"), and **never inside function arguments** (`HOUR(startTime - 18000000)` is a syntax error). Compute rates and offsets client-side, and use `--tz` for time zones.
- **Integer division truncates:** `duration/1000` turns 31809 into 31.
- **`FILTER`** filters aggregated rows (`COUNT(*) FILTER >= 500`), but it applies **after ORDER BY and LIMIT**. `… FILTER >= 500 ORDER BY p95 DESC LIMIT 40` can return 0 rows. For "slowest with minimum volume", order by count with a large LIMIT, then filter and re-sort client-side.

## GROUP BY and ORDER BY

- Every non-aggregated selected column must be grouped. Functions and aliases both work in `GROUP BY` (`GROUP BY KEYS(stringProperties)` too).
- `ORDER BY` takes a column, an alias, or an aggregate in the select list. No math. Raw-row `ORDER BY duration ASC LIMIT 10` works.
- **Top-N on an aggregate is approximate,** and results stop at 1000 groups. Action names are high-cardinality (GUIDs, dates, addresses, account numbers in click labels), so one logical action splits into many rows. Check `COUNT(DISTINCT name)` first.

## FUNNEL

```sql
SELECT FUNNEL(useraction.name = "Loading of page /login" AS "1 Login",
              useraction.name = 'click on "Submit" on page /bill' AS "2 Submit",
              useraction.name = "loading of page /pay-bill" AS "3 Pay page")
FROM usersession WHERE userType = "REAL_USER" AND useraction.application = "MyApp"
```

- **Steps are not ordered.** Each step counts sessions that match it and every step before it, in any order.
- **Steps can cross apps** (sessions span apps). Adding an app filter lowers extrapolation.
- No `*`, `JSON`, `GROUP BY`, `ORDER BY` or `LIMIT`. At most 10 steps.
- **Finding steps:**
  1. List the top actions for the app and its sibling apps.
  2. Draft the funnel.
  3. **Validate each step by dropping it.** If the next step's count jumps, that step isn't on the main path. A "Pay Now" step covered 11% of the sessions that reached payment; the real path was a "Submit" click.
- An XHR step whose name is a raw URL doesn't distinguish GET from POST, so it means "reached", not "completed".
- To see real order, list one session's actions: `SELECT name, startTime FROM useraction WHERE usersession.userSessionId = "<id>" ORDER BY startTime`.

## Patterns

```sql
-- Per-page timing (web): Load actions grouped by name; "page" = "Loading of page <path>"
SELECT name, COUNT(*) AS loads, PERCENTILE(visuallyCompleteTime, 25), MEDIAN(visuallyCompleteTime), PERCENTILE(visuallyCompleteTime, 75), PERCENTILE(visuallyCompleteTime, 95)
FROM useraction WHERE application = "MyApp" AND type = "Load" AND usersession.userType = "REAL_USER" GROUP BY name ORDER BY loads DESC LIMIT 10

-- Browser/OS breakdown with per-app action timings (not FROM usersession — cross-app trap)
SELECT usersession.browserFamily, usersession.osFamily, COUNT(DISTINCT usersession.userSessionId) AS sessions, MEDIAN(visuallyCompleteTime), MEDIAN(duration)
FROM useraction WHERE application = "MyApp" AND usersession.userType = "REAL_USER" GROUP BY usersession.browserFamily, usersession.osFamily ORDER BY sessions DESC LIMIT 5

-- Hour of day in local time (--tz America/New_York)
SELECT HOUR(startTime) AS h, COUNT(*), MEDIAN(visuallyCompleteTime) FROM useraction
WHERE application = "MyApp" AND type = "Load" AND usersession.userType = "REAL_USER" GROUP BY h ORDER BY h

-- Daily gap check before any series or period number (--tz set)
SELECT DATETIME(startTime, "yyyy-MM-dd", "1d") AS d, COUNT(*) FROM useraction WHERE application = "MyApp" GROUP BY d ORDER BY d

-- Segment comparison in one grouped query
SELECT name, CONDITION(COUNT(*), WHERE isExitAction = true) AS exits, COUNT(*) AS n,
  CONDITION(MEDIAN(duration), WHERE isExitAction = true) AS exit_med, CONDITION(MEDIAN(duration), WHERE isExitAction = false) AS other_med
FROM useraction WHERE application = "MyApp" AND usersession.userType = "REAL_USER" GROUP BY name ORDER BY exits DESC LIMIT 10

-- Slowest XHRs with error share: pull by volume, then filter n >= threshold and sort by p95 client-side
SELECT name, COUNT(*) AS n, PERCENTILE(duration, 95) AS p95, CONDITION(COUNT(*), WHERE requestErrorCount > 0 OR javascriptErrorCount > 0) AS with_err
FROM useraction WHERE application = "MyApp" AND type = "Xhr" AND usersession.userType = "REAL_USER" GROUP BY name ORDER BY n DESC LIMIT 1000

-- Sessions at a percentile, with replay: step 1 gets the p95, step 2 lists actions just above it (--links adds replay URLs)
SELECT PERCENTILE(duration, 95) FROM useraction WHERE application = "MyApp" AND name = "<page load>" AND usersession.userType = "REAL_USER"
SELECT usersession.userSessionId, startTime, duration FROM useraction WHERE application = "MyApp" AND name = "<page load>"
  AND usersession.hasSessionReplay = true AND usersession.userType = "REAL_USER" AND duration BETWEEN <p95> AND <p95+1000> ORDER BY duration ASC LIMIT 10

-- Unique tagged users (exact: the IS NOT NULL keeps it at level 1)
SELECT COUNT(DISTINCT userId) FROM usersession WHERE useraction.application = "MyApp" AND userType = "REAL_USER" AND userId IS NOT NULL

-- Bot hunt: data-centre ISPs, few actions, short sessions; then drill by ip/city/os/browser and profile with TOP()
SELECT isp, COUNT(*) AS sessions, COUNT(DISTINCT ip) AS ips, MEDIAN(userActionCount), MEDIAN(duration), TOP(osFamily, 2), TOP(city, 3)
FROM usersession WHERE useraction.application = "MyApp" AND userType = "REAL_USER" GROUP BY isp ORDER BY sessions DESC LIMIT 60
-- bot tells: ~2 actions/~10 s vs humans ~17/~3 min; Linux; stale browserMajorVersion; one screenWidth; flat 24h or one-hour spike by HOUR(startTime)

-- Mobile crashes by version (exact) and crash groups
SELECT name, usersession.appVersion, COUNT(*) FROM usererror WHERE application = "MyMobileApp" AND type = "Crash" AND usersession.userType = "REAL_USER" GROUP BY name, usersession.appVersion ORDER BY COUNT(*) DESC
SELECT crashGroupId, appVersion, COUNT(*) AS sessions, TOP(usererror.name, 2), TOP(osFamily, 2) FROM usersession
WHERE useraction.application = "MyMobileApp" AND userType = "REAL_USER" AND hasCrash = true GROUP BY crashGroupId, appVersion ORDER BY sessions DESC
-- crash rate = crash sessions (above) ÷ sessions per appVersion (separate query), client-side

-- Per-dimension mobile performance = three queries: sessions + userExperienceScore FROM usersession;
-- MEDIAN(duration) + apdex + requestErrorCount FROM useraction GROUP BY usersession.<dim>; crashes with hasCrash = true in WHERE.
-- Query Android and iOS separately (top-N by sessions hides the smaller OS).

-- Property keys with counts, then their values (values aren't normalized)
SELECT KEYS(stringProperties), COUNT(*) FROM usersession GROUP BY KEYS(stringProperties)
SELECT stringProperties.<key>, COUNT(*) FROM usersession WHERE useraction.application = "MyApp" GROUP BY stringProperties.<key>
```

**Secondary-table join (errors or rage clicks → action or page), client-side:**

```sql
SELECT userSessionId, useraction.name, useraction.startTime, useraction.endTime,
       usererror.name, usererror.startTime, userevent.type, userevent.startTime, userevent.page
FROM usersession WHERE usererror.type = "Error" AND useraction.application = "MyApp" AND userType = "REAL_USER" LIMIT 500
```

```python
# per row: zip each table's arrays, then attribute by time
acts = sorted(zip(r["useraction.startTime"], r["useraction.endTime"], r["useraction.name"]))
for name, t in zip(r["usererror.name"], r["usererror.startTime"]):
    prev = [a for a in acts if a[0] <= t]          # nearest preceding action; report gap = t - prev[-1][1]
# rage click → page: last userevent with type == "PageChange" and startTime <= t (worked for 99%)
```

## Errors

| Message | Fix |
|---|---|
| `dtc: USQL error: …` (API: HTTP 404/400 with `error.message`) | the query is invalid; read the message |
| `Two different fields can't be compared` | compare to a constant; for field vs field, select both and compare client-side |
| `The maximum limit for result documents is configured to 5000` | `LIMIT` ≤ 5000; aggregate instead of listing rows |
| `# 1000 rows returned: GROUP BY results cap at 1000` | silent group cap; order by what must be complete, or narrow the filter |
| `Queries should not affect more than 100000 buckets` | fewer grouped fields or date functions, a shorter window, or TOP() |
| `Unknown field: "useraction.name"` (from a secondary table) | query `FROM usersession`, or stay within the table plus `usersession.*` |
| `Unknown field: "browserFamily"` on `FROM useraction` | prefix it: `usersession.browserFamily` |
| `Unknown field` for a key seen in `SELECT JSON` | not every JSON key is queryable (`clientType`, `tenantId`, `partNumber`) |
| `"Math Operations" can not be accessed when using "GROUP BY"` | no arithmetic in grouped queries; compute client-side |
| `Invalid token; found "-"` inside a function | no math in function arguments; for time zones use `--tz` |
| `Invalid token; found a name` | usually `\"` inside a double-quoted string; use a single-quoted USQL string |
| `Invalid token; found "("` in `WHERE` | an aggregate in `WHERE`: move it to `FILTER` or `CONDITION` |
| `The first parameter of function TOP() has to be the name of the column` | `TOP()` takes a bare column |
| `Incomplete query; please add: "GROUP BY f"` | `TOP(f)` next to aggregates needs a GROUP BY on something |
| `KEYS() only supports custom properties` | `KEYS()` works only on `*Properties` fields |
| `Unknown column in ORDER BY` | order by a selected alias or aggregate, without math |
| `TOP only supports values between 1 and 1000` | use a smaller n |
| `maximum number of funnel-steps … is 10` | split the funnel |
| empty result, no error | can be a valid "nothing" or a silent misuse (several KEYS(), FILTER after LIMIT, FUNNEL FROM useraction) |
| HTTP 401/403 | the token lacks `DTAQLAccess`, or it's a personal access token |
