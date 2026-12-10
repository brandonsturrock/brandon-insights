# User Journeys

Interactive HTML report of how users move through a Dynatrace RUM frontend, built from completed sessions.

## What it does

1. Picks a Dynatrace context, completed Eastern-time window, and frontend app
2. Selects sessions that started and ended inside that window
3. Fetches one timestamped array of navigation user actions per session (hard page loads + soft SPA route changes), labelled by `page.name` for hard navigations and `view.name` for soft navigations
4. Groups pages into areas (How users move), sorts each path locally and generates a self-contained interactive report

## Modes

| Mode | Description |
|---|---|
| **How users move** | Pages grouped into areas from the URL tree (renamed or regrouped by Claude when the automatic grouping is unclear). Shows where users go next from each area, the movement patterns with their coverage, and a session flow at area or page level |
| **Pick a Journey** | Define up to 8 specific steps; shows where sessions stop at each step (exited vs. went elsewhere). Steps match in order with detours allowed, or strictly consecutive |

## Outputs

`session-sankey-{appname}-{date}.html` — self-contained HTML (no external dependencies, all d3 inlined). Embeds grouped session paths rather than raw events, so files stay small on large apps.

## Features

- Hover or click any node or link to trace only the sessions that pass through it, upstream and downstream, at their true width
- Hover panel: session count, share, where those sessions went next, and what an Other node contains
- Where users go next: area-to-area matrix with session starts and ends; click a row or cell to filter
- Movement patterns: areas reached in first-visit order, with share, cumulative coverage and how many came back to an earlier area
- Live controls: areas or pages, pages per step and steps (how users move), step matching (journey)
- Appendix listing every area's busiest pages and any grouping rules
- ID-like URL segments grouped as `{id}` so real-world URLs don't splinter into thousands of pages (`--raw-views` to disable)
- Time window, coverage and partial-sample warnings printed on the page
- Step breakdown table below the chart
- Historical defaults exclude active and boundary-crossing sessions

## Prerequisites

- [`dtctl`](https://github.com/dynatrace-oss/dtctl) configured with at least one context

## Usage

```
/tools:user-journeys
```
