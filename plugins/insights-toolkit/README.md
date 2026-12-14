# insights-toolkit

Customer-facing Dynatrace RUM reviews, delivered as interactive slide decks in the Dynatrace Pages app instead of PDFs.

| Skill | What it builds |
|---|---|
| `monthly-deck` | 8 slides on the last full calendar month: traffic, Core Web Vitals, top pages, error trends, top errors |
| `trending-deck` | 6 slides on the last six months: traffic, Core Web Vitals trend, browser and device (with a metric switch) |
| `page-tour` | One page of a frontend: an interactive waterfall of a real load at the LCP p75, an aggregate waterfall of every load, findings & metrics, and a guided-tour video with modelled opportunities ("preload the banner ≈ 2.26 s") |
| `what-sessions-do` | What users do in a frontend: every session named by the tasks it did, as an explorable HTML report (overview, flow between tasks, kinds of session with example sessions, a page per task, search, print to PDF). Local file, not a Page |
| `app-map` | What a frontend is for: its tasks, and the purpose of each page and action, checked with the user where the data is unclear. A local markdown profile whose task map what-sessions-do starts from |

Both skills use the same queries and the same findings method as the `tools` plugin's `monthly-report` and `trending-report`. Claude writes the findings into fixed slots: a headline and up to three bullets per section. The build refuses findings that wouldn't fit, so every run produces the same deck structure.

**Requires** `dtctl` and Node.js (run `/tools:setup` once). No browser is needed. Data and publishing can use different tenants: the deck shows data from one dtctl context and is created as a Page on another. The Page is private until you share it in Pages.

**Interactive:**
- Chart tooltips.
- Executive-summary headlines that jump to their slide.
- A Visits / LCP / INP / CLS switch on the browser slide.
- The Pages deck shell's keyboard navigation, overview (`O`), blank screen (`B`) and light/dark theme.

**Look:** a Dynatrace platform app (Strato tokens rebuilt as plain CSS, since the Pages sandbox blocks Strato components), with light and dark palettes.

## Layout of each skill

| Path | Role |
|---|---|
| `scripts/run-queries.mjs`, `references/queries/` | queries, copied unchanged from `tools` |
| `scripts/data.mjs` | data shaping, copied from `tools` |
| `scripts/build-deck.mjs` | slides for this deck; `--print-tables` gives the findings input |
| `scripts/deck-kit.mjs` | formatting, findings validation, SVG charts, page assembly |
| `scripts/push-page.mjs` | creates or updates the Page through `dtctl apply`, keeping the doc id in `<deck>.html.docid` |
| `assets/shell.html` | the Pages deck shell, plus jump links and tooltips |
| `assets/strato.css` | slide styling, light and dark palettes |
| `references/findings-prompt.md` | how to write the findings |

`deck-kit.mjs`, `push-page.mjs`, `run-queries.mjs`, `shell.html` and `strato.css` must stay byte-identical across the two skills, because each skill is also released as its own zip. `node scripts/test-build-deck.mjs` checks that and builds the committed Astroshop fixture.

## page-tour

Not a deck: one four-tab page (Waterfall / All loads / Findings & metrics / Guided tour). It reuses the `tools` plugin's full-page-analysis pipeline. `build-report.mjs`, `lib/`, `report.html.tmpl`, `strato-tokens.css`, `findings-prompt.md` and the `fpa-*.dql` queries are byte-identical copies. Its own pieces are listed below.

| Path | Role |
|---|---|
| `scripts/run-queries.mjs`, `references/queries/tour-*.dql` | picks the load and runs the queries: page-scoped joins, prefers Chromium ≥ 107, merges requests not attributed to the action, retries over 24 h, then 2 h, when a query exceeds Grail's join or scan limit |
| `references/queries/tour-page-resources.dql` | the All loads tab: every resource across the page's loads, with its share of loads and timing, phase and size percentiles |
| `scripts/build-tour.mjs` | `--print-waterfall` for authoring; validates `tour.json`; builds the page; `--check` prints each opportunity's estimate (runs the page's script in `node:vm`, no browser) |
| `scripts/lib/tour.mjs` | the logic both editions share: load selection, waterfall listing, tour rules, page fill, the check. Plain JS, no I/O |
| `assets/tour.html.tmpl` | waterfall, findings tab and the tour engine (camera, scenario model) |
| `references/opportunities.md` | every opportunity type the data can show: detection rule and model |
| `references/tour-authoring.md` | the `tour.json` contract |

`node scripts/test-build-tour.mjs` builds the committed Astroshop fixture and checks the validation rules, and that the Dynatrace Assist engine builds the same page.

**Dynatrace Assist edition.** Assist has no shell or Node, and Knowledge Base takes at most 10 `.md` references of up to 50,000 characters per skill. So `node scripts/pack-assist.mjs` packs `~/Downloads/page-tour.zip`:
- `dt-assist/assist-skill.md` as its `SKILL.md`, worded as one `dtctl exec function` call per step, plus `dt-assist/about.md` and the references.
- `scripts/assist-engine.mjs` bundled with `lib/`, the queries and the template into one engine for the Dynatrace function runtime, gzipped and base64-encoded as `part-N.md` pieces, plus `run.md`. Skill files are tenant documents, so `run.md` reads the parts, checks each against its hash, unpacks them with `DecompressionStream` and runs them with `new Function`, which the runtime marks deprecated. The engine keeps each tour's data in a private `page-tour-work` document and publishes with the documents API.

## what-sessions-do

Not a deck and not a Page yet: one self-contained HTML file. It began as a mode of the `tools` plugin's `user-journeys` and now lives only here. Claude maps pages to tasks and request signatures to actions (`references/task-mapping.md`), audits 20 random sessions, then builds.

| Path | Role |
|---|---|
| `scripts/build-sessions.mjs` | `--preview` and `--audit` for mapping, then the build; `--self-test` checks session naming, engagement and visits |
| `assets/sessions.html.tmpl` | the report: hash-routed views, view transitions, Sankeys that morph when toggled, search, print path |
| `assets/sankey-core.js` | Sankey layout input and the traces behind every highlight |
| `references/task-mapping.md` | the judgement rules for merges, tasks, actions and the audit |

## app-map

Maps one frontend before analysing it, and asks the user what the data can't settle. It reuses what-sessions-do's queries, preview and `references/task-mapping.md`, so both skills classify pages and actions the same way. The profile's JSON block is a task map: what-sessions-do starts from `~/.dt-reports/app-profiles/<slug>.md` when it exists.

| Path | Role |
|---|---|
| `scripts/render-profile.mjs` | writes the markdown profile with counts from the builder's classification; `--self-test` checks the counts |

