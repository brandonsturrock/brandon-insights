# insights-toolkit: monthly and trending reports as Dynatrace Pages slide decks

**Date:** 2026-12-01 · **Status:** built and published to `acceleration` for the style comparison. The calls below are mine unless they are marked as his: he opted out of further questions.

## Intent

The `tools` plugin's monthly and trending reports become customer-facing slide decks published to Dynatrace Pages, replacing the PDF. A deck may be presented live or sent as a link. It keeps the same prompt structure and theme. Layout is open, but every run has to produce the same deck structure.

## Decisions (Brandon)

- New plugin `insights-toolkit` in this marketplace.
- Recreate the Strato look in plain CSS. The Pages sandbox blocks Strato components, libraries and `--dt-colors` tokens.
- Build two visual styles to compare: **strato** (looks like a platform app) and **brand** (Dynatrace marketing look). Keep one after the comparison.
- The deck publishes straight after the build. Edits go through Claude, and each push snapshots the previous version.
- Test runs take data from the `demo live` context (frontend `Astroshop`) and publish to the `acceleration` context. So the data tenant and the publish tenant are separate choices.
- Work happens on a feature branch with local commits only. No push and no release.

## Approach

Queries, data shaping and the findings method are copied from `tools`. A fixed deck template is filled by a build script, the same model as today's PDF.

- **Slides are rendered in Node, not the browser.** `build-deck.mjs` writes static HTML, with charts as inline SVG. A small inline script adds tooltips, slide jump links and toggles. Static output can be checked in Node and is identical for identical input. This also meets the Pages rule that charts be inline SVG, since canvas comes out blank in the slide overview.
- **The shell is the Pages deck shell, copied from `deck-shell.md`.** Its only addition is one click handler for `[data-go]` jump links.
- **Two styles share the same markup.** `--style strato|brand` picks which stylesheet is inlined. Each stylesheet carries light and dark palettes via `html[data-theme="dark"]` and the complete slide styling. Chart colours come from CSS classes, so a theme switch needs no JavaScript.
- **Claude writes findings into fixed slots, and the build validates them:** required sections, a `Headline:` line per section, bullet counts and word caps. The build exits non-zero when a rule is broken, so text can't overflow a slide and the structure can't drift between runs.
- **Publishing uses `push-page.mjs`, a Node port of `~/.claude/skills/dt-pages/scripts/push-page.sh`.** It needs only `dtctl`, because `jq` isn't installed by `/tools:setup`. It takes `--context`. The doc id is kept in `<html>.docid` in the work dir, so a rerun for the same frontend and month updates the same Page.

Approaches rejected:
- Client-side rendering from a JSON blob. It can only be verified in a browser, and one script error blanks the whole deck.
- Importing data code from the `tools` plugin. Plugins install to separate versioned cache paths, and the release workflow zips each skill on its own.

## Skills

Named `monthly-deck` and `trending-deck`, because `release-skills.yml` fails when two skills share a name across plugins. Each skill is self-contained, following the `tools` convention. The files both skills share (`deck-kit.mjs`, `push-page.mjs`, `run-queries.mjs`, `assets/shell.html`, `assets/*.css`) are byte-identical, and each skill's test asserts that when the sibling skill is present.

## Slides

The monthly deck has 9 slides:
1. Title.
2. Executive summary: KPI strip plus the four section headlines, each clickable to jump to its slide.
3. Traffic.
4. Core Web Vitals.
5. Top pages.
6. Error trends.
7. Top errors.
8. Next steps.
9. Method and definitions.

The trending deck has 7 slides:
1. Title.
2. Executive summary.
3. Traffic.
4. Core Web Vitals trend.
5. Browser and device, with a toggle for visits, LCP, INP or CLS.
6. Next steps.
7. Method and definitions.

Section slides share one layout: visuals on the left, a "What it means" findings column on the right, and a headline written from the findings.

## Findings format

The section headings are fixed. Each section is a `Headline:` line (at most 12 words) followed by 1–3 bullets (at most 70 words per section, with inline code counted double). `## Next Steps` holds 1–3 actions of at most 30 words each. The prompts keep the analyst method from `tools`: audience, what counts as notable, how to interpret, data traps.

## Out of scope

- PDF output.
- The local review server.
- Release and CHANGELOG work (that waits until a style is picked).
- Deep links into the tenant, since the data tenant can differ from the publish tenant.
