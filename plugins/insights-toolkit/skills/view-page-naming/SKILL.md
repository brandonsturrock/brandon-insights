---
name: view-page-naming
description: Use when Dynatrace RUM view or page names (view.name, page.name) of any web frontend fragment into too many distinct values — IDs or random codes in the path, one page per product, article, category or listing, language, region, version or A/B variant folders, one page under several names (case, extension, index page, old and new paths) — or when the user asks for OpenPipeline placeholder or merge rules for view or page names.
---

# View and page name cleanup

dtctl query → Claude reads a digest and suggests placeholders and merges → one self-contained HTML page, pushed to Dynatrace Pages, where the user reviews them alongside the page's built-in recommendations, adds their own, and exports OpenPipeline processors.

Scope: placeholders for three kinds of path section: **identifiers**, **collection members** (category / item pages) and **variants** (language, region, version, test arm); and **merges** of names that are one page. Never split or rename by query strings or `#` fragments: Dynatrace captures those itself (`view.url.query`, `view.url.fragment`). Non-digit values inside part of a section are ignored.

**Paths:** `<SKILL_BASE_DIR>` is this skill's directory; it holds `scripts/` and `viewer/dist/`. Shell state does not persist between Bash calls: write literal values for `<CONTEXT>`, `<PUBLISH>`, `<FRONTEND>`, `<OUT>` in every command.

**Auth:** any dtctl error mentioning a token or authentication → note `dtctl config current-context`, run `dtctl auth login --context <CONTEXT>`, wait for the browser login, then switch back with `dtctl config use-context <noted>` (login activates the context it logs into), and retry.

## 1. Context and frontend

```bash
dtctl config get-contexts && node --version && ls <SKILL_BASE_DIR>/viewer/dist/viewer.js <SKILL_BASE_DIR>/viewer/dist/lib.mjs
```
Missing dtctl / node / bundle: tell the user (`/tools:setup`; bundle: `node <SKILL_BASE_DIR>/viewer/build.mjs`) and stop.

One context: use it for both. Several: one `AskUserQuestion` with two questions (current first, "(current)"): **Data** sets `CONTEXT`, the tenant queried; **Publish** sets `PUBLISH`, the tenant the Page is created on, first option "Same as data (Recommended)". Pass `--context <CONTEXT>` to every query and `--context <PUBLISH>` to the push; never change the active context. Environment URL: `dtctl config describe-context <CONTEXT> --plain`.

Frontend named by the user: use it. Otherwise list and ask (top 4, "Other" lets them type one):
```bash
dtctl query 'fetch user.events, from: now()-7d | filter characteristics.has_view_summary | summarize views=count(), by: {frontend.name} | sort views desc | limit 10' --context <CONTEXT> -o csv
```
`OUT` = `$HOME/Downloads/<frontend slug>-view-naming` (slug: lowercase, runs outside `[a-z0-9.-]` → `-`); `mkdir -p`.

## 2. Query

Timeframe: last 7 days unless the user says otherwise. On large frontends that is hundreds of GB for 7 days: say so and offer 1 day when the frontend has more than ~100k views/day (from the list above). A frontend name containing `"` must be escaped as `\"` in `--set`.

```bash
node -e 'const t=new Date(),f=new Date(t-7*864e5);console.log(f.toISOString(),t.toISOString())'
dtctl query -f <SKILL_BASE_DIR>/views.dql --set frontend='<FRONTEND>' --default-timeframe-start <FROM> --default-timeframe-end <TO> --context <CONTEXT> -o json --max-result-records 500000 > <OUT>/views.json
```
One row per view.name × page.name (count = views). No rows: the frontend has no views in that window; stop.

Large results are a pointer (`"kind":"result-file"`) into dtctl's cache, which gets cleaned, with columns that are the same on every row hoisted into `constant`. Keep a copy with those columns put back into each row, and use it from here on (`DATA` = `<OUT>/views.jsonl` when it printed `copied`, else `<OUT>/views.json`):
```bash
node -e 'const fs=require("fs"),r=JSON.parse(fs.readFileSync(process.argv[1],"utf8")).result;if(r&&r.kind==="result-file"){const c=r.constant||{};fs.writeFileSync(process.argv[2],fs.readFileSync(r.path,"utf8").split("\n").filter((l)=>l.trim()).map((l)=>JSON.stringify({...c,...JSON.parse(l)})).join("\n")+"\n");console.log("copied")}' <OUT>/views.json <OUT>/views.jsonl
```

## 3. Analyse and write suggestions

