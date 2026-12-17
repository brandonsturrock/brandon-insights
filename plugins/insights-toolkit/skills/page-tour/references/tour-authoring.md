# Writing tour.json

The tour is a 25–90 s motion video of the sampled load, written as a list of beats. The engine films the waterfall: it moves the camera, isolates rows, morphs bars into each opportunity's scenario and computes every estimate. Copy never contains an estimate as a typed number: use the tokens below. The complete worked example is `assets/fixtures/astroshop/tour.json`.

## Shape

```json
{
  "lcp": { "url": "Banner.png" },
  "target": { "where": { "url": "processed-transactions" }, "label": "Transactions" },
  "extraMarkers": ["dcl"],
  "beats": [ … ]
}
```

| Key | When |
|---|---|
| `lcp` | The LCP element is an image and its request is in the waterfall: a `where` that matches exactly that request. Leave it out for a text LCP. The build checks its file name against the load's LCP element. |
| `target` | LCP measures a loading screen (catalog I1), or the page's main content arrives from an API after LCP (I3). Estimates then measure when the `where` requests end, under `label`. |
| `extraMarkers` | `["dcl"]` adds a DOMContentLoaded marker when readiness matters (I4). |

## Beat sequence

Use this order. Skip a beat type only where noted.

| # | kind | dur (s) | Content |
|---|---|---|---|
| 1 | `intro` | 3.5–4 | `kicker` "Guided tour · <App> · one real page load", `title` = the question the tour answers, `body` "One load picked at the page's LCP p75 (X s), replayed request by request. <Browser> · <device>." |
| 2 | `replay` | 6 | The load plays. `body`: requests, first paint, LCP. `markers`, `stat` = LCP of this load with its rating tone. |
| 3–7 | `focus` | 5–7 each | One per finding, 2 to 5 of them, server first, then the path to LCP in time order, then main thread / third parties. Each has `title`, `body`, `stat`, and `where` unless the finding is page-wide (INP, errors): then leave `where` out and the shot shows the whole load. |
| 8–10 | `whatif` | 8 each | 0 to 3 opportunities chosen with `opportunities.md`; none on a healthy page. |
| 11 | `compare` | 8.5 | Only with 2+ whatifs. Bars per scenario; `combos` add stacked scenarios. |
| 12 | `outro` | 7.5–8 | `kicker` "What holds the page back", `title` "<N> findings", `points` = one bold-led line per finding, `body` "The numbers and analyst notes are on the Findings & metrics tab." |

Without whatif beats:
- **Healthy page** (Core Web Vitals good at p75): intro, replay, one or two focus beats, and an outro titled "Nothing to fix".
- **Problems this data can't model** (a poor INP, errors): intro, replay, a focus beat per problem, and an outro titled "<N> findings".
- Stretch durations to reach 25 s; don't add filler beats.

## Beat fields

| Field | Beats | Meaning |
|---|---|---|
| `chapter` | all | Short label, top right ("Server", "Images"). Whatif chapters start with "Opportunity: ". |
| `title`, `body` | all | Copy (rules below). |
| `where` | focus, whatif, compare | Rows to show (matcher below). |
| `isolate` | focus, whatif, compare | `true`: only the `where` rows, enlarged. Use for ≤ 8 rows. Without it, other rows dim and the camera centres on the matches. |
| `window` | focus, whatif, compare | `[fromMs, toMs]` time range on screen. Default: the whole load. When late rows (beacons, polling) stretch the load far past LCP, set about `[0, 1.5 × LCP]` on beats about the load path. |
| `markers` | replay, focus, whatif | Markers to emphasise: `TTFB`, `FP`, `FCP`, `LCP`, `DCL`. |
| `longtasks` | focus, whatif | `true` draws long tasks. |
| `tag` | focus | Label on each matched bar: `"size"`, `"duration"`, `"compression"` (`X · uncompressed` or `X (Y unzipped)`), `"wait"`, `"stall"`, or an array of literal strings. `tagTone: "critical"` colours it red. |
| `callout` | focus | `{ where, text }` on one row. That row must be one of the beat's own rows, and the beat must be isolate or show ≤ 25 rows. |
| `spans` | focus, whatif | Up to 2 `{ from, to, label, tone?, at? }` brackets under the rows. `from`/`to` are ms, or `"est"` / `"lcp"` in a whatif. |
| `stat` | replay, focus, whatif | `{ value, unit, label, tone }`. `unit`: `"ms"`, `"bytes"`, `"%"`, or a word ("files", "requests"). `tone` (optional): good / warning / critical. In a whatif, `value: "est"`. |
| `id`, `label`, `model`, `note`, `from` | whatif | Scenario id, its name in the compare beat, the model, the assumptions line (required), and optionally the id of an earlier whatif to stack on. |
| `scenarios`, `combos`, `header` | compare | `scenarios` = `["today", ids…]`. `combos` = `[{ id, label, of: [ids] }]`. `header` replaces "LCP in this load, today and per opportunity" (use it with a target). |
| `kicker`, `points` | intro, outro | As in the sequence table. |

