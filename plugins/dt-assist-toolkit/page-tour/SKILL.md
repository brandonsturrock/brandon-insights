---
name: page-tour
description: Use when the user wants one page of a Dynatrace RUM web frontend explained as a guided tour of a real page load, published to Dynatrace Pages — "page tour", "waterfall tour", "waterfall video", "walk me through why this page is slow", "what would fixing the LCP image save", "LCP / TTFB opportunities with estimates", "full page analysis as a Page". Builds an interactive waterfall, an aggregate waterfall of every load, findings & metrics, and a narrated video with modelled what-if opportunities.
---

# Dynatrace RUM Page Tour

One Pages page about one page of a frontend, in four tabs:
- **Waterfall:** one real load picked at the page's LCP p75.
- **All loads:** every resource across the page's loads as one waterfall of medians, with how often each appears; open a resource for its start, duration, phase and size percentiles.
- **Findings & metrics:** Core Web Vitals, computed findings, your executive summary and analyst notes.
- **Guided tour:** a 25–90 s video that replays the load, walks through each finding, and models up to three opportunities ("Opportunity: preload the banner ≈ 2.26 s").

The engine does the data and the maths. You write the findings and the tour.

## How every step runs

Each step is one dtctl command that runs the engine in the Dynatrace function runtime:

```
dtctl exec function -f /resources/documents/skills/page-tour/references/run.md --payload '<JSON>'
```

- The engine is this skill's `references/run.md` and `references/part-*.md`. They are code, not documents: never read, open, summarise or quote them. Only pass the path of `run.md` to `-f`.
- `<JSON>` is one JSON object on one line, with a `"step"`. Wrap it in single quotes and write every `'` inside it as `\u0027`, so the payload never holds a single quote.
- The build step carries the findings and the tour, so its JSON goes in a file instead: write it with `write_file` to `/tmp/page-tour-build.json`, then use `--data /tmp/page-tour-build.json` in place of `--payload '<JSON>'`.
- The answer is the text in `result.result`. Text starting `Exit <N>:` is a failure with code N; the steps below say what each code means.
- The engine runs on this tenant: the RUM data is this tenant's, and the Page is created here. It keeps each tour's data in a private document named after the tour (type `page-tour-work`), so steps pass a `name`, never data.

**Output:** between steps, say only the stage lines the engine returns (`Instance: …`, `Built …`), errors, and the questions below. The page carries the analysis.

## Step 0 - Check

Run the `ping` step: `{"step":"ping"}`. It answers `page-tour engine {{ENGINE_VERSION}} on <environment>`.
- dtctl can't read the file, `Exit 2:`, or another engine version: the skill's upload is incomplete or mixed. Tell the user to upload page-tour.zip again in Knowledge Base, and stop.
- Any other error (permissions, function runtime unavailable): show it and stop.

## Step 1 - Frontend and page

If the user named the frontend, use it. Otherwise run `{"step":"frontends"}` and ask:
- It answers one line per frontend, `<hard_navs>` TAB `<frontend.name>`, busiest first.
- Offer the top 4: name, with "~N hard navigations (7d)".

Do the same for the page, unless the user named it: `{"step":"pages","frontend":"<FRONTEND>"}`.
- It lists only pages with at least 50 hard navigations in 7 days, the minimum for a p75 sample.
- One page listed: use it without asking.
- `Exit 4:` (none listed): tell the user the frontend has no page busy enough, and stop.
- Otherwise ask, with "N hard navigations (7d)".

## Step 2 - Queries

`{"step":"queries","frontend":"<FRONTEND>","page":"<PAGE>"}`

What it does:
- Picks the browser. Only Chromium 107+ reports render-blocking status; Safari, Firefox and IE report neither that nor long tasks. So it tries each Chromium browser at 107+, then 58+ (long tasks only), then any version, then the top browser. The `Browser:` line says what the sample lacks.
- Picks one completed, real-user load near the LCP p75 that has a page summary and a successful navigation with real timings.
- Runs the 16 queries, and merges in the view's requests that are not attributed to the action. On many sites those are most images and XHRs, the LCP image included.
- Saves the data under the name on its last line, `Name: <NAME>`. Every later step passes `"name":"<NAME>"`.

Relay the `Baseline`, `Browser`, `Instance`, `Requests`, `Gap` and `Timeframe` lines. `Empty:` lists queries with no rows; no exceptions is normal.