```bash
node <SKILL_BASE_DIR>/scripts/digest-views.mjs --data <DATA> --claude <OUT>/claude.json
```
Prints, after the suggestions in `claude.json` (missing file = none yet): distinct counts, **SLOTS** (every view with one section taken out, grouped by what comes before and after, with how many values fill each slot and whether they look like IDs), **PARALLEL TREES** (sibling folders with mostly the same sub-paths), **MERGE CANDIDATES** (names that differ only by case, encoding, extension, index page or trailing characters), folders, the busiest views, and the built-in placeholder recommendations still open. With `claude.json` it also prints, **at the very end** (don't cut it off with `head`), per suggestion `✓ id: before → after`, or `✗` when it changes nothing, its rule is invalid or not a view/page rule, it has more than one rule, or its `id` is missing or used twice. When the names a suggestion changes become more than one name, the next line lists them (`becomes N names: …`): real sub-pages, or leftovers to fix.

**Read [patterns.md](patterns.md) before writing anything.** It describes the three placeholder kinds and merges, what each looks like across app types, the signals in the digest, how to write the rule, and when to capture.

Then:
1. **Variants first** (PARALLEL TREES, short slots of codes or version labels): one `anywhere` rule each; later rules are written with that placeholder.
2. **Slots, top to bottom, small ones included:** for each one decide identifier, collection member, or neither (different screens). Read the values, not only the counts. A slot of items of one kind with a few other pages mixed in (a listing, a fee or add-on page) is a collection with those in `except`, not "mixed"; a few values with big traffic each is still a collection.
3. **Merges, after all placeholders:** MERGE CANDIDATES, then FOLDERS and TOP views for one screen under different names (old and new paths, synonyms, two folders that became the same template). These are rarely exact matches: read the names, decide, and say "judgement call" in `why` when unsure.
4. **Built-in recommendations still open:** write what they miss. A built-in that touches the same views as one of your suggestions is hidden while yours is open, so write yours whenever you'd name, scope or capture it better.

Write `<OUT>/claude.json` (quoted heredoc), rerun the digest, fix every `✗`, and repeat until the slots left are different screens and no two names left are one page. A small or already clean app may need one suggestion or none; say what you checked. Findings that are not rules (personal data in URLs, a view.name that never changes) go in your reply to the user.

## 4. Build and publish

```bash
node <SKILL_BASE_DIR>/scripts/build-html.mjs --data <DATA> --claude <OUT>/claude.json --frontend '<FRONTEND>' --environment '<ENV URL>' --from <FROM> --to <TO> --out <OUT>/<slug>-views.html
node <SKILL_BASE_DIR>/scripts/push-page.mjs --in <OUT>/<slug>-views.html --name '<FRONTEND> · View & page names' --description 'View and page name cleanup for <FRONTEND>, <FROM day> – <TO day>: placeholder and merge suggestions and their OpenPipeline processors.' --context '<PUBLISH>'
```
The build prints the same per-suggestion check. The push prints `created:` or `updated:` and the Page link; `<OUT>/<slug>-views.html.docid` makes a rebuild update the same Page (never delete it). The data stays a snapshot: a Page can't query (no network in its sandbox), so fresh data means running the skill again.

Tell the user: the Page link, distinct view.name before → after all suggestions, the suggestion count, and that they review recommendations in the **Placeholders** and **Merge** tabs (yours and the built-in ones in one list, one row per rule, each with the view and page names it changes → becomes and their views; accept / dismiss), click sections of any view to add their own placeholder, select views to merge, then **Rules & export** to copy the OpenPipeline processors (.md) or the rules (.json). A Page can't store anything: rules last while it is open, so copy them out before leaving.

## claude.json

```json
[{ "id": "products", "title": "Product pages → :product: (not all.html)", "why": "640 pages under /shop/:lang:/p/, one per product (blue-runner.html 2.3k views, …); all.html is the listing page. The product is kept as event_properties.product.",
   "rules": [{ "kind": "placeholder", "field": "view.name", "prefix": "/shop/:lang:/p/", "name": "product", "except": ["all.html"], "capture": "product" }] }]
```
`id` unique; **one rule per suggestion** (the page shows one row per suggestion, accepted or dismissed on its own), in the order they apply. Every rule on `view.name` also rewrites `page.name` and both source fields (they are the same URLs). Values are as they read **after** the earlier suggestions' rules (use `:lang:` once the lang rule exists). Only the three kinds below; placeholders first, merges after them.

| kind | fields | effect |
|---|---|---|
| `anywhere` | `field` (`"view.name"`), `values` (e.g. `["en","fr"]`), `name` | every whole section equal to a value, anywhere → `:name:` |
| `viewRename` | `field` (`"view.name"`), `from` (exact names), `to` | every name in `from` → `to`. Runs after placeholders and before the built-in trailing-slash rule |
| `placeholder` | `field` (`"view.name"`), `prefix`, `name`, optional `shape`, `except`, `digits`, `tail` | the section right after `prefix` → `:name:`; `tail: true` drops everything after it too (personal data or junk spread over many sections). No `shape`: any section. `shape`: `w` = word chars `[A-Za-z0-9_-]+`, `a`/`A` = one lower/upper letter (count matters), `0` = a run of digits (any length), other chars literal: `"w.aaaa"` = `slug.html`, `"0.aaaa"` = `3369.html`, `"aa"` = `en`. `digits: "0-0-0"` replaces only an ID inside the section (`order-48213.html` → `order-:id:.html`) |

`name`: letters, digits, `_`, starting with a letter. In `view.name` and `page.name` a section is text between `/` (or a space); `?`, `&`, `=`, `#`, `.` and `;` are part of it (queries live in `view.url.query`, so `law-&-order` and `<hex>.jvmroute-8280` are one section).

`placeholder` and `anywhere` take an optional `capture`: the replaced value is also kept as `event_properties.<capture>` (same processor, read before the rewrite). Use it when the value is worth querying after the name loses it (see "Capture or not" in patterns.md). The user can add or change it per rule in the page.

## Notes

- OpenPipeline matchers can't use `matchesPattern`; the export puts loose `matchesValue` checks in the matcher and exact DPL in the processor. Processors are verified against Grail; the page's preview is the same logic.
- View/page rules match every event of the frontend (`frontend.name == …`), not only user actions.
