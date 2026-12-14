# Page tour: install and run

One page of a Dynatrace RUM web frontend, published to Dynatrace Pages as a four-tab page:
- **Waterfall:** one real load at the page's LCP p75.
- **All loads:** every resource across the page's loads, with how often it appears and its timing, phase and size percentiles.
- **Findings & metrics:** Core Web Vitals, computed findings, and the agent's executive summary and analyst notes.
- **Guided tour:** a narrated motion video of the load with modelled what-if opportunities.

`SKILL.md` is what the agent follows. This file is for the person installing it.

## What it needs

| Need | Detail |
|---|---|
| A Claude agent with bash | Claude Code, or any host that loads Agent Skills (a folder with `SKILL.md`) and runs shell commands. Dynatrace Assist has no shell: use its edition, `node scripts/pack-assist.mjs` |
| Node.js 20+ | Built-in modules only (`fs`, `path`, `child_process`, `vm`, `util`, `url`, `os`). No `npm install` and no `node_modules`: nothing to bundle |
| dtctl 0.45+ on `PATH` | Authenticated to the tenant (a dtctl context). All data access is `dtctl query`; publishing is `dtctl apply` |
| Permissions | Read `user.events` (RUM) on the data tenant; create documents on the tenant the Page is published to |

Nothing else:
- **No browser.** `--check` runs the built page's script in Node's `vm` with a stub DOM, so the estimates are the page's own.
- **No video tooling.** The tour is the page's own JavaScript animation; no MP4 is rendered and no motion-video skill is involved.
- **No tools plugin.** The full-page-analysis pieces it reuses (`build-report.mjs`, `lib/`, `report.html.tmpl`, `strato-tokens.css`, `findings-prompt.md`, `fpa-*.dql`) are copied in.
- **No external resources in the Page.** No CDN, fonts or remote images, as the Pages sandbox requires.

## Install

Unzip, or upload the zip as a skill. It unpacks as `page-tour/` with `SKILL.md` at its top: that folder is the skill.

Check the host can run it (offline, no tenant needed):

```bash
node page-tour/scripts/test-build-tour.mjs    # prints: ok
dtctl config current-context                  # the tenant it will query
```

## Run

Ask for it in words, for example:
- "Page tour of the checkout page on Astroshop"
- "Walk me through why /search is slow, as a waterfall tour"

The agent asks for the frontend and page if you don't name them, runs the queries, writes the findings and the tour, checks the estimates, and publishes the Page. It replies with the link. The Page is private until you share it in Pages.

## Caveats

- **Node-compatible runtime.** "Vanilla JS" here means Node.js with only its built-in modules. A JavaScript runtime without `fs`, `child_process` and `vm` (a browser-style or AppEngine function runtime) can't run the scripts. This is the one thing to confirm on a new host.
- **dtctl is the only interface.** No Dynatrace MCP server or API token is used directly. If dtctl has several contexts, the agent asks which tenant to read and which to publish to.
- **State between sessions.** Each run keeps its files in `$HOME/.dt-reports/<frontend>-<page>-page-tour/`. Its `.docid` file is what makes a rerun update the same Page. A host that wipes `$HOME` between sessions publishes a new Page each time.
- **Query cost.** The request-level queries scan the most data, about 20× the page's baseline query; Astroshop's 7 days of loads scan about 75 GB. On busy frontends the scripts start at, or fall back to, 24 hours or 2 hours, so the window stays under Grail's 500 GB scan limit and join limit. The `Timeframe:` line says which window was used.
- **Browser coverage.** Only Chromium 107+ reports render-blocking status, and only Chromium reports long tasks. The sampled load prefers such a browser, and the Page says when it couldn't get one.
- **What it can't see.** Some loads have no requests captured for their first seconds. The run flags this with a `Gap:` line, and the waterfall may miss files there. CLS has no shift sources in this data.
- **Customer data.** The Page holds real RUM data: URLs, timings, browsers. Publish to a tenant whose audience may see that customer's data.

## Contents

| Path | Role |
|---|---|
| `SKILL.md` | the steps the agent follows |
| `references/install.md` | this file: requirements, install, caveats |
| `scripts/run-queries.mjs` | picks the load and runs the 16 queries through dtctl |
| `scripts/build-report.mjs`, `scripts/lib/` | turns the query results into the page data (from full-page-analysis) |
| `scripts/build-tour.mjs` | prints the waterfall for authoring, validates `tour.json`, builds the page, `--check` |
| `scripts/push-page.mjs` | creates or updates the Page with `dtctl apply` |
| `scripts/test-build-tour.mjs` | offline self-test on the Astroshop fixture |
| `scripts/lib/tour.mjs` | the logic shared with the Dynatrace Assist engine |
| `scripts/assist-engine.mjs`, `scripts/pack-assist.mjs`, `dt-assist/` | the Dynatrace Assist edition and its packer |
| `references/queries/*.dql` | every query |
| `references/opportunities.md` | each opportunity type: how to spot it, and whether the tour can model it |
| `references/tour-authoring.md` | the `tour.json` contract |
| `references/findings-prompt.md` | how to write the findings |
| `assets/tour.html.tmpl` | the page: waterfall, All loads, findings, and the tour engine |
| `assets/fixtures/astroshop/` | a worked `tour.json` and `findings.md`, and `work.json`: a demo-tenant run's data in one file, which the self-test unpacks |
