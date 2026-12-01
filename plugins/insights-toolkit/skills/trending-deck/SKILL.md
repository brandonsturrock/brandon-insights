---
name: trending-deck
description: Generate a customer-facing Dynatrace RUM six-month trend review as an interactive slide deck published to Dynatrace Pages — traffic trends, Core Web Vitals over time, browser and device breakdown and recommended next steps. Use when the user asks for a "trending deck", "trend deck", "6-month deck", "trending slides", "trending report in Pages", "trend slideshow", or a frontend/application's six-month trend as a Pages presentation. For the PDF version use the tools plugin's trending-report.
---

# Dynatrace RUM Trending Deck

A 7-slide Pages presentation of the last six full calendar months: title, executive summary, traffic, Core Web Vitals trend, browser and device (with a Visits / LCP / INP / CLS switch), next steps, and method. For the last-month deep-dive use `monthly-deck`. The queries supply the data; you write the findings into fixed slots. The layout is fixed, so every run produces the same deck structure.

**Shell:** every command is bash. On Windows it runs in Claude Code's Git Bash; never translate to PowerShell (if the shell is PowerShell, Step 0 stops the run). Shell state does not persist between Bash calls, so substitute literal values for `$CONTEXT`, `$PUBLISH`, `$WORK`, `$NAME` and `<SKILL_BASE_DIR>` in every command (`$HOME` stays as is). Write `<SKILL_BASE_DIR>` (this skill's base directory) with forward slashes (`C:/Users/...` on Windows) and quote the whole script path if it contains spaces.

**Flags:** `--style brand` builds the Dynatrace brand look instead of the default Strato look. Both styles are kept while one is chosen.

## Step 0 - Precheck

One Bash call:

```bash
uname -s && dtctl config current-context && node --version
```

- Fails with `uname` not recognized, or a `&&` parse error: Claude is running PowerShell (Windows without Git Bash). Tell the user to run `/tools:setup` (or `/setup` if they installed the skills on their own), which installs Git for Windows. Then they must close this terminal window and open a new one before starting Claude Code again (desktop app: quit it fully and reopen; VS Code: close all windows). Stop.
- Any other failure: tell the user to run `/tools:setup` (or `/setup`). Stop.

## Context

Run `dtctl config get-contexts`.
- One context: use it for both, no question.
- Several contexts: one `AskUserQuestion` with two questions.
  - **Data** sets `CONTEXT`: the tenant whose RUM data the deck shows.
  - **Publish** sets `PUBLISH`: the tenant the Page is created on. Its first option is "Same as data (Recommended)".
  - Each question lists up to 4 contexts, the current one first and labelled "(current)".

Pass `--context "$CONTEXT"` to the query commands and `--context "$PUBLISH"` to the push. Never change dtctl's active context. For a new environment, use the `setup` skill.

## Step 1 - Frontend

If the user named one, use it. Otherwise run:

```bash
node <SKILL_BASE_DIR>/scripts/run-queries.mjs --list-frontends --context "$CONTEXT"
```

It prints `<page_loads>` TAB `<frontend.name>` lines, busiest first. If it prints nothing or exits non-zero, show the output and stop. Otherwise ask one `AskUserQuestion` with the top 4 (label = name, description = "N page loads (7d)"); "Other" lets the user type any name.

Set `FRONTEND`. In commands, single-quote the name as `'<FRONTEND>'` and write a literal `'` in it as `'\''`. `SLUG` is FRONTEND lowercased, with each run of characters outside `[a-z0-9.-]` replaced by `-` and leading/trailing `-` trimmed. `YYYY-MM` is the last complete calendar month (UTC). `NAME` = `<SLUG>-trending-deck-<YYYY-MM>` and `WORK` = `$HOME/.dt-reports/<NAME>`.

## Step 2 - Queries

```bash
node <SKILL_BASE_DIR>/scripts/run-queries.mjs --frontend '<FRONTEND>' --out "$WORK" --context "$CONTEXT"
```

It prints `<query>: N rows` for each query (plus `(sampled 1:N)` when a raw-event query was sampled to stay under the 100 GB scan budget), or `<query>: FAILED <error>`.
- `FAILED PARTIAL result`: Grail's scan limit was still hit. Show it and stop.
- Any other `FAILED` (exit 1): show the line and stop.
- Exit 2 (dtctl missing): tell the user to run `/tools:setup`.
- `metrics-monthly: 0 rows`: the frontend has no data for the period, usually because the name is mistyped. Tell the user and stop.

## Step 3 - Findings

Follow `references/findings-prompt.md`. Write `$WORK/findings.md` with a quoted heredoc (`cat > "$WORK/findings.md" <<'EOF'`), not the Write tool. Then append the raw tables (the build ignores them):

```bash
{ printf '\n## Raw Data\n\n'; node <SKILL_BASE_DIR>/scripts/build-deck.mjs --data "$WORK" --print-tables; } >> "$WORK/findings.md"
```

## Step 4 - Build

```bash
node <SKILL_BASE_DIR>/scripts/build-deck.mjs --data "$WORK" --findings "$WORK/findings.md" --frontend '<FRONTEND>' --environment "$CONTEXT" --out "$WORK/$NAME.html"
```

- Exit 3: the findings break a slot rule. It prints every problem, such as a missing headline or a section over its word cap. Fix exactly those in `findings.md` with Edit, keeping the analysis, and rerun this step.
- Any other non-zero exit: show stderr, say the data is kept in `$WORK`, and stop.

## Step 5 - Publish

```bash
node <SKILL_BASE_DIR>/scripts/push-page.mjs --in "$WORK/$NAME.html" --name "<FRONTEND> · Six-Month Trend · <Mon> – <Mon YYYY>" --description "Six-month RUM trend of <FRONTEND>, <Mon> – <Mon YYYY>: traffic, Core Web Vitals and browser/device performance." --context "$PUBLISH"
```

- It prints `created: <url>` or `updated: <url>`. Reply with:
  - the page name and the link;
  - "7 slides: arrow keys or the on-screen buttons move between them, and O opens the overview";
  - "The page is private to you until you share it in Pages."
- Exit 2: dtctl is missing, so tell the user to run `/tools:setup`. Any other non-zero exit: show the output, say the deck is kept at `$WORK/$NAME.html`, and stop.

## Changes after publishing

If the user asks for edits (wording, a finding, the style):
1. Change `findings.md`, or the flag.
2. Rerun Step 4.
3. Rerun Step 5 with `--note "Before: <what changed>"` (max 128 characters).

The same Page is updated, and the previous version is kept as a snapshot. Never delete `$WORK/$NAME.html.docid`, because that file is what makes a rerun update the Page instead of creating a duplicate.
