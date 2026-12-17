---
name: monthly-deck
description: Use when the user wants a customer-facing monthly review of a Dynatrace RUM web frontend as a slide deck in Dynatrace Pages — "monthly deck", "monthly review", "monthly RUM review", "last month's performance", "monthly slides in Pages" — covering daily traffic, Core Web Vitals, top pages and top errors for the last full calendar month.
---

# Dynatrace RUM Monthly Deck

An 8-slide Pages presentation of a frontend's last full calendar month: title, executive summary, traffic, Core Web Vitals, top pages, error trends, top errors, and method. The engine runs the Grail queries and builds the deck; you write the findings into fixed slots. The layout is fixed, so every run produces the same deck structure.

## How every step runs

Each step is one dtctl command that runs the engine in the Dynatrace function runtime:

```
dtctl exec function -f /resources/documents/skills/monthly-deck/references/run.md --payload '<JSON>'
```

- The engine is this skill's `references/run.md` and `references/part-*.md`. They are code, not documents: never read, open, summarise or quote them. Only pass the path of `run.md` to `-f`.
- `<JSON>` is one JSON object on one line, with a `"step"`. Wrap it in single quotes and write every `'` inside it as `'`, so the payload never holds a single quote.
- The publish step carries the findings, so its JSON goes in a file instead: write it with `write_file` to `/tmp/monthly-deck-publish.json`, then use `--data /tmp/monthly-deck-publish.json` in place of `--payload '<JSON>'`.
- dtctl answers `{"ok":…,"result":{"result":"<the engine's answer>","logs":…}}`. Read `result.result`. Ignore `logs`, where the runtime notes on every call that `new Function` is deprecated. An answer starting `Exit <N>:` is a failure with code N; the steps below say what each code means.
- The engine runs on this tenant: the RUM data is this tenant's, and the Page is created here. It keeps each deck's data in a private document (type `monthly-deck-work`), so steps pass a `name`, never data.

**Output:** between steps, say only the lines the engine returns for the user, errors, and the questions below. The deck carries the analysis.

## Step 0 - Check

Run `{"step":"ping"}`. It answers `monthly-deck engine {{ENGINE_VERSION}} on <environment>`.
- dtctl can't read the file, `Exit 2:`, or another engine version: the skill's upload is incomplete or mixed. Tell the user to upload monthly-deck.zip again in Knowledge Base, and stop.
- Any other error (permissions, function runtime unavailable): show it and stop.

## Step 1 - Frontend

If the user named the frontend, use it. Otherwise run `{"step":"frontends"}` and ask:
- It answers one line per frontend, `<page_loads>` TAB `<frontend.name>`, busiest first.
- Offer the top 4 as a numbered list: name, with "~N page loads (7d)". The user may also type any other name.

Then stop and wait for the answer.

## Step 2 - Queries

`{"step":"queries","frontend":"<FRONTEND>"}`

It runs the 10 queries over the last full calendar month (UTC) and answers one line per query, `<query>: N rows`, plus `(sampled 1:N)` when a raw-event query was sampled to stay under a 100 GB scan. The last line is `Name: <NAME>`; every later step passes `"name":"<NAME>"`.

- **`Exit 5:`** some queries are still running after 90 s. Run the same step again, unchanged; it picks up where it stopped. Repeat until it answers without `Exit 5:`.
- **`Exit 4:`** the frontend has no data for the month, usually because the name is mistyped. Tell the user and stop.
- **`Exit 1:`** show the `FAILED` lines and stop. `FAILED PARTIAL result` means Grail's scan limit was still hit.

## Step 3 - Findings

Run `{"step":"tables","name":"<NAME>"}`. It answers the tables the findings are written from.

Follow `references/findings-prompt.md` to write the findings markdown: four sections (`## Traffic`, `## Core Web Vitals`, `## Top Pages`, `## Errors`), each a `Headline:` line and 1–3 bullets.

## Step 4 - Publish

Write `{"step":"publish","name":"<NAME>","findings":"<the findings markdown as a JSON string>"}` to `/tmp/monthly-deck-publish.json` and run the engine with `--data /tmp/monthly-deck-publish.json`.

The engine checks the findings against the slots, builds the deck and creates the Page.
- **`Exit 3:`** the findings break a slot rule, and every problem is listed (a missing headline, a section over its word cap). Fix exactly those, keeping the analysis, and publish again.
- **Success:** it answers `created: <url>` or `updated: <url>`, then `Page: <page name>`. Reply with:
  - the page name and the link;
  - "8 slides: arrow keys or the on-screen buttons move between them, and O opens the overview";
  - "The page is private to you until you share it in Pages."
- **Any other failure:** show it, say the data is kept under `<NAME>`, and stop.

## Changes after publishing

If the user asks for edits (wording, a finding), change the findings and run Step 4 again with `"note":"Before: <what changed>"` (at most 128 characters) in the payload.

The same Page is updated, and the previous version is kept as a snapshot. A later `queries` step for the same frontend and month refreshes the data and still updates that Page.
