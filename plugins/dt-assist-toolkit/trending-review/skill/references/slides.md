# Slides

The deck has these 6 slides, in this order, each a `<section class="slide" aria-label="…">` inside the deck shell's `.stage`. Copy the markup and fill every `{…}` from the query results (`{traffic.period}` is the `period` field of the `traffic` rows). Use only the classes shown here and in the theme's `theme-components` block.

`LAST` is the last `traffic` row and `PREV` the row before it; `CWV` is the last `cwv-monthly` row.

## Formatting

| Value | Write |
|---|---|
| Counts (`sessions`, `navigations`, `visits`, `latest_visits`) | Thousands separators: `1,931,043` |
| Milliseconds (`*_ms`) | Under 1000: `740ms`. From 1000: seconds with 2 decimals, `1.24s` |
| `cls`, `month_cls` | 3 decimals: `0.050` |
| `*_pct` | 1 decimal and `%`: `42.1%` |
| A null or missing value | `—`, with `r-none` where a rating class goes |
| `*_rating` | The class `r-<rating>` (`r-good`, `r-ni`, `r-poor`, `r-none`), and as a label: Good, Needs improvement, Poor, Not measured |
| `*_h`, `*_at` heights | Copy exactly into `--h:` / `--at:` (`0.42`) |

**Deltas** (`{delta …}` below): `<span class="delta better">▲ 9.3%</span>` with the sign of the change as ▲ (up) or ▼ (down) and the absolute value. The class says what it means:
- sessions, navigations: up is `better`, down is `worse`;
- under 1.0% either way: `flat`, and the arrow is `≈`.
If the change is null, write `<span class="vs">—</span>` in a table cell and leave the delta out elsewhere.

**Charts:** one `<span>` per row. Leave out an `<i>` whose height is null or 0.

`{page n}` is the slide number.

## Every content slide (2–6)

```html
<section class="slide" aria-label="{slide name}">
  <div class="topbar"><span class="crumb">Business Insights · Six-Month Trend · {FRONTEND}</span><span class="tb-period">{traffic.period}</span></div>
  <div class="head"><div class="kicker"><span class="kn">{page n}</span>{kicker}</div><h2 class="headline">{headline}</h2></div>
  <div class="body">…</div>
  <div class="foot"><span>Real User Monitoring · {FRONTEND}</span><span class="pg">{page n} / 6</span></div>
</section>
```

The "What it means" column, last inside `.body` on slides 3–5:

```html
<aside class="notes"><h3>What it means</h3><ul><li><strong>{lead}</strong> {evidence}</li>…</ul></aside>
```

Each `<li>` is one findings bullet, with `**bold**` as `<strong>` and `` `code` `` as `<code>`.

## 1 · Title

```html
<section class="slide s-title" aria-label="Title">
  <div class="t-main"><div class="t-kind">Six-Month Digital Experience Trend</div><h1 class="t-name">{FRONTEND}</h1><div class="t-period">{traffic.period}</div></div>
  <div class="t-meta"><span>Real User Monitoring</span><span>Prepared by Dynatrace Business Insights</span><span>Generated {today, YYYY-MM-DD}</span></div>
</section>
```

## 2 · Executive summary

Kicker `Executive summary`, headline `Six months at a glance`. `.body` gets the class `full`. For metric `m` (`lcp`, `inp`, `cls`), the value is `CWV.m_ms` (`CWV.cls` for CLS):