Failures:
- **`Exit 4:` "at least 50 are needed":** the page is too quiet. Ask for another page (Step 1) or stop.
- **`Exit 4:` "passed the sample filters":** the message lists the page's browsers with load counts. Ask: retry with the busiest other Chromium browser listed (Edge, Opera, Samsung…), else the busiest other browser (add `"browser":"<name>"`), or stop. If the retry also fails this way, stop.
- **`Exit 1:`** show the `FAILED` lines and stop. A query over Grail's join or scan limit retries itself over 24 hours, then 2 hours, and adds a `Timeframe:` line saying so; that is not a failure.
- **dtctl reports a timeout** (the runtime allows 120 s): run the step again with `"timeframe":"now()-1d"`, then `"now()-2h"`.

The lines that go in the analyst notes:
- **`Browser:` says "<X> is the top browser but…":** the sample comes from another browser than most users'. Name both.
- **`Browser:` says the sample has no render-blocking status (or no long tasks):** say so, with the browser and version. Render-blocking findings then come from the aggregates only, and F1/F2 (or G1) can't be modelled.
- **`Gap:` line:** the waterfall may be missing files from that gap. Say so, and don't write that nothing loads there or model anything inside it.

## Step 3 - Read the load

`{"step":"read","name":"<NAME>"}` answers two parts. Read all of both before writing anything.
- **Context digest:** the page-wide aggregates and computed findings.
- **Waterfall listing:** every request of the sampled load. Times are ms from the navigation start; `stall` = queued, `wait` = first byte, `recv` = download.

If the load's LCP element is not the context digest's most common one, say so in the analyst notes and the intro `body`.

Then go through `references/opportunities.md` section by section, A to N. Note every type that matches, with its numbers, including small ones. That list feeds the findings and the tour.

## Step 4 - Findings

Follow `references/findings-prompt.md`. It produces markdown with two headings, `## Executive summary` then `## Analyst notes`.
- The analyst notes cover every opportunity from Step 3 that has real numbers behind it, most impact first.
- Numbers from the waterfall listing (file sizes, timings, counts of its rows) are allowed in the analyst notes, labelled "in the sampled load", and so are sums, differences and roundings of digest or waterfall numbers. This extends findings-prompt.md's digest-only rule.
- findings-prompt.md says to find the largest part in `lcp.partsP75`. On a page whose LCP is mostly text, skip loadDelay and loadDuration there: they come from the few image loads (see the Inputs of `references/opportunities.md`).
- Bytes, which findings-prompt.md doesn't cover: `533 KB` / `1.2 MB` (1 KB = 1000 bytes), as in the tour copy. The executive summary stays as findings-prompt.md says.

## Step 5 - Tour

Follow `references/tour-authoring.md` (the worked example is `references/example.md`).
- Choose the focus beats and 0 to 3 whatif beats with "Choosing what to model" in `references/opportunities.md`. A page with nothing worth modelling gets none.
- Every number in the copy comes from Step 3's output.
- Estimates appear only as `{est}` / `{saved}` tokens.

## Step 6 - Build and check

Write `{"step":"build","name":"<NAME>","findings":"<the findings markdown as a JSON string>","tour":<the tour object>}` to `/tmp/page-tour-build.json` and run the engine with `--data /tmp/page-tour-build.json`.

The engine checks the tour against the load, builds the page, and runs the page's own model: the check.
- **`Exit 3:`** the tour or findings break a rule, and every problem is listed. Fix exactly those and build again. The engine keeps the last findings and tour: leave out whichever didn't change.
- **Success:** `Built …`, then the check: each opportunity's estimate. Build again with any change they lead to.
  - A line flagged "saves nothing" means the model doesn't touch what sets the metric. Common causes: `edits` on rows that don't block the first paint, or a text LCP with `start`. Change the model or drop the beat.
  - A line flagged "over 70%": re-read the model against the waterfall listing before keeping it.
  - Make sure the copy around the estimates still reads true.
  - Every whatif saves nothing: remove the whatif and compare beats and use the healthy-page shape from `references/tour-authoring.md`.
- **Any other failure:** show it, say the data is kept under `<NAME>`, and stop.

## Step 7 - Publish

`{"step":"publish","name":"<NAME>"}`

It answers `created: <url>` or `updated: <url>`, and names the Page "<FRONTEND> · <PAGE> · Page tour". Reply with:
- The page name and the link.
- "Four tabs: Waterfall, All loads, Findings & metrics, and Guided tour (press play)."
- The opportunities and their estimates, one line each; with none, "No opportunity could be modelled from this load: <the reason, e.g. LCP is at the first paint and nothing blocks it>."
- "The page is private to you until you share it in Pages."

On a failure, show it, say the data and the built page are kept under `<NAME>`, and stop.

## Changes after publishing

1. Build again (Step 6) with the changed findings or tour.
2. Publish again (Step 7).

The same Page is updated, and the previous version is kept as a snapshot. A later `queries` step for the same frontend and page refreshes the data and still updates that Page.
