---
name: third-party-analysis
description: Use when Brandon asks to analyze a public web page with free outside tools — "run third-party analysis on <url>", "PageSpeed and urlscan this page", "what do the free tools say about <site>", "external audit of <url>" — or wants one report covering a page's real-user Core Web Vitals, Lighthouse, third-party scripts, accessibility, security headers, TLS, HTML validity and green hosting. Not for Dynatrace RUM data; that's full-page-analysis.
---

# Third-party analysis

Collects free third-party analyses of one URL and builds a single self-contained, Dynatrace-branded HTML page with four tabs: Overview, Performance, Accessibility and security, and Design. A Dynatrace SE sends it to a prospect, so it stays short: each tab fits about one screen.

Paths below are relative to this skill's folder. Run each stage, then print one line for it and nothing else: the report says the rest.

## Keys

Keys come from the `work-tokens` keychain, the same one the `token` shell function reads.

| Source | Keychain name | Needed |
|---|---|---|
| Chrome UX Report API | `crUX` | Yes |
| PageSpeed Insights API | `pagespeed` | Yes |
| urlscan.io | `urlscan` | Yes |
| WebPageTest | `wpt` | No. It needs a paid Catchpoint API plan, and the source shows as unavailable without one. |

Observatory, SSL Labs, the W3C Nu checker and Green Web Foundation need no key. A missing key makes only its source unavailable. To add a key, the user copies it and runs this, so the key never enters the chat:

```bash
security add-generic-password -s <name> -a "$USER" -w "$(pbpaste)" ~/Library/Keychains/work-tokens.keychain-db
```

## 1. Collect

```bash
DIR=/tmp/tpa-<host>-<yyyy-mm-dd>
node scripts/collect.mjs '<url>' --out "$DIR"
```

This takes one to three minutes. PSI and SSL Labs are the slow ones. Each source writes `raw/<id>.json`, or `raw/<id>.error.txt` with the reason it is unavailable. A failed source never stops the run. The urlscan scan is submitted as `unlisted`, so it stays out of urlscan's public feed.

Line: `Collected N of 11 sources.`

## 2. Read the context

```bash
node scripts/build.mjs --data "$DIR" --print-context
```

Read every number you write from this digest, not from the raw JSON.

- **First-party domains.** The site's apex domain counts as first party automatically. Check `thirdParty.domains` for other domains the site owns, such as its own CDN (`dt-cdn.net` for dynatrace.com). Pass them with `--first-party a.net,b.com` in steps 2 and 4. Ask the user only when ownership isn't clear from the domain name.
- **Screenshots.** View `$DIR/psi-mobile.jpg` and `$DIR/psi-desktop.jpg` with Read. These are the two screenshots the Design tab shows.

## 3. Write findings

Write `$DIR/findings.md` with exactly these three sections. The build fails if Summary has more than four bullets, What to fix first has other than three actions, or Design review has more than four bullets.

```markdown
## Summary

- **<Claim in one sentence.>** <Evidence with numbers, then what it means.>

## What to fix first

1. **<Action.>** <The evidence, and the expected effect.>

## Design review

- **<Observation.>** <What on the page shows it, and its effect on a visitor.>
```

- **Summary:** up to four bullets, most important first. Keep each bullet near 50 words so the Overview tab fits one screen. Each bullet makes a claim, backs it with numbers from the digest, and says what it means. Connect sources where they explain each other. For example, a large gap between field LCP and lab LCP says something about the visitors' devices, and `lab.mobile.thirdPartyCost` shows which scripts drive blocking time when bytes alone don't. Compare the page with the whole site (`crux.originAssessment`). Never invent a number or a benchmark.
- **Trends:** describe a trend as the net change between two named windows, such as "up 277 ms from the 28 days to 27 June". Read the whole series before you call a change steady or every week; one dip makes it false.
- **What to fix first:** exactly three numbered actions, highest impact first. Name the file, script, header or element from the digest's `examples`, and say what the fix changes.
- **Design review:** up to four bullets drawn only from the two PageSpeed screenshots, since those are what the reader sees. Cover the message and calls to action above the fold, competing elements, imagery, the consent banner if visible, and differences between mobile and desktop. Name the specific element.
- Follow `technical-writing` and `unslop` if they are installed.

## 4. Build

```bash
OUT=~/Downloads/third-party-analysis-<host>-<yyyy-mm-dd>.html
node scripts/build.mjs --data "$DIR" --findings "$DIR/findings.md" --first-party <domains> --out "$OUT"
```

Add `--prepared-by "<name>, <team>"` so the prospect knows whom to ask. Each tab has its own URL hash (`#overview`, `#performance`, `#accessibility-security`, `#design`) for linking or screenshots.

Line: `Report: <path>`

## 5. Check

```bash
node scripts/check.mjs --data "$DIR" --report "$OUT"
```

The check reads values straight from `raw/*.json` and compares them with every tagged number in the report, both the stored value and the text a reader sees. It also fails unless all four tab panels have content. Fix every `FAIL` before you hand the report over.

Line: `Check: N values match raw data.`

Then `open "$OUT"`.