## where

A `where` is an object or an array of objects (their union):
- `url`: a substring, or a list of substrings matched against domain + path.
- `type`: initiator (`navigation`, `script`, `link`, `css`, `img`, `xmlhttprequest`, `fetch`) or a file extension.
- `provider`: `first_party` or `third_party`.
- `startBefore` / `startAfter`: ms from the navigation start.
- `first: true`: only the first match.

`{ "type": "navigation" }` is the document. Read the waterfall listing and match on file names; URL masking may replace path segments with `<masked>`.

## Models (whatif `model`)

| Key | Effect | Opportunity |
|---|---|---|
| `start: ms` | The LCP request starts at ms. Download unchanged. | E1 preload |
| `paintNow: true` | The LCP paints as soon as it is ready and the first paint allows (drops RESID). | E1 as `<img>`, H1 |
| `stall: 0`, `firstByte: ms \| "document"`, `recv: factor` | The same on the LCP request: no queueing and no connection setup of its own (`conn` and `stall` both go), first byte after ms (or the document's TTFB), download × factor. | E2, A1, B1 on the LCP |
| `splitLongTasks: true` | The LCP no longer waits out a long task. | G1 |
| `ttfb: ms` | The document's first byte at ms; everything after shifts. | A1, A2 |
| `htmlRatio: r` | The document downloads r× faster; events waiting on it move up. | B1 on HTML |
| `edits: [{ where, start, stall, firstByte, recv, unblock }]` | Any other rows. `unblock: true` removes a row from the render-blocking chain. | C1, F1/F2, B1 on CSS/JS/JSON, D1, I2 |

The model's rules:
- Edits move only the rows they match. A request that waited for an edited one (it starts within ~20 ms of that one's end) needs its own `start` edit: its old start minus the saving.
- LCP ≈ max(LCP ready, first paint) + RESID, through the edited clock.
- First paint moves only by what the render-blocking chain gains.
- A text LCP is "ready" at first paint.
- With `target`, the estimate is when the target rows end.

Copy-paste for every whatif:
- `"spans": [{ "from": "est", "to": "lcp", "label": "≈ {saved} sooner ({savedPct})", "tone": "good", "at": 2.8 }]`
- `"stat": { "value": "est", "label": "estimated LCP · was {base}", "tone": "good" }`
- With a target, the stat label reads "estimated <target> · was {base}".

## Tokens

| Token | Value |
|---|---|
| `{est}`, `{saved}`, `{savedPct}` | This whatif's estimate, saving vs today, saving %. Outside its own beat: `{est:id}`, `{saved:id}`. |
| `{lcp}`, `{base}` | Today's LCP; today's measured metric (the target's time when `target` is set). |
| `{resid}`, `{floor}` | The unexplained render gap; the first-paint floor. |

## Copy

- Plain words for a manager. Name the file, the number and what it costs: "`content.min.css` is **533 KB** and sent **uncompressed**".
- Every number is from the waterfall listing ("in this load") or the context digest ("at p75", "on 94% of loads"), or is a sum, difference or rounding of them. Say which.
- Write a space before units in tour copy ("1.36 s", "533 KB"). Bytes are KB or MB, 1 KB = 1000 bytes. `findings.md` follows `findings-prompt.md`'s own format.
- `title` ≤ 8 words, a statement ("The banner is only asked for at 3.15 s"). `body` ≤ 45 words. `note` ≤ 30 words, starting "Model from this load: …".
- `**bold**` for the key numbers, backticks for file names.
- A stat `label` doesn't repeat its unit: `{ "value": 29, "unit": "files", "label": "queued > 200 ms (this load)" }`.
- Whatif `title`: "Opportunity: <what changes>". Its body explains the change, then ends with "LCP ≈ **{est}**".
- Outro points: one per finding, bold lead, an `{est:id}` where a whatif covers it.
