## Traffic
Headline: Traffic dipped a fifth over the summer and recovered in November
- **Visits fell a fifth in July and stayed there through October.** Sessions dropped from 641,031 in June to about 500,000 a month, then rebounded 28% to 647,809 in November.
- **Every measured visit is desktop.** Desktop share was 100% in all six months.

## Core Web Vitals
Headline: A late-August regression made clicks slow until November
- **Clicks were slow for ten weeks, then recovered.** Responsiveness (INP, time to respond to a click) jumped from 89ms to 919ms the week of Aug 18 and stayed poor until late October.
- **Layout jumps started the same week.** Layout shift (CLS) rose from 0.016 to 0.209 and settled again by Nov 3.
- **Main content stayed fast**, peaking at 1.69s against the 2.5s good mark.

## Browser & Device
Headline: Every browser saw the same regression and the same recovery
- **No browser lags behind.** Firefox, Safari, Edge and Chrome all had INP of 1.74–1.76s in October and 87–88ms in November, which points to a site-side cause, not a browser one.
- **Visits are spread evenly.** Firefox, Safari and Edge each carry 166,000–173,000 November visits; Chrome has 114,172.

## Next Steps
- **Look for a release the week of Aug 18.** Responsiveness and layout shift worsened together that week, which makes it the candidate starting point.
- **Keep what fixed it.** Check what changed the weeks of Oct 27 and Nov 3 so the fix isn't undone.
- **Watch weekly INP.** A jump past 200ms should be caught within a week, not after ten.
