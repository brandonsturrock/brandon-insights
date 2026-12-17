---
name: app-map
description: Use when the user wants a Dynatrace RUM frontend mapped out before analysing it — "map this app", "what does this app do", "what are its pages and sections", "app profile", "classify the pages and actions", "what tasks can users do here" — or wants the task map that what-sessions-do uses checked with them first. Writes a local markdown profile. Requires dtctl with user.events read access.
---

# App map

Maps one frontend: what the app is for, its tasks, what each page and action is for, and what is ignored. Unlike what-sessions-do, this skill asks the user about what the data can't settle. The output is a markdown profile, `~/.dt-reports/app-profiles/<slug>.md`, whose JSON block is a what-sessions-do task map: what-sessions-do starts from it on its next run for this frontend.

`WSD` below is the absolute path of the sibling skill `../what-sessions-do` (next to this skill's folder). `SKILL_ROOT` is this skill's folder.

**Prerequisites:** dtctl with a configured context, and Node.js 20+. Missing dependencies: run `/tools:setup` (or `/setup` if installed standalone) and stop.

## Step 0 — Context, window and frontend

Follow `WSD/SKILL.md` "OAuth failure handling", then Step 0, Step 0b and Step 1, with one change: in Step 0b, offer `24-hour window yesterday` first, as the default. A mapping needs the rarer pages more than a busy peak. Set `APP_NAME`, `TF_FROM`, `TF_TO` and `TIME_RANGE_LABEL` as those steps say, and `SLUG`: lowercase `APP_NAME` with every run of characters outside `[a-z0-9.]` replaced by one `-`, trimmed of `-`.

## Step 1 — Data

Run the three queries of `WSD/SKILL.md` Step 2 and Step 2b exactly as written there. They write `/tmp/uj_sessions.json`, `/tmp/uj_session_info.json` and `/tmp/uj_engagement.json`.

Then two queries for what the profile says about the app (`--timezone "America/New_York"`, escaped `APP_NAME` as in Step 2):

```bash
dtctl query "fetch user.sessions, from: TF_FROM, to: TF_TO | filter in(frontend.name, \"<APP_NAME>\") | summarize sessions = count(), browsers = countDistinct(dt.rum.instance.id), signedIn = countIf(isNotNull(dt.rum.user_tag)), mobile = countIf(device.type == \"mobile\"), medianDuration = percentile(duration, 50), medianInteractions = percentile(user_interaction_count, 50)" --timezone "America/New_York" -o json --plain --no-agent
dtctl query "fetch user.events, from: TF_FROM, to: TF_TO | filter frontend.name == \"<APP_NAME>\" | filter characteristics.has_request and url.provider != \"first_party\" and isNotNull(user_action.instance_id) | summarize requests = count(), by: {url.domain} | sort requests desc | limit 15" --timezone "America/New_York" -o json --plain --no-agent
```

`medianDuration` is in nanoseconds. The second query lists the third-party services the app's actions call. Most are analytics, ads or session replay, which are never evidence. Note any that could be the user's actual work (payments, maps, sign-in, an embedded app) for Step 3.

## Step 2 — Draft the map

Read `WSD/references/task-mapping.md` in full. It holds every classification rule: page kinds, how fine to cut tasks, and the evidence order for actions. Then preview:

```bash
node WSD/scripts/build-sessions.mjs --records /tmp/uj_sessions.json --engagement /tmp/uj_engagement.json --preview
```

Write the map to `/tmp/am_<SLUG>.json` and rerun the preview with `--map /tmp/am_<SLUG>.json` until the busiest pages, requests and action names all land where a reader would expect, as task-mapping.md describes. Generic action names stay without a rule and are ignored. Leave out `restart` unless the app is a workflow app.

Besides the rules task-mapping.md defines, the map carries what the profile shows:

```json
{
  "about": {
    "purpose": "One or two sentences: what the app is and what people use it for.",
    "audience": "Who uses it, from the Step 1 numbers: signed in or anonymous, mobile share, how long sessions last.",
    "notes": ["Facts worth knowing, such as traffic that follows outages."],
    "tasks": { "Report an outage": "Telling the utility their power is out" }
  },
  "tasks": [{ "name": "Report an outage", "kind": "task", "match": "^/report-outage$", "purpose": "Outage report form", "confidence": "high", "source": "data" }],
  "actions": [{ "name": "Submit an outage report", "match": "^POST /api/outageSummary$", "task": "Report an outage", "purpose": "Sends the report", "confidence": "high", "source": "data" }],
  "questions": []
}
```

- `purpose` on every rule: what the page or action is for, in plain words.
- `confidence`: `high` when the page or request speaks for itself, `medium` when inferred from names and context, `low` for a guess.
- `source`: `data` for your call, `user` once the user confirmed or corrected it.

## Step 3 — Ask the user

Collect what the data can't settle:
- rules with `low` confidence, and pages with long time on page but almost no actions (often an embedded third-party app that RUM can't see into),
- shared requests: only when the preview's away/then numbers leave it open (task-mapping.md section 4), for example a request with away near 10% or then near 50%, or one you can't tell is a read or a write
- tasks whose split or merge is unclear,
- third-party services from Step 1 that could be the user's work.

Ask with `AskUserQuestion`, up to 4 questions per call, your recommendation first. Each question names the page, request or action it is about, with an example and its count. Don't ask about anything task-mapping.md already decides, such as ignoring analytics or icon loads. Apply each answer to the map with `"source": "user"`. Put what is still open in `questions`.

## Step 4 — Write the profile

```bash
node SKILL_ROOT/scripts/render-profile.mjs --records /tmp/uj_sessions.json --engagement /tmp/uj_engagement.json --map /tmp/am_<SLUG>.json --app "<APP_NAME>" --time-range "<TIME_RANGE_LABEL>"
```

It writes `~/.dt-reports/app-profiles/<SLUG>.md` (or `--out <path>`) with the tasks, pages and actions and their counts, what was ignored, the open questions, and the map as a JSON block. The counts come from the same classification what-sessions-do uses, so never compute them yourself.

Reply with the path, the tasks, what the user confirmed, what is still open, and the share of actions ignored.
