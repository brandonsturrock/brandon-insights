# dt-assist-toolkit

Dynatrace Assist editions of insights-toolkit's RUM skills. Each one is a Knowledge Base skill that Assist runs with `dtctl exec function`. The deliverable is a Dynatrace Pages page on the tenant Assist runs on.

| Skill | What Assist builds |
|---|---|
| `page-tour` | One page of a frontend: an interactive waterfall of a real load at the LCP p75, an aggregate waterfall, findings & metrics, and a guided-tour video with modelled opportunities |
| `monthly-deck` | An 8-slide deck on the last full calendar month: traffic, Core Web Vitals, top pages, error trends, top errors |
| `trending-deck` | A 6-slide deck on the last six months: traffic, Core Web Vitals trend, browser and device |
| `monthly-review` | The monthly deck with no engine: Assist runs the DQL itself and builds the slides with the built-in `pages-presentation` skill, in the Monthly Review theme |
| `trending-review` | The trending deck with no engine: the same approach as `monthly-review`, in the same theme |
| `frontend-memory` | No page: memory files for one frontend in `/workspace/public/insights-memory/frontends/<frontend>/` (profile, properties, configuration, open questions), built around its user actions |
| `insights-context` | No page and no queries: tells Assist to read that memory before any RUM or frontend request, and to save what the user teaches it |

## Pack and upload

```
node plugins/dt-assist-toolkit/pack.mjs [page-tour] [monthly-deck] [trending-deck] [monthly-review] [trending-review] [frontend-memory] [insights-context] [--out <dir>]
```

This writes `<skill>.zip` (default `~/Downloads`). Upload each zip in Knowledge Base. Then ask Assist, using Dynatrace words: "Use the monthly-deck skill for the RUM frontend Astroshop". Each zip's `references/about.md` lists the permissions the skill needs and what it leaves on the tenant.

This plugin has no Claude Code skills. It holds only the Assist editions and their packers. Run it from a clone of this repo: the packers read insights-toolkit's scripts, queries and templates, which stay the single source shared with the Claude editions. The decks are packed by the development plugin's `dt-assist-build/scripts/pack.mjs`.

## Layout

| Path | Role |
|---|---|
| `page-tour/SKILL.md`, `about.md` | what Assist reads; `{{ENGINE_VERSION}}` is filled at pack time |
| `page-tour/engine.mjs` | the engine's steps (`frontends`, `pages`, `queries`, `read`, `build`, `publish`) over insights-toolkit's `lib/tour.mjs` |
| `page-tour/pack.mjs` | bundles the engine with insights-toolkit's page-tour code, queries and template, and writes the zip |
| `monthly-deck/`, `trending-deck/` | `SKILL.md` and `about.md` for each deck |
| `decks/engine.mjs` | the steps both decks share: `frontends`, `queries`, `tables`, `publish` |
| `decks/gen.mjs` | bundles a deck's `deck-kit.mjs`, `data.mjs` and `build-deck.mjs` with an in-memory `fs` and rewords its `findings-prompt.md`. It does not change them |

**Long queries.** One function call may run for 120 s. A deck's `queries` step stops polling at 90 s and saves the request tokens of any queries still running. The next call polls them again (`Exit 5:` tells Assist to run the step again).

**Precision.** The engine reads full-precision numbers from the query SDK. dtctl rounds to 4 significant digits, so a figure can differ from the Claude edition's in its last digit (1.24s vs 1.25s).

## monthly-review and the Monthly Review theme

A prompt-only edition, with no engine and no `new Function`:
- The DQL in `monthly-review/queries/` computes every figure, share, change, rating and chart height. Page loads count hard navigations (`dt.frontend.user_action.count`).
- Assist fills fixed slide markup (`skill/references/slides.md`). The charts are CSS columns, so Assist copies heights and never draws SVG.

`themes/monthly-review.html` is a Pages theme (`page-theme` document, theme format 3), built from the decks' `strato.css`. It needs to exist on the tenant with the id `monthly-review-theme`:

```
node plugins/development/skills/dt-assist-build/scripts/push-theme.mjs plugins/dt-assist-toolkit/themes/monthly-review.html --id monthly-review-theme --name "Monthly Review" --context <ctx>
```

It is created private, so share it in Documents before others use the skill.

## trending-review

The prompt-only edition of the trending deck, built like `monthly-review`. It has 5 timeseries queries (`trending-review/queries/`), so it needs no sampling. It reuses `monthly-review-theme`, and its frontend list is `monthly-review/queries/frontends.dql`. The original's SVG line charts become CSS columns, its month tiles a table, and its browser panels a table with a six-month visits column and latest-month chips. The Visits / LCP / INP / CLS switch is dropped.

## frontend-memory and insights-context

Prompt-only. `frontend-memory/queries/` holds the DQL (tested on dte and acceleration). Requests are only evidence for user actions (`action-requests` joins requests to their action by `user_action.instance_id`), never a list of their own. Settings are read with `dtctl get settings --scope <dt.rum.application.entity>`.

Assist's `write_file` replaces a whole file, so both skills read, merge and write each file whole. `source: user` entries, `## Notes` and answered questions survive every rescan (`skill/references/memory-format.md`, Merge rules).

## Tests

```
node plugins/dt-assist-toolkit/page-tour/test-engine.mjs
node plugins/dt-assist-toolkit/decks/test-engine.mjs
```

Both run the engines on insights-toolkit's Astroshop fixtures, with the Dynatrace SDKs faked in memory. Each engine must print the same tables and build the same page as the Claude edition. The deck test also covers sampling, resuming, `Exit 3` on broken findings, publishing and republishing, and the packer's checks.
