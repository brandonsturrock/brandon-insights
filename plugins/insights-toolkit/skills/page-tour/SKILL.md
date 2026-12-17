---
name: page-tour
description: Use when the user wants one page of a Dynatrace RUM web frontend explained as a guided tour of a real page load, published to Dynatrace Pages — "page tour", "waterfall tour", "waterfall video", "walk me through why this page is slow", "what would fixing the LCP image save", "LCP / TTFB opportunities with estimates", "full page analysis as a Page". Builds an interactive waterfall, an aggregate waterfall of every load, findings & metrics, and a narrated video with modelled what-if opportunities. For the PDF report use the tools plugin's full-page-analysis.
---

# Dynatrace RUM Page Tour

One Pages page about one page of a frontend, in four tabs:
- **Waterfall:** one real load picked at the page's LCP p75.
- **All loads:** every resource across the page's loads as one waterfall of medians, with how often each appears; open a resource for its start, duration, phase and size percentiles.
- **Findings & metrics:** Core Web Vitals, computed findings, your executive summary and analyst notes.
- **Guided tour:** a 25–90 s video that replays the load, walks through each finding, and models up to three opportunities ("Opportunity: preload the banner ≈ 2.26 s").

The scripts do the data and the maths. You write `findings.md` and `tour.json`.

**Shell:** every command is bash. On Windows it runs in Claude Code's Git Bash; never translate to PowerShell (if the shell is PowerShell, Step 0 stops the run). Shell state does not persist between Bash calls, so substitute literal values for `$CONTEXT`, `$PUBLISH`, `$WORK`, `$NAME` and `<SKILL_BASE_DIR>` in every command (`$HOME` stays as is). Write `<SKILL_BASE_DIR>` (this skill's base directory) with forward slashes (`C:/Users/...` on Windows) and quote the whole script path if it contains spaces.

**Hosts:** Claude Code, or any Claude agent with bash, Node.js 20+ (built-in modules only, no npm) and dtctl. No browser is needed. Dynatrace Assist has no shell: it gets its own edition (`node scripts/pack-assist.mjs`). Where a step says `AskUserQuestion` and the host has no such tool, ask in plain text with the same options.

**Terminal output:** between steps, say only the stage lines the scripts print (`Instance: …`, `Wrote …`), errors, and the questions below. The page carries the analysis.

## Step 0 - Precheck

One Bash call:

```bash
uname -s && dtctl config current-context && node --version
```

- Fails with `uname` not recognized, or a `&&` parse error: Claude is running PowerShell (Windows without Git Bash). Tell the user to run `/tools:setup` (or `/setup` if they installed the skills on their own), which installs Git for Windows. Then they must close this terminal window and open a new one before starting Claude Code again (desktop app: quit it fully and reopen; VS Code: close all windows). Stop.
- Any other failure: dtctl, a dtctl context or Node.js 20+ is missing. In Claude Code, tell the user to run `/tools:setup` (or `/setup`); elsewhere, say which one is missing. Stop.

## Context

Run `dtctl config get-contexts`. It prints JSON: each entry's `Name` is a context, and `Current` is `*` on the active one.
- One context: use it for both, no question.
- Several contexts: one `AskUserQuestion` with two questions.
  - **Data** sets `CONTEXT`: the tenant whose RUM data the page shows.
  - **Publish** sets `PUBLISH`: the tenant the Page is created on. Its first option is "Same as data (Recommended)".
  - Each question lists up to 4 contexts, the current one first and labelled "(current)". The user can type any other name through "Other".

Pass `--context "$CONTEXT"` to the query commands and `--context "$PUBLISH"` to the push. Never change dtctl's active context; which one is active doesn't matter.

## Step 1 - Frontend and page

If the user named the frontend, use it. Otherwise run:

```bash
node <SKILL_BASE_DIR>/scripts/run-queries.mjs --list-frontends --context "$CONTEXT"
```

