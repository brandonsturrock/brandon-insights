# Opportunity catalog

Every type of improvement this data can show, with how to spot it and whether the tour can model it.

Inputs:
- **Waterfall:** columns of the waterfall listing. Times are ms from the navigation start. `stall` = queued before the request went out; `wait` = request to first byte; `recv` = download.
- **Context:** fields of the context digest. These are page-wide aggregates (*agg*).
- **TTFB phases:** the agent's `waiting` phase (the context digest's "waiting", the waterfall listing's "before fetch") is the time before the browser starts fetching the document: redirects, unloading the previous page. `request` runs from the fetch start to the first byte: the navigation's `stall` plus its `wait`, and only `wait` is server time.
- **Long-task shares** in the digest count Chromium loads only, the only browsers that report long tasks. Say "of Chromium loads".
- **Third-party rows with status 0 and empty stall / wait / recv** come from hosts that don't send Timing-Allow-Origin: only their start and duration are real.
- **`lcp.partsP75` mixes image and text loads.** On a page whose LCP is mostly text, loadDelay and loadDuration come from the few image loads: ignore them.

Other definitions:
- **RB_END:** when the last render-blocking file ends.
- **RESID:** LCP − max(when the LCP resource was ready, first paint). It is the gap no request explains.

The check (the build's estimates) prints RB_END, RESID and the first-paint floor for the built tour.

Work through every section, A to N, and list each hit in the analyst notes, with its numbers. Something real that no row covers still goes in the notes. The tour models at most three of them (see "Choosing what to model").

## A. Server response

| Code | Type | Detect | Moves | Model |
|---|---|---|---|---|
| A1 | Slow server time | *agg* TTFB p75 > 800 ms and the navigation's `wait` is most of this load's TTFB; or an API call with `wait` > 1 s. A slow `wait` in this load on a page whose TTFB p75 is good goes in the notes only | TTFB and everything after it | document: `ttfb: <page TTFB p50>`, only if this load's TTFB is above it; API row: `edits[{where, firstByte: <ms>}]` |
| A2 | Connection setup | navigation dns + connect > 40% of TTFB; *agg* connection p75 > 100 ms | TTFB | only when this load's dns + connect is above the page's p75 (a CDN edge nearer users, TLS 1.3): `ttfb: <TTFB − (this load's dns + connect − p75 dns − p75 connect)>`. A first visit always pays some setup |
| A3 | Per-request gateway floor | every same-origin XHR/fetch, including 304s, has `wait` ≥ some floor (e.g. 300 ms) | each step of an API chain | `edits[{where: <gateway rows>, firstByte: <ms>}]` |
| A4 | Redirect before the page | `document: redirect A–B` in the waterfall listing with B − A > 100 ms; *agg* TTFB `waiting` p75 > 200 ms | TTFB and everything after it | `ttfb: <TTFB − (B − A)>`, if links can point at the final URL |

## B. Transfer size

| Code | Type | Detect | Moves | Model |
|---|---|---|---|---|
| B1 | No text compression | html/css/js/json rows with `transfer ≥ 0.95 × decoded` and decoded > 10 KB | first paint (document, blocking CSS/JS), time to data (JSON) | document: `htmlRatio: r`; other rows: `edits[{where, recv: 1/r}]`. r = decoded ÷ transfer of a compressed first-party file of the same type (html, js, css or json) on the same host; the Dynatrace agent (`ruxitagent…`, `dt-rum…`) and third parties don't count. If there is none, r = 4 and the note says "a conservative ratio" |
| B2 | Oversized HTML | navigation decoded > 300 KB | DOMContentLoaded, first paint | ❌ (`htmlRatio` covers bytes, not parsing) |
| B3 | Heavy or wrong-format image | image transfer > 500 KB, or a photo-style PNG > 100 KB | LCP load time if it is the LCP image; bandwidth | ❌ (the saving ratio is a guess) |
| B4 | Desktop and mobile variants both downloaded | two images with one stem plus Desktop/Mobile (or D/M/T) suffixes in one load | bandwidth, mobile LCP | ❌ |
| B5 | Giant JS bundle | a script decoded > 1 MB, or render-blocking JS decoded > 1 MB in total | start-up CPU, module ready | ❌ |
| B6 | Error responses with bodies | status ≥ 400 with transfer > 10 KB | wasted bytes | ❌ |

## C. Protocol

| Code | Type | Detect | Moves | Model |
|---|---|---|---|---|
| C1 | HTTP/1.1 queueing | `proto` http/1.1 on a host with many rows, and many `stall` > 200 ms or several rows opening their own connection (`conn`). `stall: 0` removes both, as HTTP/2 reuses one connection | first paint if blocking files queue; LCP if the LCP image queues | `edits[{where: {url: "<host>", startAfter: 1}, stall: 0}]` (`startAfter: 1` leaves the document alone) |

## D. Caching

| Code | Type | Detect | Moves | Model |
|---|---|---|---|---|
| D1 | Revalidated fingerprinted files | transfer ≈ 300 B with decoded 0 (a 304), on hashed file names | each revalidation round trip | `edits[{where, firstByte: 0}]`, plus `start` on requests that waited for them |
| D2 | Config or data re-fetched on every load | the same JSON on > 70% of loads (*agg* `slowestResources`), p75 > 500 ms | late content, API chain length | with a target: `start` / `firstByte` edits |

## E. Discovery and priority

| Code | Type | Detect | Moves | Model |
|---|---|---|---|---|
| E1 | LCP image found late | LCP request initiator css / script / fetch; or it starts > 100 ms after the document's responseEnd; or it starts after the blocking files; *agg* LCP load delay p75 > 500 ms | LCP, if the image ends after the first-paint floor. Otherwise the check shows it saves nothing. Not when script draws the image after a data call (it starts right after that call ends): model the call instead (A1, I3) | preload: `start: <navigation responseStart + ~10 ms>`; as an `<img>` in the HTML: add `paintNow: true` |
| E2 | LCP image not prioritised | LCP image `stall` > 200 ms | LCP | `stall: 0` |
| E3 | Below-the-fold images loaded early | more than 30 images requested before first paint, many with `stall` > 500 ms | bandwidth, contention with the LCP | ❌ (no bandwidth model) |
| E4 | Carousel loads every slide | several same-pattern slide images requested together, one of them the LCP; or the context's LCP elements split between a few similar images (a rotating hero) | bandwidth; LCP varies from load to load | ❌ |
| E5 | Late or heavy fonts | font requested after first paint, or woff2 > 100 KB | text LCP, first paint | ❌ |
| E7 | Same file downloaded twice | one URL requested more than once in the load, with transfer > 0 after the first | bandwidth, connection slots | ❌ |
| E6 | Missing resources | 404 on a font, image or script, often in several formats | wasted requests, fallback fonts | ❌ |

## F. Render-blocking

| Code | Type | Detect | Moves | Model |
|---|---|---|---|---|
| F1 | First-party blocking scripts/CSS | `RB` rows other than the document; *agg* `renderBlocking` blocks on > 50% of loads | first paint, so LCP's floor | `edits[{where, unblock: true}]` |
| F2 | Third-party blocking | as F1, provider 3p | first paint | `edits[{where, unblock: true}]` |
| F3 | Blocking JS run time | first paint − RB_END > 300 ms, with large decoded blocking JS | first paint | ❌ (report the gap in ms) |

## G. Main thread

| Code | Type | Detect | Moves | Model |
|---|---|---|---|---|
| G1 | Long task between LCP ready and paint | a long task overlaps [LCP resource end, LCP] | LCP | `splitLongTasks: true` |
| G2 | Long task after DOMContentLoaded | long task > 300 ms starting within 500 ms of DCL | INP, readiness | ❌ |
| G3 | Rendering a big response | long task right after a large JSON response | time to visible data | ❌ |
| G4 | Long tasks on most loads | *agg* long tasks on > 80% of loads, or count p75 > 10 | INP | ❌ |

## H. Paint held after the resource is ready

| Code | Type | Detect | Moves | Model |
|---|---|---|---|---|
| H1 | Script- or CSS-gated paint | this load's RESID (the check's "unexplained render gap") > 200 ms with no long task inside it. An aggregate-only hit (*agg* render delay p75 > half of LCP) goes in the notes, not the tour | LCP | `paintNow: true`, only on a load-level hit (say the data doesn't show what holds it) |

## I. SPA readiness

| Code | Type | Detect | Moves | Model |
|---|---|---|---|---|
| I1 | LCP measures a loader or page chrome | top LCP element is a loader (id/class/xpath contains loading / spinner / skeleton / splash) or page chrome (logo, header, nav) on > 50% of loads, and the page's main content arrives from an API after LCP | what the tour measures | `tour.target = {where: <the call carrying the content>, label}`. The call may depend on earlier ones: the target only measures when it ends |
| I2 | Sequential API chain | three or more same-origin XHRs, each starting within ~20 ms of the previous one's end | time to data | `start` edits, only where the calls plausibly don't depend on each other |
| I3 | Late critical data | the call carrying the page's main content starts after the scripts and ends well after LCP | time to data | target + `start` / `firstByte` |
| I4 | Scripts behind a huge document | DCL ≫ LCP with a large document download | readiness | `extraMarkers: ["dcl"]`; `htmlRatio` moves DCL |

## J. Third parties

| Code | Type | Detect | Moves | Model |
|---|---|---|---|---|
| J1 | Tag volume | > 30 third-party requests or > 15 hosts in one load; *agg* summed time per load p75 > 1 s for a host | INP, main thread | ❌ |
| J2 | Blocked or failing beacons | *agg* "other failed" > 50%, mostly analytics collect URLs | error rates (noise, not speed) | ❌ (call it noise) |
| J3 | Slow third-party content | third-party fetch on most loads with p75 > 500 ms | late content | target + `firstByte` |
| J4 | Non-production hosts | host contains stage / staging / dev / test / qa, or is `localhost` or an IP address | reliability | ❌ |

## K–N. Report with numbers, no model

| Code | Type | Detect |
|---|---|---|
| K1 | Legacy or duplicate libraries | version strings in URLs (jquery-1.x, two Bootstrap versions), moment with all locales, unminified files > 100 KB |
| L1 | Errors on most loads | *agg* exception share > 25%, or one message > 10% |
| L2 | CSP violations | *agg* CSP share > 20% |
| L3 | HTTP errors on many loads | *agg* 4xx or 5xx share > 20%; name the failing URLs from the waterfall (status column) |
| M1 | CLS tail | CLS p75 good but p95 > 0.25. The data has no shift sources: say so |
| N1 | Browser outliers | a browser's LCP p75 more than 2× the page p75, or under half of it |

## Choosing what to model

- **Up to three whatif beats.** Pick them in this order:
  1. Anything on the LCP element itself (E1, E2, H1, G1).
  2. Cheap delivery fixes (B1, C1, F1/F2).
  3. Server time (A1, A2, A4).
  4. SPA fixes (I-series), which need `tour.target`.
- **Targets come only from the data:**
  - TTFB target: the page's p50.
  - Compression ratio: a compressed peer file on the domain, else 4×, labelled conservative.
  - Preload start: the document's responseStart + about 10 ms.
  - An API call's first byte: the document's `wait` in this load, said in the note.
- **A text LCP has no LCP request.**
  - Only first-paint ops can move it: `htmlRatio`, `ttfb`, `stall`, `unblock`, `recv` on blocking files.
  - Never set `tour.lcp`, `start` or `recv` for the LCP itself.
- **A loader LCP (I1):** set `tour.target` and say on screen what is measured instead.
- **LCP at the first-paint floor:** LCP is within ~50 ms of the floor, and RB_END is 0 (nothing render-blocking; when the check says "render-blocking status not reported", F1/F2 can't be modelled either). Then only `ttfb` and `htmlRatio` can move it, and usually nothing is worth modelling.
- **Healthy page:** LCP and CLS are good at p75, INP is good or not measured, and no model saves 5% or more. Use no whatif beats; a 25–30 s tour that says so is the right output. Long tasks or old libraries on a healthy page go in the notes and a focus beat, not a whatif.
