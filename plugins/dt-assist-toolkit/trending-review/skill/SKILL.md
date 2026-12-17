---
name: trending-review
description: Use when the user wants a customer-facing six-month trend review of a Dynatrace RUM web frontend as a Dynatrace Pages presentation — "trending review", "trending deck", "six-month trend", "6-month RUM trend", "trend slides in Pages" — with weekly and monthly traffic, Core Web Vitals over time, and browser and device breakdown for the last six full calendar months, in the Monthly Review theme.
---

# Dynatrace RUM Six-Month Trend Review

A 6-slide Pages presentation of a frontend's last six full calendar months: title, executive summary, traffic, Core Web Vitals trend, browser and device, and method. The DQL computes every number, change, rating and chart height. You write the findings and build the slides from fixed markup, in the Monthly Review theme. For the last-month deep-dive use `monthly-review`.

**Load first:** the built-in `build-page` and `pages-presentation` skills, with their references (`coding-rules.md`, `create-page.md`, `edit-page.md`, `deck-shell.md`). If you can't find them, `glob` for `**/build-page/SKILL.md` and `**/pages-presentation/SKILL.md` under `/resources/system/`. This skill adds the queries, the theme and the slides; theirs cover writing, validating and saving the page.

**Output:** between steps, say only what the user needs: the frontend question, failures, and the final reply. Don't print query results, findings or HTML in the chat.

## Step 1 - Frontend

If the user named the frontend, use it. Otherwise copy the `frontends` query from `references/queries.md` to `/tmp/trending-review/frontends.dql` with `write_file`, run

```
dtctl query -f /tmp/trending-review/frontends.dql -o json --agent --precision 0
```

and offer the top 4 as a numbered list: name, with "~N page loads (7d)". The user may also type another name. Stop and wait for the answer. Call the answer `FRONTEND`.

## Step 2 - Queries

Run the 5 queries of `references/queries.md` from `traffic` to `browsers`, one at a time. For each, copy its block exactly to `/tmp/trending-review/<name>.dql` and run

```
dtctl query -f /tmp/trending-review/<name>.dql --set "frontend=<FRONTEND>" -o json --agent --precision 0
```

- Always pass `--precision 0`: without it dtctl rounds every number to 4 significant digits.
- dtctl moves fields that are the same in every row into `result.constant`. Each row is `result.constant` plus the record; a field missing from both is null.
- `ok: false`, or a warning that mentions a scan limit: tell the user which query failed, with the message, and stop.
- `traffic` with no row that has `sessions`: the frontend has no data for the period, usually because the name is mistyped. Tell the user and stop.

## Step 3 - Findings

Follow `references/findings-prompt.md`: three sections (`## Traffic`, `## Core Web Vitals`, `## Browser & Device`), each a `Headline:` line and 1–3 bullets, at most 70 words a section. Check every rule there before you go on. Keep the findings to yourself; they go on the slides.

## Step 4 - Theme

```
dtctl get document monthly-review-theme -o json
```

Its content is `{"version": 1, "html": "…"}`. From that HTML take the whole `<style id="theme-tokens">` block and the whole `<style id="theme-components">` block. Read its sections marked `data-theme-guidelines`, and follow them: they win over build-page's default palette. This deck has one column per week instead of per day. If the document can't be read, tell the user the Monthly Review theme isn't available to them on this tenant, and stop.

## Step 5 - Build

Start from the deck shell in pages-presentation's `deck-shell.md`, unchanged:
- `<title>` and the deck's `aria-label`: `<FRONTEND> · Six-Month Trend · <traffic.period>`.
- The theme-tokens block's rules replace the shell's `/* Theme: … */` comment; the theme-components block's rules go where the shell says `/* Slide styles go here. */`.
- The 6 slides, in order, as `references/slides.md` gives them, filled from the query results.

Then go through the theme's checklist and deck-shell's review checklist. Re-check every number on the slides against the query results.

## Step 6 - Save

Look for a page this skill made before, for the same frontend and period:

```
dtctl get documents --type page --name "<FRONTEND> · Six-Month Trend · <traffic.period>" -o json
```

- None: create it with build-page's create flow.
- One: update it with build-page's edit flow (`--id <ID> --create-snapshot`), so the previous version is kept.

The page's `content` is `{"version": 1, "html": "…", "theme": {"id": "monthly-review-theme"}, "type": "presentation"}`. These instructions ask for `theme` and `type`, so add both. Validate it with `dynatrace.pages/validate-page` before saving, as create-page says.

Reply with:
- the page name and its `view-page` link;
- "6 slides: arrow keys or the on-screen buttons move between them, and O opens the overview";
- "The page is private to you until you share it in Pages."

## Changes after saving

If the user asks for edits (wording, a finding), change the slides and save again with build-page's edit flow. Keep `theme` and `type` in the content.
