# Slides

The deck has these 8 slides, in this order, each a `<section class="slide" aria-label="…">` inside the deck shell's `.stage`. Copy the markup and fill every `{…}` from the query results (`{kpis.sessions}` is the `sessions` field of the `kpis` row). Use only the classes shown here and in the theme's `theme-components` block.

## Formatting

| Value | Write |
|---|---|
| Counts (`sessions`, `page_loads`, `visits`, `count`, `request`, `js`) | Thousands separators: `622,666` |
| Milliseconds (`lcp`, `inp`, `lcp_ms`, `inp_ms`) | Under 1000: `740ms`. From 1000: seconds with 2 decimals, `1.24s` |
| `cls` | 3 decimals: `0.050` |
| `*_pct` | 1 decimal and `%`: `28.3%` (error rates: 2 decimals) |
| A null or missing value | `—`, with `r-none` where a rating class goes |
| `*_rating` | The class `r-<rating>` (`r-good`, `r-ni`, `r-poor`, `r-none`), and as a label: Good, Needs improvement, Poor |
| `*_h`, `*_at` heights | Copy exactly into `--h:` / `--at:` (`0.42`) |
| `*_w` widths | Copy exactly into `width:` with `%` |

**Deltas** (`{delta …}` below): `<span class="delta better">▲ 28.3%</span>` with the sign of the change as ▲ (up) or ▼ (down) and the absolute value. The class says what it means:
- sessions, page loads: up is `better`, down is `worse`;
- LCP, INP, CLS: down is `better`, up is `worse`;
- under 1.0% either way: `flat`, and the arrow is `≈`.
If the change is null (no previous month), leave the delta out.

`{Mon}` is the first three letters of `kpis.prev_month` (`Oct`). `{page n}` is the slide number.

## Every content slide (2–8)

```html
<section class="slide" aria-label="{slide name}">
  <div class="topbar"><span class="crumb">Business Insights · Monthly Review · {FRONTEND}</span><span class="tb-period">{kpis.month}</span></div>
  <div class="head"><div class="kicker"><span class="kn">{page n}</span>{kicker}</div><h2 class="headline">{headline}</h2></div>
  <div class="body">…</div>
  <div class="foot"><span>Real User Monitoring · {FRONTEND}</span><span class="pg">{page n} / 8</span></div>
</section>
```

The "What it means" column, last inside `.body` on slides 3–6:

```html
<aside class="notes"><h3>What it means</h3><ul><li><strong>{lead}</strong> {evidence}</li>…</ul></aside>
```

Each `<li>` is one findings bullet, with `**bold**` as `<strong>` and `` `code` `` as `<code>`.

## 1 · Title

```html
<section class="slide s-title" aria-label="Title">
  <div class="t-main"><div class="t-kind">Monthly Digital Experience Review</div><h1 class="t-name">{FRONTEND}</h1><div class="t-period">{kpis.month}</div></div>
  <div class="t-meta"><span>Real User Monitoring</span><span>Prepared by Dynatrace Business Insights</span><span>Generated {today, YYYY-MM-DD}</span></div>
</section>
```

## 2 · Executive summary

Kicker `Executive summary`, headline `{Month} at a glance` (the month name only). `.body` gets the class `full`:

```html
<div class="body full"><div class="main">
  <div class="kpis">
    <div class="kpi"><div class="kpi-l">Sessions</div><div class="kpi-v">{kpis.sessions}</div><div class="kpi-f">{delta sessions_change_pct}<span class="vs">vs {Mon}</span></div></div>
    <div class="kpi"><div class="kpi-l">Page loads</div><div class="kpi-v">{kpis.page_loads}</div><div class="kpi-f">{delta page_loads_change_pct}<span class="vs">vs {Mon}</span></div></div>
    <div class="kpi m r-{kpis.lcp_rating}"><div class="kpi-l">LCP<span>Main content appears</span></div><div class="kpi-v">{kpis.lcp}</div><div class="kpi-f"><span class="chip">{label}</span>{delta lcp_change_pct}</div></div>
    <div class="kpi m r-{kpis.inp_rating}"><div class="kpi-l">INP<span>Responds to a click</span></div><div class="kpi-v">{kpis.inp}</div><div class="kpi-f"><span class="chip">{label}</span>{delta inp_change_pct}</div></div>
    <div class="kpi m r-{kpis.cls_rating}"><div class="kpi-l">CLS<span>Layout stays still</span></div><div class="kpi-v">{kpis.cls}</div><div class="kpi-f"><span class="chip">{label}</span>{delta cls_change_pct}</div></div>
  </div>
  <ol class="story">
    <li><span class="story-k">Traffic</span><span class="story-h">{Traffic headline}</span><span class="story-n">Slide 3</span></li>
    <li><span class="story-k">Core Web Vitals</span><span class="story-h">{Core Web Vitals headline}</span><span class="story-n">Slide 4</span></li>
    <li><span class="story-k">Top pages</span><span class="story-h">{Top Pages headline}</span><span class="story-n">Slide 5</span></li>
    <li><span class="story-k">Errors</span><span class="story-h">{Errors headline}</span><span class="story-n">Slide 6</span></li>
  </ol>
</div></div>
```

