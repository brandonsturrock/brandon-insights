# Changelog — tools plugin

Every version bump in `.claude-plugin/plugin.json` gets an entry here, newest first.

## 2.15.2 — 2026-12-14

- **monthly-report, trending-report:** page loads, error counts and navigation counts were far too low: they counted stored metric data points instead of events (a month with ~614,000 page loads showed ~3,000). They now count every event, and the Core Web Vitals p75s blended across devices are weighted by real page loads.

## 2.15.1 — 2026-11-17

- **monthly-report, trending-report:** Core Web Vitals trend charts no longer pin a metric to the top of the chart when it runs past twice its poor threshold (an INP of 5.5s drew as a flat line at 1.0s). Such a chart now plots the real values on a linear axis, with the good and poor lines at their real values.

## 2.15.0 — 2026-11-16

- **full-page-analysis:** Core Web Vitals now come from the hard-navigation user action (n shown per tile); real users only; new LCP breakdown section (four LCP parts at p75, common LCP elements/resources); executive summary at the top; error counts include failed requests and CSP violations, plus top exceptions.
- **full-page-analysis:** PDF condensed to 4 pages with a dark theme by default (`--print-theme light` for the old look); full waterfall kept as an appendix.
- **monthly-report, trending-report:** findings rewritten as analysis instead of chart narration — ranked by visitors affected, with candidate causes and plain-language leads.
- **monthly-report:** Sessions / Page Loads month-over-month badges now populate, with a new Month over Month findings table.
- **trending-report:** new weekly CWV p75 by device table, so device-mix shifts can be told apart from real changes.
- **user-journeys:** paths built from hard and soft navigations; hover/click traces only the sessions through a node or link; funnels allow detours by default (strict selectable) and split drop-off into Exited / Went elsewhere; ID-like URL segments grouped as `{id}`; live controls for steps, pages per step and hiding single-page sessions.

## 2.14.2 — 2026-11-05

- Housekeeping release; no changes to available skills.

## 2.14.1 — 2026-11-05

- **full-page-analysis, user-journeys, monthly-report, trending-report:** removed the `--install` flag; dependency installs are owned by `/tools:setup` only.

## 2.14.0 — 2026-11-05

- **monthly-report, trending-report:** raw-event queries (`fetch user.events` / `user.sessions`) are probed and sampled (1:10 / 1:100 / 1:1000) to keep each scan under 100 GB. A scan-limit warning now fails the query instead of silently returning only the newest days.
- **monthly-report:** session error rates come from `user.sessions` (were blank on large tenants); top pages, exceptions and request errors scale counts by the sampling ratio; the footer notes the ratio used.
- **monthly-report:** findings cards shrink text to fit (minimum 10px) instead of clipping mid-sentence; the review page outlines a card that still overflows. Findings prompt caps each heading at 45 words.
- **reports:** symlink-safe `build-report` entry, CLS null handling, DATA escaping, output folder created before PDF write; Windows wording and frontend-quoting fixes in the docs.

## 2.13.0 — 2026-11-03

- **reports:** local review page with autosave, Create PDF and Rewrite analysis, replacing the Downloads round trip.
- **reports:** cross-platform Node scripts — `run-queries.mjs` (metric-based frontend picker), `render-pdf.mjs` (Chrome / Edge / Chromium, freshness gate, safe cleanup); bash-only SKILL workflow for Windows Git Bash.
- **reports:** `--print-tables` for writing findings; tighter findings prompts.
- **reports:** fixes for outer-joined multi-metric timeseries, month-aligned trending window, dtctl constant columns, UTF-8 output across chunks, LCP/INP p75 of 0 treated as not measured, consistent footers.
- **setup:** non-interactive cross-platform installs, no sudo, persistent `~/.local/bin` PATH, global dtctl skills.

## 2.12.1 — 2026-10-14

- **monthly-report:** scorecard alignment, path truncation, 3-decimal averages.

## 2.12.0 — 2026-10-14

- **reports:** Dynatrace-branded deck overhaul for trending and monthly; light/dark theme toggle; JS/Request error chart; print contrast.
- **monthly-report:** CLS scaling, absent-data rating and chart scale fixes.

## 2.11.2 — 2026-10-13

- **monthly-report:** stop rescaling raw `user.events` CLS by 1e4.
- **skills:** `dtctl auth login --context` (not `--context-name`).
- **docs:** missing skills added to the README.

## 2.11.1 — 2026-09-01

- **full-page-analysis:** report layout rework — branded title and context block, metric tiles instead of the CWV table, findings paired with analyst notes, Strato dark palette; scoping fixes (third-party by `url.provider`, failed navigations, failed-document loads excluded from instance selection); restored in-browser edit/save.

## 2.11.0 — 2026-08-31

- **full-page-analysis v2:** aggregate analysis, Strato waterfall, deterministic finding rules with analyst notes, HTML + PDF output.

Earlier versions: see `git log -- plugins/tools`.
