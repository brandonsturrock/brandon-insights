# Viewer (plain DOM, runs in Dynatrace Pages)

The page runs in the Pages sandbox, so no libraries: no React, no Strato components, no web fonts, no network, no storage
(it throws), no downloads (copy to the clipboard instead), and no `prefers-color-scheme` (Pages sets `html[data-theme]`).
The dt-pages skill's `references/coding-rules.md` has the full list.

- `dom.ts` is the whole framework: `h()` builds elements, `local()` keeps UI state by key, `start()` rebuilds the page after
  every change. Give inputs that re-render while typing a `data-k` key (focus and caret survive), and scroll boxes `data-scroll`.
- `ui.ts` holds the controls (button, input, tabs, modal, table with sort / select / expand / pages). Reuse them.
- Never `innerHTML`: text goes in through `h()` children (text nodes).
- Colours: `styles.css` only, every one through a `var(--…)` with a light value on `:root` and a dark one on
  `html[data-theme="dark"]` (the Strato palette from the insights-toolkit decks' `strato.css`).
- Pure logic stays in `lib/` (tested); heavy derived data goes through `memo()`.