```html
<div class="body full"><div class="main">
  <div class="kpis">
    <div class="kpi"><div class="kpi-l">Sessions<span>{LAST.month_year}</span></div><div class="kpi-v">{LAST.sessions}</div><div class="kpi-f">{delta LAST.sessions_change_pct}<span class="vs">vs {PREV.month}</span></div></div>
    <div class="kpi"><div class="kpi-l">Navigations<span>{LAST.month_year}</span></div><div class="kpi-v">{LAST.navigations}</div><div class="kpi-f">{delta LAST.navigations_change_pct}<span class="vs">vs {PREV.month}</span></div></div>
    <div class="kpi m r-{CWV.lcp_rating}"><div class="kpi-l">LCP<span>Main content appears</span></div><div class="kpi-v">{CWV.lcp_ms}</div><div class="kpi-f"><span class="chip">{label}</span><span class="vs">{CWV.month_year}</span></div></div>
    <div class="kpi m r-{CWV.inp_rating}"><div class="kpi-l">INP<span>Responds to a click</span></div><div class="kpi-v">{CWV.inp_ms}</div><div class="kpi-f"><span class="chip">{label}</span><span class="vs">{CWV.month_year}</span></div></div>
    <div class="kpi m r-{CWV.cls_rating}"><div class="kpi-l">CLS<span>Layout stays still</span></div><div class="kpi-v">{CWV.cls}</div><div class="kpi-f"><span class="chip">{label}</span><span class="vs">{CWV.month_year}</span></div></div>
  </div>
  <ol class="story">
    <li><span class="story-k">Traffic</span><span class="story-h">{Traffic headline}</span><span class="story-n">Slide 3</span></li>
    <li><span class="story-k">Core Web Vitals</span><span class="story-h">{Core Web Vitals headline}</span><span class="story-n">Slide 4</span></li>
    <li><span class="story-k">Browser &amp; device</span><span class="story-h">{Browser &amp; Device headline}</span><span class="story-n">Slide 5</span></li>
  </ol>
</div></div>
```

## 3 · Traffic

Kicker `Traffic`, headline: the Traffic headline. One `<span>` per `weekly` row, oldest first; one table row per `traffic` row.

```html
<div class="body"><div class="main">
  <div class="card"><div class="card-h"><h3>Weekly sessions</h3></div>
    <div class="cols" style="--ch: 110px">
      <span title="Week of {week} · {sessions} sessions"><i class="s1" style="--h:{sessions_h}"></i></span>
      …
    </div>
    <div class="cols-x"><span>{first week}</span><span>{middle week}</span><span>{last week}</span></div>
  </div>
  <div class="card"><div class="card-h"><h3>By month</h3><span class="card-note">change on the month before</span></div><table class="tbl">
    <thead><tr><th>Month</th><th class="n">Sessions</th><th class="n">Change</th><th class="n">Navigations</th><th class="n">Desktop share</th></tr></thead>
    <tbody>
      <tr><td>{month_year}</td><td class="n">{sessions}</td><td class="n">{delta sessions_change_pct}</td><td class="n">{navigations}</td><td class="n">{desktop_pct}</td></tr>
    </tbody></table></div>
</div>{notes}</div>
```

## 4 · Core Web Vitals

Kicker `Core Web Vitals`, headline: the Core Web Vitals headline. Three rows, for `lcp` (LCP, Largest Contentful Paint), `inp` (INP, Interaction to Next Paint) and `cls` (CLS, Cumulative Layout Shift). For metric `m`, with one `tier-leg` entry per `cwv-monthly` row and one `<span>` per `weekly` row:

```html
<div class="card mrow r-{CWV.m_rating}">
  <div><div class="mrow-k">{LCP} <span>{Largest Contentful Paint}</span></div><div class="mrow-v">{CWV value}</div><div class="mrow-f"><span class="chip">{label}</span><span class="vs">{CWV.month_year}</span></div></div>
  <div><div class="mini-h">Monthly p75</div>
    <div class="tier-leg" style="grid-template-columns: 1fr 1fr; column-gap: 24px">
      <div class="r-{m_rating}"><span class="sw"></span>{month}<b>{month value}</b></div>
      …
    </div></div>
  <div><div class="mini-h">Weekly p75</div>
    <div class="cols" style="--ch: 140px">
      <span title="Week of {week} · {weekly value}"><i class="s1" style="--h:{m_h}"></i></span>
      …
      <div class="th r-good" style="--at:{m_good_h}"></div><div class="th r-poor" style="--at:{m_poor_h}"></div>
    </div></div>
</div>
```

