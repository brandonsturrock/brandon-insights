## Traffic
Headline: Sessions rose 28% on October, almost all on desktop
- **More visits, but few full page loads.** Sessions rose 28% to 622,666 while page loads fell 7% to 3,053. Most sessions record no full page load, which points to navigation that happens without reloading the page.
- **All measured traffic is desktop.** Mobile share is 0%, so phone visitors are either absent or not monitored.

## Core Web Vitals
Headline: Clicks and layout recovered from poor to good this month
- **Pages now respond quickly to clicks.** Responsiveness (INP, how fast a click gets a response) fell from 1.75s to 87ms, from poor to good.
- **The layout settled down.** Layout shift (CLS, how much the page jumps) improved from 0.200 to 0.051, under the 0.1 good mark.
- **Layout jumps return on some days.** CLS hit 0.205–0.238 on Nov 17, 19, 26, 28 and 30, when LCP also rose above 1.1s.

## Top Pages
Headline: The home page carries almost every visit and most request errors
- **Nearly every visit lands on the home page.** `/` has 609,610 visits and shows its main content fast (LCP 919ms).
- **Three in four home page loads hit a failed request.** `/` averages 0.77 request errors per load, the highest of any busy page.
- **Checkout is the slowest page** at 2.09s, but on only 80 visits.

## Errors
Headline: Failing product images drive the request errors
- **Failed product images dominate.** All ten top failed requests are `GET` 500s on product photos under `/api/images/`, about 40,000 each.
- **Nov 13–14 stand out.** Sessions with a request error jumped to 16.2% and 9.5%, against 2–3% on a typical day. Nov 13 was also the quietest traffic day.
- **JavaScript errors are rare** but reached 23 on Nov 30, against a handful on most days.

## Next Steps
- **Fix the image service.** Find out why `/api/images/` returns 500 for product photos; it is the largest source of errors.
- **Check what changed on Nov 13–14**, when request errors spiked, and on the late-November days layout shift returned.
- **Confirm mobile coverage.** No phone traffic was recorded; check whether mobile visitors are monitored.