## 3 · Traffic

Kicker `Traffic`, headline: the Traffic headline. One `<span>` per `daily` row, oldest first. Leave out a series `<i>` whose height is 0, and leave out the Mobile or Other legend entry when that column is 0 on every day.

```html
<div class="body"><div class="main">
  <div class="card"><div class="card-h"><h3>Daily sessions</h3><div class="legend"><span class="lg"><span class="sw s1"></span>Desktop</span><span class="lg"><span class="sw s2"></span>Mobile</span><span class="lg"><span class="sw s3"></span>Other</span></div></div>
    <div class="cols" style="--ch: 300px">
      <span title="{day} · Desktop {desktop} · Mobile {mobile}"><i class="s1" style="--h:{desktop_h}"></i><i class="s2" style="--h:{mobile_h}"></i><i class="s3" style="--h:{other_h}"></i></span>
      …
    </div>
    <div class="cols-x"><span>{first day}</span><span>{middle day}</span><span>{last day}</span></div>
  </div>
  <div class="card"><div class="card-h"><h3>By device</h3></div><table class="tbl">
    <thead><tr><th>Device</th><th class="n">Sessions</th><th class="n">Share</th><th class="n">Page loads</th><th class="n">LCP</th><th class="n">INP</th><th class="n">CLS</th></tr></thead>
    <tbody><!-- one row per devices row -->
      <tr><td>{device, capitalised}</td><td class="n">{sessions}</td><td class="n">{share_pct}</td><td class="n">{page_loads}</td><td class="n"><span class="vchip r-{lcp_rating}">{lcp_ms}</span></td><td class="n"><span class="vchip r-{inp_rating}">{inp_ms}</span></td><td class="n"><span class="vchip r-{cls_rating}">{cls}</span></td></tr>
    </tbody></table></div>
</div>{notes}</div>
```

## 4 · Core Web Vitals

Kicker `Core Web Vitals`, headline: the Core Web Vitals headline. Three rows, for `lcp` (LCP, Largest Contentful Paint), `inp` (INP, Interaction to Next Paint) and `cls` (CLS, Cumulative Layout Shift). For metric `m`:

```html
<div class="card mrow r-{kpis.m_rating}">
  <div><div class="mrow-k">{LCP} <span>{Largest Contentful Paint}</span></div><div class="mrow-v">{kpis.m}</div><div class="mrow-f"><span class="chip">{label}</span>{delta m_change_pct}<span class="vs">vs {Mon}</span></div></div>
  <div><div class="mini-h">Share of page loads</div>
    <div class="tier-bar"><span class="r-good" style="flex: {tiers.m_good_pct}"></span><span class="r-ni" style="flex: {tiers.m_ni_pct}"></span><span class="r-poor" style="flex: {tiers.m_poor_pct}"></span></div>
    <div class="tier-leg"><div class="r-good"><span class="sw"></span>Good<b>{tiers.m_good_pct}</b></div><div class="r-ni"><span class="sw"></span>Needs improvement<b>{tiers.m_ni_pct}</b></div><div class="r-poor"><span class="sw"></span>Poor<b>{tiers.m_poor_pct}</b></div></div></div>
  <div><div class="mini-h">Daily p75</div>
    <div class="cols" style="--ch: 140px">
      <span title="{day} · {m value}"><i class="s1" style="--h:{m_h}"></i></span>
      …
      <div class="th r-good" style="--at:{m_good_h}"></div><div class="th r-poor" style="--at:{m_poor_h}"></div>
    </div></div>
</div>
```

The daily values and heights are the `daily` fields `lcp_ms`/`lcp_h`, `inp_ms`/`inp_h` and `cls`/`cls_h`; the threshold positions are `lcp_good_h`, `lcp_poor_h` and so on. Wrap the three rows in `<div class="body"><div class="main">…</div>{notes}</div>`.

## 5 · Top pages

Kicker `Top pages`, headline: the Top Pages headline. One row per `pages` row; with none, one row `<td colspan="7" class="empty">No page loads recorded.</td>`.

```html
<div class="body"><div class="main"><div class="card"><div class="card-h"><h3>Busiest pages</h3><span class="card-note">p75 per page · errors per page load</span></div>
  <table class="tbl"><thead><tr><th style="width: 28%">Page</th><th style="width: 18%">Visits</th><th class="n">LCP</th><th class="n">INP</th><th class="n">CLS</th><th class="n">Req. errors</th><th class="n">JS errors</th></tr></thead>
  <tbody>
    <tr><td title="{page}"><code>{page}</code></td><td class="bc"><span class="bc-bar" style="width: {visits_w}%"></span><span class="bc-v">{visits}</span></td><td class="n"><span class="vchip r-{lcp_rating}">{lcp_ms}</span></td><td class="n"><span class="vchip r-{inp_rating}">{inp_ms}</span></td><td class="n"><span class="vchip r-{cls_rating}">{cls}</span></td><td class="n">{request_errors_per_load}</td><td class="n">{js_errors_per_load}</td></tr>
  </tbody></table></div></div>{notes}</div>
```