Then ask with `AskUserQuestion`:
- The command prints `<hard_navs>` TAB `<frontend.name>`, busiest first.
- Offer the top 4: label = name, description = "~N hard navigations (7d)".

Do the same for the page, unless the user named it:

```bash
node <SKILL_BASE_DIR>/scripts/run-queries.mjs --list-pages --frontend '<FRONTEND>' --context "$CONTEXT"
```

- It lists only pages with at least 50 hard navigations in 7 days, the minimum for a p75 sample.
- One page listed: use it without asking.
- Exit 4 (none listed): tell the user the frontend has no page busy enough, and stop.
- Otherwise ask, with the description "N hard navigations (7d)".

Set the names:
- `FRONTEND` and `PAGE`. Single-quote them in commands and write a literal `'` as `'\''`.
- `SLUG`: lowercase `<FRONTEND>-<PAGE>`, where a PAGE of exactly `/` is written `home` (only in the slug; the Page name keeps `/`). Replace every run of characters outside `[a-z0-9.]` with a single `-`, and trim `-` at both ends. Examples: `www.vmware.easytravel.com-orange-booking-review.jsf`; `My_App` + `/map` → `my-app-map`.
- `NAME` = `<SLUG>-page-tour`.
- `WORK` = `$HOME/.dt-reports/<NAME>`.

## Step 2 - Queries

```bash
node <SKILL_BASE_DIR>/scripts/run-queries.mjs --frontend '<FRONTEND>' --page '<PAGE>' --out "$WORK" --context "$CONTEXT"
```

What it does:
- Picks the browser. Only Chromium 107+ reports render-blocking status; Safari, Firefox and IE report neither that nor long tasks. So it tries each Chromium browser at 107+, then 58+ (long tasks only), then any version, then the top browser. The `Browser:` line says what the sample lacks.
- Picks one completed, real-user load near the LCP p75 that has a page summary and a successful navigation with real timings.
- Runs the 16 queries.
- Merges in the view's requests that are not attributed to the action. On many sites those are most images and XHRs, the LCP image included.

Relay the `Baseline`, `Browser`, `Instance`, `Requests`, `Gap` and `Timeframe` lines. `Empty:` lists queries with no rows; no exceptions is normal.

Exit codes:
- **Exit 4, "at least 50 are needed":** the page is too quiet. Ask for another page (Step 1) or stop.
- **Exit 4, "passed the sample filters":** the message lists the page's browsers with load counts. Ask with `AskUserQuestion`: retry with the busiest other Chromium browser listed (Edge, Opera, Samsung…), else the busiest other browser (add `--browser '<name>'`), or stop. If the retry also exits 4, stop.
- **`Browser:` line says "<X> is the top browser but…":** the sample comes from another browser than most users'. Name both in the analyst notes.
- **`Browser:` line says the sample has no render-blocking status (or no long tasks):** say so in the analyst notes, with the browser and version. Render-blocking findings then come from the aggregates only, and F1/F2 (or G1) can't be modelled.
- **`Gap:` line:** the waterfall may be missing files from that gap. Say so in the analyst notes, and don't write that nothing loads there or model anything inside it.
- **Exit 1:** show the `FAILED` lines and stop. A query over Grail's join or scan limit retries itself over 24 hours, then 2 hours, and prints a `Timeframe:` line saying so; that is not a failure.
- **Exit 2:** dtctl missing. Tell the user to run `/tools:setup`.

## Step 3 - Read the load

Run both commands and read all of their output before writing anything:

```bash
node <SKILL_BASE_DIR>/scripts/build-report.mjs --data "$WORK/data" --page-title '<PAGE>' --print-context
node <SKILL_BASE_DIR>/scripts/build-tour.mjs --work "$WORK" --print-waterfall
```

- The first prints the **context digest**: the page-wide aggregates and computed findings.
- The second prints the **waterfall listing**: every request of the sampled load. Times are ms from the navigation start; `stall` = queued, `wait` = first byte, `recv` = download.

If the load's LCP element is not the context's most common one, say so in the analyst notes and the intro `body`.

