# insights-toolkit

Customer-facing Dynatrace RUM reviews, delivered as interactive slide decks in the Dynatrace Pages app instead of PDFs.

| Skill | What it builds |
|---|---|
| `monthly-deck` | 9 slides on the last full calendar month: traffic, Core Web Vitals, top pages, error trends, top errors, next steps |
| `trending-deck` | 7 slides on the last six months: traffic, Core Web Vitals trend, browser and device (with a metric switch), next steps |

Both skills use the same queries and the same findings method as the `tools` plugin's `monthly-report` and `trending-report`. Claude writes the findings into fixed slots: a headline and up to three bullets per section, plus next steps. The build refuses findings that wouldn't fit, so every run produces the same deck structure.

**Requires** `dtctl` and Node.js (run `/tools:setup` once). No browser is needed. Data and publishing can use different tenants: the deck shows data from one dtctl context and is created as a Page on another. The Page is private until you share it in Pages.

**Interactive:**
- Chart tooltips.
- Executive-summary headlines that jump to their slide.
- A Visits / LCP / INP / CLS switch on the browser slide.
- The Pages deck shell's keyboard navigation, overview (`O`), blank screen (`B`) and light/dark theme.

## Styles

`--style strato` (default) looks like a Dynatrace platform app. `--style brand` uses the Dynatrace marketing look. Both use the same markup and geometry so they compare like for like; one will be dropped once a style is chosen.

## Layout of each skill

| Path | Role |
|---|---|
| `scripts/run-queries.mjs`, `references/queries/` | queries, copied unchanged from `tools` |
| `scripts/data.mjs` | data shaping, copied from `tools` |
| `scripts/build-deck.mjs` | slides for this deck; `--print-tables` gives the findings input |
| `scripts/deck-kit.mjs` | formatting, findings validation, SVG charts, page assembly |
| `scripts/push-page.mjs` | creates or updates the Page through `dtctl apply`, keeping the doc id in `<deck>.html.docid` |
| `assets/shell.html` | the Pages deck shell, plus jump links and tooltips |
| `assets/strato.css`, `assets/brand.css` | the two styles, each with light and dark palettes |
| `references/findings-prompt.md` | how to write the findings |

`deck-kit.mjs`, `push-page.mjs`, `run-queries.mjs`, `shell.html` and both stylesheets must stay byte-identical across the two skills, because each skill is also released as its own zip. `node scripts/test-build-deck.mjs` checks that and builds the committed Astroshop fixture in both styles.
