# Memory format

Plain markdown that a person can read and edit. Every entry is a `###` heading with the exact Dynatrace name in backticks, then `key: value` lines. `source: data` is what a scan concluded; `source: user` is what a person confirmed or wrote.

## Merge rules

Applied to each file between `read_file` and `write_file`:

1. **`source: user` entries stay** as they are. If the new data contradicts one (a page it describes has gone, an action now calls other requests), keep it and add an open question that says what changed.
2. **`source: data` entries are replaced** by this scan's version.
3. **Entries this scan didn't see stay**, with their `last seen` date unchanged. Remove a `source: data` entry only when its `last seen` is more than 90 days ago.
4. **`## Notes` is copied over verbatim.** It is where people write freely. Never edit it.
5. **Questions:** answered questions stay answered, word for word. Open questions this scan settles move to answered with `answered by: data`. New questions get the next free number; numbers are never reused.
6. **Anything else a person added** (a section or a line this format doesn't define) is kept where it was.
7. **`index.md`:** replace only this frontend's line, or add it. Keep every other line.

## index.md

```markdown
# Frontend memory

One line per frontend. Folder: /workspace/public/insights-memory/frontends/<frontend>/

- `Outage_Center` — Public outage map, status check and outage reporting for utility customers. Web, ~60k sessions/7d. Last scanned 2026-12-15.
```

## <FRONTEND>/profile.md

```markdown
# Outage_Center

Last scanned: 2026-12-15 · window: 7 days, sampling 1:10 · frontend.type: web · APPLICATION-54250E9DB5AF06AB · FRONTEND-559475AD8731BAF3

## What it is
Two or three sentences: what the app is for and what people come to do.

## Audience
~60k sessions/7d · 82% mobile · 0% signed in · median session 6 s · mostly US.

## Data caveats
- What changes how numbers read: cost control below 100%, sampling, no user tagging, generic action names, Session Replay off.

## Pages
### `/report-outage`
purpose: Form to report a power outage at an address.
navigations: ~12.7k/7d · confidence: high · source: data · last seen: 2026-12-15

### `/location/:uuid:`
purpose: One saved location's detail; the id is one location.
navigations: ~140/7d · confidence: medium · source: data · last seen: 2026-12-15

Noise: `/robots.txt`, `/status.`, `/map%20flint%20mi` and 10 more, under 30 navigations together.

## User actions
### `click on reportDetails-FormButton-submitF on /report-outage`
does: Submits the outage report.
type: same_view · ~5.5k/7d · requests: POST /public/prod/weboutageBff/v1/outageSummary
confidence: high · source: data · last seen: 2026-12-15

### Generic actions
- `/status`: `click on div on /status`, `click on  on /status`, ~6.5k/7d, call GET …/v3/outage-status. Probably choosing a location; the names can't tell which control.

## Notes
```

## <FRONTEND>/properties.md

```markdown
# Outage_Center properties

Last scanned: 2026-12-15

## Event properties
### `event_properties.cart.value`
means: Cart total in the shop's currency when the event fired.
captured: query selector `#cart-total`, attribute `data-cart-total` · type: number
values: ~2.3k events/7d, 410 distinct, e.g. 19.99, 104.50
confidence: medium · source: data · last seen: 2026-12-15

## Session properties
(same layout)

None captured: write "No event or session properties are captured." and leave both sections out.

## Notes
```

## <FRONTEND>/configuration.md

```markdown
# Outage_Center configuration

Last scanned: 2026-12-15 · APPLICATION-54250E9DB5AF06AB

## Settings
| Setting | State |
|---|---|
| RUM | on, Grail on, cost control 100% |
| Session Replay | off |
| Event/session properties | none captured |
| Request errors | 404 on favicon.ico ignored; 404 elsewhere captured |
| OpenPipeline | not routed to a custom pipeline |

## Gaps
### Event property for outage type
why: The report form carries an outage type (`change on outageType on /report-outage`, ~4.1k/7d) that no property captures, so reports can't be split by type.
fix: Capture an event property `outage.type` from the outage type input in `builtin:rum.web.capture-properties`.
confidence: medium · source: data · last seen: 2026-12-15

## Naming cleanup
### `locationId-<uuid>` in user action names
example: `click on locationId-5600efb1-979f-40d3-95 on /report-outage`
splits into: ~200 names, ~550 actions/7d
fix: Give the location option a stable custom name in the markup, or replace the id with `:id:` in an OpenPipeline processor for `user_action.name`.
confidence: high · source: data · last seen: 2026-12-15

## Notes
```

## <FRONTEND>/questions.md

```markdown
# Outage_Center questions

## Open
### Q3 · `click on statusFirst-FormButton-checkOuta on /report-outage`
asked: 2026-12-15 · ~1.9k/7d · soft navigation to `/status` or `/report-outage-form`
question: Does this button start a status check before reporting, or switch to the long report form?
best guess: Starts a status check first (low).

## Answered
### Q1 · `/locations` vs `/location`
answer: `/locations` lists saved locations; `/location` adds a new one.
answered by: user · 2026-12-15
```