## 6 · Error trends

Kicker `Errors`, headline: the Errors headline. One `<span>` per `error-rates` row and per `error-events` row.

```html
<div class="body"><div class="main">
  <div class="card"><div class="card-h"><h3>Sessions with an error</h3><div class="legend"><span class="lg"><span class="sw s3"></span>Request error</span><span class="lg"><span class="sw s4"></span>JS error</span></div></div>
    <div class="cols" style="--ch: 200px">
      <span title="{day} · Request error {request_error_pct} · JS error {js_error_pct}"><i class="s3" style="--h:{request_error_h}"></i><i class="s4" style="--h:{js_error_h}"></i></span>
      …
    </div>
    <div class="cols-x"><span>{first day}</span><span>{last day}</span></div></div>
  <div class="card"><div class="card-h"><h3>Error events per day</h3><div class="legend"><span class="lg"><span class="sw s3"></span>Request error</span><span class="lg"><span class="sw s4"></span>JS error</span></div></div>
    <div class="cols" style="--ch: 180px">
      <span title="{day} · Request errors {request} · JS errors {js}"><i class="s3" style="--h:{request_h}"></i><i class="s4" style="--h:{js_h}"></i></span>
      …
    </div>
    <div class="cols-x"><span>{first day}</span><span>{last day}</span></div></div>
</div>{notes}</div>
```

The "Sessions with an error" bars are side by side in meaning but stacked on the slide: write the rate in each `title` so the exact values stay readable.

## 7 · Top errors

Kicker `Errors · detail`, headline `The errors behind the trend`. `.body` gets the class `two`:

```html
<div class="body two">
  <div class="card"><div class="card-h"><h3>JavaScript exceptions</h3></div><table class="tbl"><thead><tr><th style="width: 24%">Count</th><th>Exception</th></tr></thead><tbody>
    <tr><td class="bc"><span class="bc-bar" style="width: {count_w}%"></span><span class="bc-v">{count}</span></td><td title="{type}: {message}"><b>{type}</b> {message}</td></tr>
  </tbody></table></div>
  <div class="card"><div class="card-h"><h3>Failed requests</h3></div><table class="tbl"><thead><tr><th style="width: 24%">Count</th><th>Request</th></tr></thead><tbody>
    <tr><td class="bc"><span class="bc-bar" style="width: {count_w}%"></span><span class="bc-v">{count}</span></td><td title="{method} {status} {host}{path}"><span class="status{ s4xx when status is 4xx}">{status}</span> <span class="method">{method}</span> <code>{path}</code></td></tr>
  </tbody></table></div>
</div>
```

With no rows, one row `<td colspan="2" class="empty">No JavaScript exceptions recorded.</td>` (or `No failed requests recorded.`).

## 8 · Method

Kicker `Method`, headline `How to read this review`. `.body` gets the class `two`:

```html
<div class="body two">
  <div class="card"><div class="card-h"><h3>About this review</h3></div><dl class="facts">
    <dt>Application</dt><dd>{FRONTEND}</dd><dt>Period</dt><dd>{kpis.month}, full calendar month (UTC)</dd>
    <dt>Source</dt><dd>Dynatrace Real User Monitoring</dd><dt>Generated</dt><dd>{today, YYYY-MM-DD}</dd>
    <dt>Sampling</dt><dd>{"None" or "Event-based figures sampled 1:N; rates and shares are unaffected"}</dd></dl>
    <p class="fine">This review is a snapshot. Figures do not update after it is generated.</p></div>
  <div class="card"><div class="card-h"><h3>Core Web Vitals</h3></div><table class="tbl"><thead><tr><th style="width: 58%">Metric</th><th class="n">Good</th><th class="n">Poor</th></tr></thead><tbody>
    <tr><td><b>LCP</b> Main content appears</td><td class="n"><span class="vchip r-good">&lt; 2.5s</span></td><td class="n"><span class="vchip r-poor">≥ 4s</span></td></tr>
    <tr><td><b>INP</b> Responds to a click</td><td class="n"><span class="vchip r-good">&lt; 200ms</span></td><td class="n"><span class="vchip r-poor">≥ 500ms</span></td></tr>
    <tr><td><b>CLS</b> Layout stays still</td><td class="n"><span class="vchip r-good">&lt; 0.1</span></td><td class="n"><span class="vchip r-poor">≥ 0.25</span></td></tr>
  </tbody></table>
  <p class="fine">Each figure is the 75th percentile (p75): three in four page loads were at least this good. These are Google’s thresholds.</p></div>
</div>
```