Then go through `references/opportunities.md` section by section, A to N. Note every type that matches, with its numbers, including small ones. That list feeds both files below.

## Step 4 - findings.md

Follow `references/findings-prompt.md`. It produces two headings, `## Executive summary` then `## Analyst notes`.
- The analyst notes cover every opportunity from Step 3 that has real numbers behind it, most impact first.
- Numbers from the waterfall listing (file sizes, timings, counts of its rows) are allowed in the analyst notes, labelled "in the sampled load", and so are sums, differences and roundings of digest or waterfall numbers. This extends findings-prompt.md's digest-only rule.
- findings-prompt.md says to find the largest part in `lcp.partsP75`. On a page whose LCP is mostly text, skip loadDelay and loadDuration there: they come from the few image loads (see the Inputs of `references/opportunities.md`).
- Bytes, which findings-prompt.md doesn't cover: `533 KB` / `1.2 MB` (1 KB = 1000 bytes), as in the tour copy. The executive summary stays as findings-prompt.md says.
- Write the file with a quoted heredoc (`cat > "$WORK/findings.md" <<'EOF'`), not the Write tool.

## Step 5 - tour.json

Follow `references/tour-authoring.md`.
- Choose the focus beats and 0 to 3 whatif beats with "Choosing what to model" in `references/opportunities.md`. A page with nothing worth modelling gets none.
- Every number in the copy comes from Step 3's output.
- Estimates appear only as `{est}` / `{saved}` tokens.
- Write the file with a quoted heredoc to `$WORK/tour.json`.

## Step 6 - Build and check

```bash
node <SKILL_BASE_DIR>/scripts/build-tour.mjs --work "$WORK" --findings "$WORK/findings.md" --tour "$WORK/tour.json" --out "$WORK/$NAME.html" --check
```

- **Exit 3:** the tour or findings break a rule, and every problem is printed. Fix exactly those with Edit and rerun.
- **Exit 0, `--check` lines (the check):** each opportunity's estimate. Use Edit for any change they lead to, then rerun this step.
  - A line flagged "saves nothing" means the model doesn't touch what sets the metric. Common causes: `edits` on rows that don't block the first paint, or a text LCP with `start`. Change the model or drop the beat.
  - A line flagged "over 70%": re-read the model against the waterfall listing before keeping it.
  - Make sure the copy around the estimates still reads true.
  - Every whatif saves nothing: remove the whatif and compare beats and use the healthy-page shape from `references/tour-authoring.md`.
- **Any other non-zero exit:** show stderr, say the data is kept in `$WORK`, and stop.

## Step 7 - Publish

```bash
node <SKILL_BASE_DIR>/scripts/push-page.mjs --in "$WORK/$NAME.html" --name "<FRONTEND> · <PAGE> · Page tour" --description "Guided tour of one <PAGE> load on <FRONTEND>: waterfall, Core Web Vitals, findings and modelled opportunities." --context "$PUBLISH"
```

It prints `created: <url>` or `updated: <url>`. Reply with:
- The page name and the link.
- "Four tabs: Waterfall, All loads, Findings & metrics, and Guided tour (press play)."
- The opportunities and their estimates, one line each; with none, "No opportunity could be modelled from this load: <the reason, e.g. LCP is at the first paint and nothing blocks it>."
- "The page is private to you until you share it in Pages. The HTML is also at `$WORK/$NAME.html`."

If it fails:
- **Exit 2:** dtctl is missing; tell the user to run `/tools:setup`.
- **Any other non-zero exit:** show the output, say the page is kept at `$WORK/$NAME.html`, and stop.

## Changes after publishing

1. Edit `findings.md` or `tour.json`.
2. Rerun Step 6.
3. Rerun Step 7 with `--note "Before: <what changed>"` (max 128 characters).

The same Page is updated, and the previous version is kept as a snapshot. Never delete `$WORK/$NAME.html.docid`: that file is what makes a rerun update the Page instead of creating a duplicate.
