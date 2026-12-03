## Executive summary

- **The page passes all three Core Web Vitals.** For three in four visitors the main image appears within 1.00s, taps get a response in 104ms, and the layout barely moves while loading.
- **Almost all of the wait happens after the server has answered.** The server starts responding in 92.5ms; the page then spends 919ms (p75) running its own code and fetching the main image before it can paint it.
- **The headroom is front-end work on how the main image loads**, plus trimming start-up script work. The server and hosting need no changes.

## Analyst notes

- **The main image is requested late because code, not the HTML, asks for it.** The LCP element is a `blob:` image: the page fetches it from `/api/images/` with `fetch()` and builds it in script, so the browser cannot find or prioritise it early. Render it as a plain `<img>` with `fetchpriority="high"`. This targets the 919ms element render delay (p75), the largest LCP part.
- **The browser is too busy to paint at the moment the image is ready.** Long tasks (stretches where the browser cannot respond) occur on 100% of loads, 6 per load at p75. In the example action, a 108ms task starts at 817ms, just before LCP at 1.00s. The URLs suggest Next.js; hydration in the `_app` and `framework` chunks is the candidate. Splitting that work moves LCP and INP.
- **Google Fonts styles hold up the first paint on most loads.** `fonts.googleapis.com/css2` is render-blocking (styles the browser must finish before showing anything) on every request and present on 77% of loads. It is the only third party. Self-host the font CSS, or load it non-blocking with `font-display: swap`. The cost is small today (60ms p75) but sits on every visit's critical path.
- **The slowest resource is not slowing the page.** `/flagservice/flagd.evaluation.v1.Service/EventStream` tops the slow-resources finding at 1.10s p75 because it is a feature-flag stream that stays open by design. Exclude it from resource-timing thresholds rather than optimise it.
- **Product images are heavier than they need to be.** The eight heaviest resources are `/api/images/` files, led by `RedFlashlight.jpg` (369.9 KB p75) and `Banner.png` (354.4 KB). Resize them to display size and serve WebP or AVIF. In the sampled load, though, the banner spent 309 ms of its 319 ms waiting for `/api/images/` to answer and 8 ms downloading: for LCP, the image API's response time matters more than file size.
