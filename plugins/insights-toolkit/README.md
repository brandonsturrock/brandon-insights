# insights-toolkit

Customer-facing Dynatrace RUM reviews, delivered as interactive slide decks in the Dynatrace Pages app instead of PDFs.

| Skill | What it builds |
|---|---|
| `monthly-deck` | 8 slides on the last full calendar month: traffic, Core Web Vitals, top pages, error trends, top errors |
| `trending-deck` | 6 slides on the last six months: traffic, Core Web Vitals trend, browser and device (with a metric switch) |
| `page-tour` | One page of a frontend: an interactive waterfall of a real load at the LCP p75, findings & metrics, and a guided-tour video with modelled opportunities ("preload the banner ≈ 2.26 s") |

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

Not a deck: one three-tab page (Waterfall / Findings & metrics / Guided tour). It reuses the `tools` plugin's full-page-analysis pipeline. `build-report.mjs`, `lib/`, `report.html.tmpl`, `strato-tokens.css`, `findings-prompt.md` and the `fpa-*.dql` queries are byte-identical copies. Its own pieces are listed below.

| Path | Role |
|---|---|
| `scripts/run-queries.mjs`, `references/queries/tour-*.dql` | picks the load and runs the queries: page-scoped joins, prefers Chromium ≥ 107, merges requests not attributed to the action, retries over 24 h, then 2 h, when a query exceeds Grail's join or scan limit |
| `scripts/build-tour.mjs` | `--print-waterfall` for authoring; validates `tour.json`; builds the page; `--check` prints each opportunity's estimate (headless Chrome) |
| `assets/tour.html.tmpl` | waterfall, findings tab and the tour engine (camera, scenario model) |
| `references/opportunities.md` | every opportunity type the data can show: detection rule and model |
| `references/tour-authoring.md` | the `tour.json` contract |

`node scripts/test-build-tour.mjs` builds the committed Astroshop fixture and checks the validation rules.
