---
name: frontend-memory
description: Use when the user wants Dynatrace Assist to learn, scan, map, profile or document a RUM frontend (web app) and save what it learns as environment memory — "scan this frontend", "build memory for <frontend>", "refresh the frontend memory", "what is this app and what do its pages and user actions do" — covering its views/pages, user actions and the requests behind them, event and session properties, RUM settings gaps, and view/user action naming cleanup. Writes markdown memory to /workspace/public/insights-memory/frontends/<frontend>/.
---

# Frontend memory

Scans one RUM frontend and saves what it is, its pages, its user actions, its properties and its setup gaps as memory files that Assist (the `insights-context` skill) reads before later RUM questions. The scan is built around **user actions**: requests appear only as evidence of what an action does, never as their own inventory.

**Output:** between steps, say only the frontend question, failures, and the final reply. Don't print query results or file contents in the chat.

## Files

Everything goes under `/workspace/public/insights-memory/frontends/`:

| File | Holds |
|---|---|
| `index.md` | one line per scanned frontend (shared by every frontend) |
| `<FRONTEND>/profile.md` | what the app is, who uses it, data caveats, pages, user actions |
| `<FRONTEND>/properties.md` | each event and session property: what it means, values |
| `<FRONTEND>/configuration.md` | settings found, settings missing, naming cleanup |
| `<FRONTEND>/questions.md` | open questions, and answered ones |

`<FRONTEND>` is `frontend.name` exactly as in the data (for example `Outage_Center`). The formats are in `references/memory-format.md`; follow them exactly.

**`write_file` overwrites a file whole.** Other people and other runs edit these files too. So for every file, every time:
1. `read_file` it first. A missing file is fine; any other read error: stop and tell the user, so nothing is overwritten blind.
2. Merge as `references/memory-format.md` "Merge rules" says. Entries with `source: user`, the `## Notes` section and answered questions survive every rerun.
3. Write the whole merged file in one `write_file`. Never write part of a file, a placeholder such as "rest unchanged", or a file you haven't just read.
4. `read_file` it again and check the first heading and the `Last scanned` line are yours.

## Step 1 - Frontend

If the user named the frontend, use it. Otherwise copy the `frontends` query from `references/queries.md` to `/tmp/frontend-memory/frontends.dql` with `write_file`, run

```
dtctl query -f /tmp/frontend-memory/frontends.dql -o json --agent --precision 0
```

and offer the top 6 as a numbered list: name, with "~N page loads (7d)". Stop and wait for the answer. Call it `FRONTEND`.

Then read whatever memory exists: `ls /workspace/public/insights-memory/frontends/<FRONTEND>/` and `read_file` each file. Keep them in mind as `OLD`: answered questions settle what they answer, and `source: user` entries are facts unless the data now contradicts them.

## Step 2 - Sampling

Copy the `probe` query to `/tmp/frontend-memory/probe.dql` and run

```
dtctl query -f /tmp/frontend-memory/probe.dql --set "frontend=<FRONTEND>" --default-sampling-ratio 1000 -o json --agent
```

Read `metadata.scannedBytes` and pick `RATIO` and `HOURS`:

| scannedBytes | RATIO | HOURS |
|---|---|---|
| up to 100,000,000 | 1 (no sampling) | 24 |
| up to 1,000,000,000 | 10 | 24 |
| up to 10,000,000,000 | 100 | 6 |
| more | 1000 | 2 |

## Step 3 - Queries

Run every query in `references/queries.md` from `app-id` to `property-sample`, one at a time. For each, copy its block exactly to `/tmp/frontend-memory/<name>.dql` and run

```
dtctl query -f /tmp/frontend-memory/<name>.dql --set "frontend=<FRONTEND>" -o json --agent --precision 0
```

- `action-requests` also gets `--set "hours=<HOURS>"`.
- Queries marked **Sampled** get `--default-sampling-ratio <RATIO>` too, when RATIO is above 1. Their counts are then estimates: write them rounded, with "~".
- dtctl moves fields that are the same in every row into `result.constant`. Each row is `result.constant` plus its record.
- `ok: false`, or a warning about a scan limit: tell the user which query failed, with the message, and stop.
- `app-id` or `actions` with no rows: the frontend has no data in the last 7 days, usually a mistyped name. Tell the user and stop.

