---
name: what-sessions-do
description: Generate a customer-facing, interactive HTML report of what users do in a Dynatrace RUM frontend — why people come (tasks), how they move between tasks, the kinds of session with example sessions, and the pages and actions inside each task. Use when the user asks what sessions do, why people come to an app, for session types, session behavior, user tasks, or an explorable user-journey report. For area flows or step funnels use the tools plugin's user-journeys. Requires dtctl with user.events read access.
---

# What Sessions Do

Builds one self-contained HTML file that works like an app: an overview, how people move between tasks, kinds of session, a page per task and the method, with page transitions, search (Cmd/Ctrl+K) and links that open a view directly (`#/tasks/2`). Printing it produces the whole report in order. The run is unattended after the inputs below: never stop to ask the user to review the task map.

**Prerequisites:** dtctl with a configured context, and Node.js 20+. Missing dependencies: run `/tools:setup` (or `/setup` if installed standalone) and stop.

## OAuth failure handling

If **any** `dtctl` command in this skill returns an error containing `"token"` and `"not found"` or any other authentication error, notify the user their token has expired, run `dtctl auth login`, wait for the browser OAuth flow to complete, then retry the failed command before continuing.

## Inputs

1. **App name**: picked in Step 1
2. **Time range**: picked in Step 0b (default: yesterday's 12–2 PM Eastern peak window)
3. **Output path**: default `~/Downloads/sessions-<appname>-<date>.html`

## Steps

### Step 0 — Confirm dtctl context

```bash
dtctl config current-context
```

If the command fails or returns empty, tell the user no context is configured — they need to run `dtctl auth login` first.

Otherwise, get the environment URL:
```bash
dtctl config describe-context $(dtctl config current-context) --plain
```

Use `AskUserQuestion` with three options, where the first option names the current context and environment:

- **Continue with \<context-name\>** (`\<environment-url\>`) — proceed as-is
- **Switch context** — list available contexts and pick one
- **Add new context** — authenticate a new environment

**If switching:** run `dtctl config get-contexts --plain`, let the user pick with `AskUserQuestion`, then `dtctl config use-context "CHOSEN_CONTEXT"`.

**If adding:** ask for a context name and the Dynatrace environment URL, then run `dtctl auth login --environment "ENV_URL" --context "CONTEXT_NAME"` and tell the user to complete the browser OAuth flow.

After switch or add, confirm the active context with `dtctl config current-context` before continuing.

### Step 0b — Pick a closed historical window

Use `AskUserQuestion`:

> "What completed time window should we analyze?"

Options:
- `2-hour peak window yesterday` (default) — 12:00–14:00 Eastern
- `24-hour window yesterday` — the previous completed Eastern calendar day
- `7-day window ending yesterday` — the seven completed Eastern calendar days ending yesterday

Pass `--timezone "America/New_York"` to every `dtctl query` command so calendar-aligned expressions use Eastern time:

- 2-hour peak window yesterday → `TF_FROM=-1d@d+12h`, `TF_TO=-1d@d+14h`
- 24-hour window yesterday → `TF_FROM=-1d@d`, `TF_TO=@d`
- 7-day window ending yesterday → `TF_FROM=-7d@d`, `TF_TO=@d`

Also set `TIME_RANGE_LABEL` to the concrete window in plain words, e.g. `Nov 11, 2026 12:00–14:00 ET` or `Nov 4–10, 2026 ET`. It is printed on the report.

Use `from: TF_FROM, to: TF_TO` in all subsequent queries. Only sessions whose `start_time` and `end_time` both fall inside these bounds are used, so active and boundary-crossing sessions are excluded.

### Step 1 — Pick a frontend

`frontend.name` is an array on `user.sessions`, so expand it before grouping:

```bash
dtctl query "fetch user.sessions, from: TF_FROM, to: TF_TO | filter start_time >= TF_FROM and end_time <= TF_TO | expand frontend.name | filterOut isNull(frontend.name) | summarize sessions=count(), by: {frontend.name} | sort sessions desc" --timezone "America/New_York" -o json --plain
```

Show the first 10 results with session counts. Use `AskUserQuestion` with those 10 as options plus a **"Show more"** option, which shows the next 10 the same way. Repeat until the user picks an app. Set `APP_NAME`.

### Step 2 — Fetch timestamped paths by session

Escape any double quotes in the app name with `\"`. The result has one record per session: `session_id` and an unordered `views` array of `{view.name, timestamp, type, instance}` records. `instance` is `view.instance_id`, which joins each view to its actions and active time.

Paths are built from **navigation user actions**: `hard_navigation` (full page load) and `soft_navigation` (SPA route change). Each step is labelled with `page`, the `view.name` the user landed on, falling back to `page.name` when it is null. On a soft navigation `page.name` stays on the document that loaded the app (often `/` for every route), so it is never the label.

The click that triggered a navigation (`user_action.name`) and query parameters are not used: the page the user landed on decides.

`--no-agent` is required: in agent mode dtctl spills large results to a side file, clips long strings and can restructure the JSON.

```bash
dtctl query "fetch user.events, from: TF_FROM, to: TF_TO | filter frontend.name == \"<APP_NAME>\" | filter in(user_action.type, array(\"hard_navigation\", \"soft_navigation\")) | filter dt.rum.session.id in [fetch user.sessions, from: TF_FROM, to: TF_TO | filter in(frontend.name, \"<APP_NAME>\") | filter start_time >= TF_FROM and end_time <= TF_TO | fields dt.rum.session.id] | fieldsAdd page = coalesce(view.name, page.name) | fields dt.rum.session.id, start_time, page, user_action.type, view.instance_id | fieldsAdd view_time = record(view.name = page, timestamp = start_time, type = user_action.type, instance = view.instance_id) | summarize views = collectArray(view_time), by: {session_id = dt.rum.session.id}" --timezone "America/New_York" -o json --plain --no-agent --max-result-records 50000 > /tmp/uj_sessions.json
```

`collectArray` order is not guaranteed, so the builder sorts each session's views by timestamp. `--max-result-records 50000` caps session rows. If the cap is hit, the report shows a partial-sample warning; on a high-traffic app, rerun with a shorter window (for example one peak hour) rather than reporting on a partial sample.

### Step 2b — Fetch session facts and engagement

Session length and end reason, used for session lengths and to drop synthetic-monitor sessions:

```bash
dtctl query "fetch user.sessions, from: TF_FROM, to: TF_TO | filter in(frontend.name, \"<APP_NAME>\") | filter start_time >= TF_FROM and end_time <= TF_TO | fields session_id = dt.rum.session.id, duration, errors = error.count, interactions = user_interaction_count, end_reason" --timezone "America/New_York" -o json --plain --no-agent --max-result-records 100000 > /tmp/uj_session_info.json
```

`error.count` counts every error type, including failed requests and CSP violations users never see, so the report does not show it.

Then fetch what people did on each view: its `same_view` user actions (clicks and other input that didn't load a new page) with their `user_action.name`, the first-party requests each action fired, and each view's foreground time from its view summary. The result is aggregated to one record per session:

```bash
dtctl query "fetch user.events, from: TF_FROM, to: TF_TO | filter frontend.name == \"<APP_NAME>\" | filter dt.rum.session.id in [fetch user.sessions, from: TF_FROM, to: TF_TO | filter in(frontend.name, \"<APP_NAME>\") | filter start_time >= TF_FROM and end_time <= TF_TO | fields dt.rum.session.id] | filter user_action.type == \"same_view\" or (characteristics.has_request and url.provider == \"first_party\" and isNotNull(user_action.instance_id)) or characteristics.has_view_summary | fieldsAdd key = if(characteristics.has_view_summary, concat(\"v:\", view.instance_id), else: user_action.instance_id) | summarize acts = countIf(user_action.type == \"same_view\"), sums = countIf(characteristics.has_view_summary), view = takeAny(view.instance_id), ts = min(start_time), fg = max(view.foreground_time), reqs = collectDistinct(if(characteristics.has_request, concat(http.request.method, \" \", url.path))), name = takeAny(if(user_action.type == \"same_view\", user_action.name)), by: {session_id = dt.rum.session.id, key} | filter acts > 0 or sums > 0 | fieldsAdd e = if(acts > 0, record(view = view, ts = ts, reqs = reqs, name = name), else: record(view = view, fg = fg)) | summarize events = collectArray(e), by: {session_id}" --timezone "America/New_York" -o json --plain --no-agent --max-result-records 50000 > /tmp/uj_engagement.json
```

Actions are judged by their first-party requests. `user_action.name` is generated from the clicked element ("click on span on /…") and only names an action that fired no request to the app. Third-party requests are left out by `url.provider == "first_party"`. If the query fails or returns no records, build without `--engagement`: every task visit then counts.

### Step 2c — Map pages to tasks

Replace `SKILL_ROOT` with the absolute path to this skill's directory (the folder containing `scripts/`, `assets/` and `references/`). Read `references/task-mapping.md` in full before writing anything. It holds every judgement for this step. Make the calls yourself; do not ask the user.

```bash
rm -f /tmp/uj_tasks.json
node SKILL_ROOT/scripts/build-sessions.mjs --records /tmp/uj_sessions.json --engagement /tmp/uj_engagement.json --preview
```

The preview prints the top 120 pages by share of page views and the parents with 5+ child pages. With `--engagement` it also prints, per page, the share of views with an action, the share under 10 s of active time, the median active time and the requests its actions fired, then the 80 busiest request signatures and the 60 most common `user_action.name` values of actions that fired no request to the app.

**App profile:** if the app-map skill has mapped this frontend, `$HOME/.dt-reports/app-profiles/<slug>.md` exists (slug: lowercase `APP_NAME`, every run of characters outside `[a-z0-9.]` replaced by one `-`). Copy the JSON block at its end to `/tmp/uj_tasks.json` and pass `--map /tmp/uj_tasks.json` from the first preview on: the steps below then check and extend it rather than start from scratch. Keep every rule marked `"source": "user"` as it is: the user confirmed it.

Then:

1. Write `/tmp/uj_tasks.json` with `merge` rules for content instances, then rerun `--preview --map /tmp/uj_tasks.json` until the parent list shows only functional sections.
2. Add the `tasks` rules (and `restart` for a workflow app).
3. Add the `actions` rules: name the requests that do the user's work, mark the noise, and give a rule a `task` when its request belongs to one task wherever it fires. Then add `element` rules for the action names that point to a task; leave generic ones (`click on span on /`) without a rule, so they are ignored. Rerun `--preview --map /tmp/uj_tasks.json` until the busiest signatures are all `[named]` or `[noise]`.
4. Run the audit and read every session it prints:
   ```bash
   node SKILL_ROOT/scripts/build-sessions.mjs --records /tmp/uj_sessions.json --sessions /tmp/uj_session_info.json --engagement /tmp/uj_engagement.json --map /tmp/uj_tasks.json --audit 20
   ```
   The audit also prints one example of each type the random sample missed. Read those too. Fix the map and rerun until at least 17 of 20 random sessions match their type and unmapped pages are under 2% of page views. Write `AUDIT_NOTE` as the reference file describes.

### Step 2d — Generate the HTML file

```bash
node SKILL_ROOT/scripts/build-sessions.mjs \
  --records /tmp/uj_sessions.json \
  --sessions /tmp/uj_session_info.json \
  --engagement /tmp/uj_engagement.json \
  --map /tmp/uj_tasks.json \
  --app "APP_NAME" \
  --time-range "TIME_RANGE_LABEL" \
  --audit-note "AUDIT_NOTE" \
  --out OUTPUT_PATH
```

The script downloads and caches d3 to `/tmp/brandon-insights-d3/` on first run. The report's How this was done section prints the merge rules, the task map, the rule for when a task counts and the action map, so readers can see how pages and actions were grouped.

### Step 3 — Report

Use the builder's JSON summary. Do not compute these numbers yourself. Tell the user:
- Path to the generated HTML file (`out`)
- Sessions included (`sessions`), synthetic sessions excluded (`synthetic`), and attempts (`units`) if it is a workflow app (`workflow`)
- The biggest session types (`top`) and how many types cover 80% (`categoriesCovering80` of `categories`)
- The tasks you defined, the merges (`merges`), and unmapped page views (`unmappedPageViews`, %)
- The actions you named and marked as noise, the share of task visits that only passed through (`visitsPassedThrough`, %), and the busiest requests no rule names (`unmatchedRequests`)
- What the audit found and what you changed after it
- Time range used, and whether the result was capped (`capped`)
