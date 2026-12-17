---
name: monthly-review
description: Use when the user wants a customer-facing monthly review of a Dynatrace RUM web frontend as a Dynatrace Pages presentation — "monthly review", "monthly RUM review", "monthly deck", "last month's performance", "monthly slides in Pages" — with daily traffic, Core Web Vitals, top pages and errors for the last full calendar month, in the Monthly Review theme.
---

# Dynatrace RUM Monthly Review

An 8-slide Pages presentation of a frontend's last full calendar month: title, executive summary, traffic, Core Web Vitals, top pages, error trends, top errors, and method. The DQL computes every number, share, change and chart height. You write the findings and build the slides from fixed markup, in the Monthly Review theme.

**Load first:** the built-in `build-page` and `pages-presentation` skills, with their references (`coding-rules.md`, `create-page.md`, `edit-page.md`, `deck-shell.md`). If you can't find them, `glob` for `**/build-page/SKILL.md` and `**/pages-presentation/SKILL.md` under `/resources/system/`. This skill adds the queries, the theme and the slides; theirs cover writing, validating and saving the page.

**Output:** between steps, say only what the user needs: the frontend question, failures, and the final reply. Don't print query results, findings or HTML in the chat.

## Step 1 - Frontend

If the user named the frontend, use it. Otherwise copy the `frontends` query from `references/queries.md` to `/tmp/monthly-review/frontends.dql` with `write_file`, run

```
dtctl query -f /tmp/monthly-review/frontends.dql -o json --agent --precision 0
```

and offer the top 4 as a numbered list: name, with "~N page loads (7d)". The user may also type another name. Stop and wait for the answer. Call the answer `FRONTEND`.

## Step 2 - Sampling

Copy the `probe` query to `/tmp/monthly-review/probe.dql` and run

```
dtctl query -f /tmp/monthly-review/probe.dql --set "frontend=<FRONTEND>" --default-sampling-ratio 1000 -o json --agent
```

Read `metadata.scannedBytes` and pick `RATIO`. It keeps each raw-event query under about 100 GB:

| scannedBytes | RATIO |
|---|---|
| up to 100,000,000 | 1 (no sampling) |
| up to 1,000,000,000 | 10 |
| up to 10,000,000,000 | 100 |
| more | 1000 |

## Step 3 - Queries

Run the 9 queries of `references/queries.md` from `kpis` to `top-request-errors`, one at a time. For each, copy its block exactly to `/tmp/monthly-review/<name>.dql` and run

```
dtctl query -f /tmp/monthly-review/<name>.dql --set "frontend=<FRONTEND>" -o json --agent --precision 0
```

- Queries marked **Sampled** get `--default-sampling-ratio <RATIO>` too, when RATIO is above 1.
- Always pass `--precision 0`: without it dtctl rounds every number to 4 significant digits.
- dtctl moves fields that are the same in every row into `result.constant`. Each row is `result.constant` plus the record; a field missing from both is null.
- `ok: false`, or a warning that mentions a scan limit: tell the user which query failed, with the message, and stop.
- `kpis` with no `sessions`, or `daily` with no rows: the frontend has no data for the month, usually because the name is mistyped. Tell the user and stop.

## Step 4 - Findings

Follow `references/findings-prompt.md`: four sections (`## Traffic`, `## Core Web Vitals`, `## Top Pages`, `## Errors`), each a `Headline:` line and 1–3 bullets, at most 70 words a section. Check every rule there before you go on. Keep the findings to yourself; they go on the slides.

## Step 5 - Theme

```
dtctl get document monthly-review-theme -o json
```

Its content is `{"version": 1, "html": "…"}`. From that HTML take the whole `<style id="theme-tokens">` block and the whole `<style id="theme-components">` block. Read its sections marked `data-theme-guidelines`, and follow them: they win over build-page's default palette. If the document can't be read, tell the user the Monthly Review theme isn't available to them on this tenant, and stop.

## Step 6 - Build

Start from the deck shell in pages-presentation's `deck-shell.md`, unchanged:
- `<title>` and the deck's `aria-label`: `<FRONTEND> · Monthly Review · <kpis.month>`.
- The theme-tokens block's rules replace the shell's `/* Theme: … */` comment; the theme-components block's rules go where the shell says `/* Slide styles go here. */`.
- The 8 slides, in order, as `references/slides.md` gives them, filled from the query results.

Then go through the theme's checklist and deck-shell's review checklist. Re-check every number on the slides against the query results.

## Step 7 - Save

Look for a page this skill made before, for the same frontend and month:

```
dtctl get documents --type page --name "<FRONTEND> · Monthly Review · <kpis.month>" -o json
```

- None: create it with build-page's create flow.
- One: update it with build-page's edit flow (`--id <ID> --create-snapshot`), so the previous version is kept.

The page's `content` is `{"version": 1, "html": "…", "theme": {"id": "monthly-review-theme"}, "type": "presentation"}`. These instructions ask for `theme` and `type`, so add both. Validate it with `dynatrace.pages/validate-page` before saving, as create-page says.

Reply with:
- the page name and its `view-page` link;
- "8 slides: arrow keys or the on-screen buttons move between them, and O opens the overview";
- the sampling, if RATIO was above 1;
- "The page is private to you until you share it in Pages."

## Changes after saving

If the user asks for edits (wording, a finding), change the slides and save again with build-page's edit flow. Keep `theme` and `type` in the content.