Then, for each property key that `property-sample` shows or that the `capture-properties` setting (Step 4) defines, run the `property-values` query with `--set "property=<key>"` as well, where `<key>` is the full field name (`event_properties.cart.value`). At most 15 keys; skip the rest and say so in `properties.md`.

## Step 4 - Settings

`APP` is `dt.rum.application.entity` from `app-id` (`APPLICATION-…`). For each schema below run

```
dtctl get settings --schema <schema> --scope <APP> -o json --agent
```

and for the last one, `--scope environment`. No objects means nothing is set for this frontend: the defaults apply. A permission error: note the schema as "not readable" and go on.

| Schema | What to look for |
|---|---|
| `builtin:rum.web.enablement` | RUM and Session Replay on? `costAndTrafficControl` below 100 means every count is a sample of sessions: put it in the profile's data caveats. |
| `builtin:rum.web.capture-properties` | Event and session properties captured, and API-reported properties allowed. None set is a gap when actions or pages carry business values (an amount, a product, a plan, a customer type). |
| `builtin:rum.web.request-errors` | Rules that ignore or capture HTTP codes. |
| `builtin:rum.web.custom-errors` | Custom error rules. |
| `builtin:rum.web.frontend-backend-linking` | Whether the frontend's requests link to backend traces. |
| `builtin:rum.web.xhr-exclusion` | XHR requests left out of monitoring. |
| `builtin:rum.web.browser-exclusion`, `builtin:rum.web.ipaddress-exclusion` | Bots, test or internal traffic left out. |
| `builtin:sessionreplay.web.privacy-preferences` | Masking, when Session Replay is on. |
| `builtin:openpipeline.user.events.routing` | Whether a routing entry sends this frontend to a custom pipeline (match on `frontend.name`), where naming fixes could live. |

Also from the data: `overview.signed_in_pct` near 0 means users aren't identified (`dtrum.identifyUser` in the RUM JavaScript API), so per-user analysis isn't possible.

## Step 5 - Understand the frontend

Work it out from the results; most of it can be deduced:
- **Purpose and audience** from the view names, action names, the requests behind them, and `overview` (mobile share, signed in, session length, countries).
- **Pages:** one entry per `view.name` from `views`. Say what each is for. Pages with an `:id:`-style placeholder (for example `/location/:uuid:`) are one page. Typo, bot or probe paths (`/robots.txt`, `/.well-known/…`, malformed paths with a handful of visits) go in one "noise" line, not as pages.
- **User actions:** one entry per meaningful `user_action.name` from `actions`. Say what the user is doing and what it achieves, using `action-requests`: a first-party API request (`POST …/outageSummary`) usually decides. Static files and config reads are not evidence. Actions named after generic elements (`click on span on /`, `click on  on /map`, `click on div …`) can't be told apart by name: group them as one line per page with their share, and note they need better names.
- **Properties:** what each means, from its key, its values and where it is captured (the setting's query selector or attribute).
- **Naming cleanup** from `name-shapes` and `views`: names with IDs, UUIDs, addresses or numbers that split one thing into many names (`click on locationId-5600efb1-… on /status`); names that differ only by case or a trailing slash or dot; generic element names. For each, give the pattern, an example, how many names it splits into, and the fix: a stable custom name on the element in the page markup, or a placeholder rule (an OpenPipeline processor on the `user.events` pipeline for this frontend).

Give everything a `confidence`: `high` when the name and requests speak for themselves, `medium` when inferred, `low` for a guess.

**Open questions.** Anything `low` that matters goes in `questions.md` instead of being guessed: an ambiguous page, an action whose purpose its name and requests don't show, a property whose meaning isn't clear, a setting that may be off on purpose. Each question names the exact `view.name`, `user_action.name` or property key, with an example and its count, and your best guess. Don't ask about noise or about what the rules above already settle. Don't re-ask a question that `OLD` already answered.

## Step 6 - Write

Write the four frontend files and then `index.md`, each with the read, merge, write, check cycle from Files. Use today's date for `Last scanned`, and `7 days, sampling 1:<RATIO>` (or `no sampling`) as the window.

Reply with:
- the folder path, and what the app is, in one line;
- counts: pages, user actions, properties, settings gaps, naming cleanups;
- the open questions, numbered, so the user can answer here. An answer goes into `questions.md` as answered and into the entry it settles, with `source: user`, through the same read, merge, write cycle.