The values are `lcp_ms`, `inp_ms` and `cls`; the weekly heights `lcp_h`, `inp_h` and `cls_h`; the threshold positions `lcp_good_h`, `lcp_poor_h` and so on (the same on every `weekly` row). Wrap the three rows in `<div class="body"><div class="main">…</div>{notes}</div>`.

## 5 · Browser & device

Kicker `Browser & device`, headline: the Browser & Device headline. `browsers` has one row per panel and month, panels busiest first: one table row per `panel`, in that order, with one `<span>` per month in its chart. The chips are the panel's latest month (`lcp_ms`, `inp_ms`, `cls`, the same on each of its rows). With no rows, one row `<td colspan="7" class="empty">No browser data for this period.</td>`.

```html
<div class="body"><div class="main"><div class="card"><div class="card-h"><h3>Top browsers and devices</h3><span class="card-note">by {LAST.month} visits · chips show {LAST.month} p75</span></div>
  <table class="tbl"><thead><tr><th style="width: 24%">Browser · device</th><th style="width: 14%">Visits, 6 months</th><th class="n">{LAST.month} visits</th><th class="n">Share</th><th class="n">LCP</th><th class="n">INP</th><th class="n">CLS</th></tr></thead>
  <tbody>
    <tr><td title="{panel}">{panel}</td>
      <td><div class="cols" style="--ch: 44px"><span title="{month} · {visits} visits"><i class="s1" style="--h:{visits_h}"></i></span>…</div></td>
      <td class="n">{latest_visits}</td><td class="n">{share_pct}</td>
      <td class="n"><span class="vchip r-{lcp_rating}">{lcp_ms}</span></td><td class="n"><span class="vchip r-{inp_rating}">{inp_ms}</span></td><td class="n"><span class="vchip r-{cls_rating}">{cls}</span></td></tr>
  </tbody></table>
  <p class="fine">Share is of the visits shown here.</p></div></div>{notes}</div>
```

## 6 · Method

Kicker `Method`, headline `How to read this review`. `.body` gets the class `two`:

```html
<div class="body two">
  <div class="card"><div class="card-h"><h3>About this review</h3></div><dl class="facts">
    <dt>Application</dt><dd>{FRONTEND}</dd><dt>Period</dt><dd>{traffic.period}, six full calendar months (UTC)</dd>
    <dt>Source</dt><dd>Dynatrace Real User Monitoring</dd><dt>Generated</dt><dd>{today, YYYY-MM-DD}</dd></dl>
    <p class="fine">Monthly and weekly figures are blended across devices. This review is a snapshot. Figures do not update after it is generated.</p></div>
  <div class="card"><div class="card-h"><h3>Core Web Vitals</h3></div><table class="tbl"><thead><tr><th style="width: 58%">Metric</th><th class="n">Good</th><th class="n">Poor</th></tr></thead><tbody>
    <tr><td><b>LCP</b> Main content appears</td><td class="n"><span class="vchip r-good">&lt; 2.5s</span></td><td class="n"><span class="vchip r-poor">≥ 4s</span></td></tr>
    <tr><td><b>INP</b> Responds to a click</td><td class="n"><span class="vchip r-good">&lt; 200ms</span></td><td class="n"><span class="vchip r-poor">≥ 500ms</span></td></tr>
    <tr><td><b>CLS</b> Layout stays still</td><td class="n"><span class="vchip r-good">&lt; 0.1</span></td><td class="n"><span class="vchip r-poor">≥ 0.25</span></td></tr>
  </tbody></table>
  <p class="fine">Each figure is the 75th percentile (p75): three in four page loads were at least this good. These are Google’s thresholds.</p></div>
</div>
```
