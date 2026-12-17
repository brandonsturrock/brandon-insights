# AI Coding Agent Instructions

## DQL - Dynatrace Query Language

Before writing any DQL query, the agent must always use the knowledge base (`get_dql_knowledgebase` tool) to search for relevant DQL documentation, syntax, and examples, whenever the tool is available.

## Build Quality Rules

- **Important**: `npm run build` must pass without errors!
- **Important**: `npm run lint` must pass without errors!
- Never commit tokens or keys.

## Project Overview

A Claude skill (this folder, name `view-page-naming`, in the insights-toolkit plugin) that cleans up Dynatrace RUM view/page names for one frontend. No dt-app, no AppEngine: dtctl queries Grail, Claude analyses a digest, and `scripts/build-html.mjs` writes one self-contained HTML page (prebuilt plain-DOM bundle in `viewer/dist/`, no framework) and `scripts/push-page.mjs` publishes it to Dynatrace Pages, where the user reviews placeholder/rename/merge/split rules and copies out OpenPipeline processors.

- **Grail** stores the RUM data (`user.events`); **DQL** queries it. DQL is pipeline-style: a source (`fetch user.events`) then `filter`, `summarize`, `sort`, ...
- The page is a data snapshot: the Pages sandbox has no network, so it can't query. Its storage throws there, so rules last while the page is open (in a local file they persist in localStorage, key per environment + frontend) and are copied out as JSON + markdown.

## Development Workflow

```bash
npm run build   # Bundle viewer/src + lib into viewer/dist/{viewer.js,viewer.css,lib.mjs} (committed; ships with the skill)
npm run lint    # ESLint across the project
npm test        # Node's built-in test runner over tests/*.test.ts (Node 22.18+)
npx tsc --noEmit  # Type-check lib/ + viewer/src
```

## Common Tasks

- **Change rule logic**: edit `lib/`, add a test in `tests/`, then `npm run build` so `viewer/dist` picks it up.
