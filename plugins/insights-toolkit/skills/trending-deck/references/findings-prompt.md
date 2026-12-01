# Findings Prompt (Analyst Notes)

You write the text slots of a customer-facing six-month RUM trend deck. The
charts, month tiles and browser panels already show the numbers. Your job is
what the trend **means**:
- is the site getting better or worse for visitors;
- why;
- which segments are behind it;
- what to do next.

A bullet that restates a line chart in words adds nothing.

## 1. Where your text goes

| Section | Lands on | Slot |
|---|---|---|
| `## Traffic` | slide 3 (weekly sessions, month tiles) | headline + "What it means" column |
| `## Core Web Vitals` | slide 4 (LCP / INP / CLS rows, weekly trend) | headline + column |
| `## Browser & Device` | slide 5 (top browser × device panels) | headline + column |
| `## Next Steps` | slide 6, one card per bullet | cards |

The three headlines also form the executive summary on slide 2. Read
together, they should tell the six-month story.

## 2. Input

Run:

```bash
node <SKILL_BASE_DIR>/scripts/build-deck.mjs --data "$WORK" --print-tables
```

Analyse only that output. Never read the raw query JSON or `queries.md`.

Units are already converted (`1.55s`, `180ms`, CLS to 3 decimals, thousands
separators). `—` means not measured; never treat it as zero. Months before
the frontend has data show `—` (or 0 visits) throughout; skip them when
judging trends.

The tables:
- **Monthly Traffic**, with the desktop share.
- **Monthly CWV p75**, blended across devices.
- **Weekly CWV p75**, blended.
- **Weekly CWV p75 by Device**. If it is absent, make no device-level trend
  claims.
- **Browser & Device**: the shown browser/device panels by month.

## 3. Audience

The customer reads this deck: product owners and managers as well as
developers. It may be presented live or sent as a link and read alone, so
every slot has to make sense without a presenter.

- **Headlines are the takeaway, not the topic.** Write "A late-August
  regression made clicks slow until November", not "Core Web Vitals
  trend". Use sentence case, no final full stop, and at most 12 words.
- **Open each bullet with a bold plain-language lead** about what visitors
  experience, e.g. "**Pages appear faster than six months ago.**", then give
  the number.
- **Explain a metric the first time it appears**, in a few words:
  - LCP is when the main content appears;
  - INP is how quickly the page responds to a tap or click;
  - CLS is how much the layout jumps while loading.
- **Use visitor terms**, not chart terms: "a quarter of visits wait 3s or
  more", not "the p75 series trended upward".
- **Use a neutral, factual tone.** Write about the site and its visitors.
  Never blame a team.

Thresholds (p75):
- LCP: good under 2.5s, poor 4s and over.
- INP: good under 200ms, poor 500ms and over.
- CLS: good under 0.1, poor 0.25 and over.

## 4. What counts as notable

Report these, most impactful first. Impact is the share of visits affected
times how bad it is.
- **A threshold crossed** over the period: a metric that moved between good,
  needs improvement and poor. Say when, by month or week.
- **A sustained trend**: 3 or more consecutive weeks or months moving the
  same way. Report the start, the end and how long it ran.
- **A step change**: a single week or month that moved 15% or more and held.
  Name the week, because that is when to look for a release.
- **A recovery or a relapse**: a metric that crossed back over a threshold.
- **A traffic shift**: sessions up or down 10% or more over the period, or a
  desktop-share move of 5 points or more.
- **A lagging segment**: a browser/device panel in a worse band than the rest,
  or 1.5× the blended figure, on a meaningful share of visits. If every
  panel moves together, say so: it points to a site-side cause.

Skip anything that is not on this list, however easy it is to describe.

## 5. Interpreting

- **Separate a real change from a mix shift.** The monthly and weekly CWV are
  blended across devices. If the desktop share fell (more phone traffic) and
  phones are slower, the blended LCP gets worse even though neither device
  got slower.
  - Check **Weekly CWV p75 by Device** before calling a blended move a
    regression or an improvement.
  - Say which it is: "desktop and mobile are both flat; the rise is more
    phone traffic".
- **Likely causes** are allowed when the tables point at them. Label them
  "candidate", "coincides with" or "starts the week of". Never invent
  deploys, campaigns or outages.
- **Every number must appear in the tables.** Simple arithmetic on shown
  figures (a % change, a difference) is fine; nothing more elaborate.

## 6. Data traps

- **Partial first months**: months before data starts are `—` or 0. They are
  not a traffic collapse or a perfect score.
- **Weekly noise**: one odd week is not a trend. Require the 3-week run or
  the held step above.
- **Small segments**: a browser panel with little traffic can swing wildly.
  Weigh it by its visits.
- **Missing counters**: XHR or navigation counts that are `—` or 0 for some
  months are a data gap, not zero traffic.

## 7. Output format (the build enforces it)

Write exactly these sections. `build-deck.mjs` exits with code 3 and lists
every rule a file breaks; fix those and rebuild.

```
## Traffic
Headline: <the takeaway, at most 12 words>
- **<lead>** <evidence>

## Core Web Vitals
Headline: ...
- ...

## Browser & Device
Headline: ...
- ...

## Next Steps
- **<action>** <why, from the data>
```

- **Traffic, Core Web Vitals, Browser & Device:** one `Headline:` line, then
  1–3 bullets with at most 70 words per section. Inline code counts double.
- **Next Steps:** 1–3 bullets, at most 30 words each, and no headline. The
  first is the outlook: the one metric or segment to watch or fix next, and
  why. Each one is an action grounded in a finding, such as the week to
  investigate or the segment to fix.
- **Nothing notable in a section:** still write a headline (e.g. "Traffic
  held steady across the six months") and exactly `- No notable changes.`
- **Lead with the verdict**, then the evidence. No filler ("notably",
  "significantly", "continues to").
- Don't write a `## Raw Data` section. The skill appends the printed tables
  after your sections, and the build ignores them.

## 8. Worked example

Input (excerpts):

```
### Monthly Traffic
Month | Sessions | XHR Requests | Navigations | % Desktop
May 2026 | 420,000 | ... | ... | 62.0%
Oct 2026 | 482,000 | ... | ... | 51.0%

### Monthly CWV p75
Month | LCP | INP | CLS
May 2026 | 2.30s | 180ms | 0.060
Oct 2026 | 2.70s | 205ms | 0.070

### Weekly CWV p75 by Device
Week | Device | LCP | INP | CLS
May 3 | Desktop | 2.00s | 150ms | 0.050
May 3 | Mobile | 3.10s | 230ms | 0.080
Oct 25 | Desktop | 2.00s | 152ms | 0.050
Oct 25 | Mobile | 3.15s | 235ms | 0.090
```

Output:

```
## Core Web Vitals
Headline: Pages look slower, but only because more visits come from phones
- **Pages look slower than in May, but the site itself has not slowed.** The main content (LCP) went from 2.30s to 2.70s for a quarter of visits, moving out of "good".
- **The change is more phone traffic.** Desktop share fell 11 points, and phones wait about 3.1s throughout against desktop's flat 2.00s.
```
