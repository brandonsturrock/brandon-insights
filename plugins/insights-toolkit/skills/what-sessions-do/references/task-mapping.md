# Mapping an app to tasks

The "What sessions do" report names every session by what the user did, not by how far they got. That only works if pages are mapped to tasks well. Claude makes every call here without asking the user. This file is the judgement to apply.

## The map file

```json
{
  "merge": [
    { "match": "^/guide/movies/[^/]+$", "as": "/guide/movies/{movie}" }
  ],
  "restart": "^/(welcome|order/setup)$",
  "tasks": [
    { "name": "Error",              "kind": "error",  "match": "^/error$" },
    { "name": "Sign in / out",      "kind": "signin", "match": "^/(login|signout)|/logout$" },
    { "name": "Bots",               "kind": "exclude", "match": "^/(robots\\.txt|\\.well-known/.*)$" },
    { "name": "Home",               "kind": "core",   "match": "^/(home|welcome)?$" },
    { "name": "Billing & payments", "kind": "task",   "match": "^/accounts/\\w+/(billing|payment)|^/wallet" },
    { "name": "View & manage account", "kind": "task", "match": "^/accounts?/" }
  ],
  "actions": [
    { "name": "Make a payment", "match": "/(makeaggregatepayment|cpmPayment)$", "task": "Billing & payments" },
    { "name": "Change case status", "match": "/cases/\\{id\\}/case-status$" },
    { "name": "Pick a payment method", "element": "paymentMethod" },
    { "noise": true, "match": "/notifications$|/g/collect$" }
  ]
}
```

- `merge` (optional): applied first. A page matching `match` is counted as `as`. First match wins.
- `tasks`: regexes tested, case-insensitive, against page names exactly as `--preview` prints them (after merges, with IDs already `{id}`). First match wins, so order matters. Pages matching no rule are "Unmapped" and count as core.
- `restart` (optional, workflow apps only): see below.
- `actions` (optional, needs `--engagement`): each rule has `match` or `element`. `match` is tested, case-insensitive, against request signatures exactly as `--preview` prints them (`METHOD /path`, with IDs and masked segments already `{id}`). Each request of an action takes the first rule it matches, and an action is named by the earliest rule in the list among its requests, so put the user's goal before helpers it fires along with it. `element` is tested against `user_action.name`, only for actions that fired no request to the app. `task` (optional) names the task the action belongs to wherever it fires. See section 4.
- Fields the builder ignores, such as `purpose`, `source` and `confidence` from an app profile, may stay in the file.

## 1. Merge content instances first

Look at the "Parents with 5+ child pages" list in the preview. For each parent, decide whether its children are the same kind of page with different content, or different pages.

Merge when the children are instances of one template, like product pages:
- shows, movies, episodes, channels, events
- sports or leagues, genre packs, packages or plans
- games, articles, promos, partners, help topics, legal documents
- alerts, cases or records (IDs that `{id}` grouping missed, often because masking left text like `<masked>`)

Do not merge when the children are different functions or steps:
- account pages (`overview`, `billing`, `profile`)
- steps of a flow (`/shop/build/packages` → `account-info` → `payment` → `thank-you`)
- password recovery steps
- a section's own landing page (`/sports`, `/guide/movies`): only merge the children

Judgement calls:
- A few children don't fit (`/sports/regional-sports-fee` among leagues): merge the family anyway when most fit.
- Give placeholders a plain name for the content: `{movie}`, `{pack}`, `{game}`. When language variants are the same page, merge them too and use `{lang}` (`/content/alc/{lang}/play-online/casino/{game}`).
- Write one rule per family with a literal `as`. Don't use `$1`: `as` is shown on the report as "Counted as".
- Anchor rules (`^…$`) and match only the last segment (`[^/]+`), so deeper pages stay separate.

Also scan the top pages for IDs the automatic `{id}` grouping missed. It catches numbers, UUIDs and tokens with 2+ digits, but not short random tokens like `/product/hqtgwgpnh4`. A family that small never reaches the parent list, so merge it from the top pages (`/product/{product}`).

Rerun `--preview --map` after writing merges. The parent list should only show functional sections.

## 2. Choose the kind of each page

Every page is one of five kinds:

| Kind | What it is | Examples |
|---|---|---|
| `task` | Something the user came to do. Sessions are named by these. | Bet on sports, Pay a bill, Search transactions, Build a package |
| `core` | Part of the app with no task of its own. Each core page joins the nearest task in the session: the next one, or the previous one when none follows. | Home, landing pages, menus, embedded or unnamed views |
| `signin` | Signing in, out or registering for access. | `/login`, `/logout`, SSO callbacks |
| `error` | Error pages. | `/error`, `/errors/404.html` |
| `exclude` | Not a person using the app. Dropped from sessions. | `/robots.txt`, `/apple-app-site-association` |

How fine to cut tasks:
- One task per distinct reason a user comes. Name it for the goal in plain words, verb first where it reads well: "Bet on sports", "View bill", "Recover sign-in". Never use a URL segment or a brand slug as a name.
- Split when the reason differs, even if the screens look alike: a power outage map and a streetlight outage map are two tasks.
- Merge pages and routes that serve one goal: an address search, a saved location and a deep link to the same status page are one task. Query parameters never decide.
- Steps are never tasks. Entering an address or switching lookup method is part of the task it serves.
- The strongest sign of a task is its own outcome: a request that completes something (`POST …/report`) or a page that is a destination.
- Aim for 5–12 tasks. Fewer and every session looks the same. More and the session types splinter.
- A rare task stays separate when it has its own goal and outcome (reporting a downed power line). A rare page with neither joins the closest task.
- Keep "how to play", rules, legal and similar reading together as one task ("Help"), unless the data shows it matters on its own.
- A page the app lands on after sign-in (a dashboard or account overview) is a task when users act there, and core when they only pass through. Read the preview's page counts and the audit sessions to decide.

Order the rules: `error`, `signin`, `exclude`, then the specific `core` pages (home, search), then `task` rules from most specific to most general (billing before the general account rule). Last, add a catch-all core rule (`"match": "."`) only when the remaining pages are clearly navigation. Otherwise leave them unmapped, so the report shows them.

Check: unmapped should be under 2% of page views. The top 120 pages in the preview should each land where a reader would expect.

## 3. Workflow apps: add `restart`

Some apps are one job done over and over, often by staff: an agent sales tool, a claims desk, an order entry screen. A session there holds many attempts at the job. Signs of this:
- long sessions that come back to the same start page again and again
- the busiest pages form an ordered flow (`/order/setup` → `credit-check` → `service-information` → `bundle` → `review`)

Then set `restart` to the start page(s). Each return to a start page, after a task, begins a new attempt. Order the task rules in the flow's order, because the report names each attempt "Reached <furthest step>" by that order. Map the start page itself as core. Tools the user uses alongside the flow (agent tools, lookups) are core too.

Most apps are not workflow apps: commerce, content, self-service and banking apps have many things to do and no single end point. Leave `restart` out for them.

## 4. Name actions by their requests

An action is a click or other input that didn't load a new page (`same_view`). Weigh the evidence in this order:

1. **Its first-party requests** (`url.path`) usually decide. Read the preview's per-page request lists and the "Top request signatures" list, then write one `match` rule per thing a user does. Name the user's goal, verb first, the way the task names read: "Search transactions", "Change case status", "Make a payment". Merge requests that are one act (`generateOTP` and `getDeliveryMethods` are both "Get a sign-in code").
2. **The page** (`view.name`) matters only for a shared request: one that is a step of several tasks, such as an address lookup used both to check status and to report an outage. Leave `task` off its rule, so it belongs to the task of the page it fired on. A request that means one task wherever it fires gets `task`: a payment made from the home page still counts as "Billing & payments". The same request is the same task wherever it happens; give it `task` unless it is clearly shared.

   Name the task from what the user does with the request's result, never from the object or section the request is named after. A request that reads something answers a question: it belongs to the task that asks that question, whichever entity it is scoped to. A request that changes something (creates, updates, deletes, submits) belongs to the task that owns the change. Reading the status of every saved location is checking status, not managing locations; adding or forgetting a location is managing locations. Every request fired on another task's page is "a visit to <task> made from <page>". Check that against the data, request by request, in the preview's "Requests whose rule names a task" list: `away` is the share fired on pages of another task, `then` is the share of those after which the session went on to a page of the named task.
   - **A read with away ≥ 10% and then < 50%** is the other page's own lookup: people read the answer where they are and don't go on to the task. Move the request out of its rule into a rule without `task`, named for the read ("Check regional sports fee"), and list it before the rule it left, since the first matching rule wins.
   - **A write keeps its task** wherever it fires and whatever follows: a payment made from the account overview is still a payment, and finishes there.
   - Below 10% away, keep the task: a few cross-page firings don't change what the request is for.

   Decide each request from these numbers, not from its name: on DirecTV the zip-code and regional-sports-channel lookups looked like browsing, but fired only inside the package builder, while the regional sports fee lookup fired 99% on plan pages and led back to the builder 29% of the time.
3. **`user_action.name`**, only when the action fired no request to the app. It is generated from the clicked element, cut at 32 characters, and differs when the user hits a nested child, so use it only when it names something: `change on outageType` is filling in the report form. Write an `element` rule for those, from the preview's list of names. Leave generic names (`click on span on /`, `click on  on /map`) without a rule.
4. **Nothing usable:** the action is ignored. An action whose only requests are static files, noise or third-party analytics, ads or session replay is not user work unless an element rule names it.

Mark as `noise` what rides along with a click instead of doing the user's work:
- polling and counters (`GET …/notifications`, unread counts)
- analytics, tag and bot-manager beacons (`/g/collect`, obfuscated paths like `/5CL4LW/qqUdVz/…`)
- session plumbing: keep-alive, sign-out, permission and feature-flag loaders (`accessible-features`, `featureflags`, `DELETE …/user-session`)

Requests with no method and requests for static files (`.js`, `.css`, `.json`, images, fonts) are noise automatically. Third-party requests never reach the builder.

Before calling a busy request noise, check when it fires. A loader fires as the page opens; a user act fires seconds to minutes later, at varied times. On Fraud Center, `GET …/lists` fired once on 11,429 of 11,437 case views it appeared on, which looks like a loader, but it came 3 s to 2 min after the page opened. So it's a user act and stays named.

Why it matters: a visit to a task counts only when the user did something there. They saw two or more of its pages, did an action that isn't noise or ignored, or spent 10 s or more on its pages. Otherwise the visit only passed through and is treated like navigation. A task made of one page, such as a single-page app's main screen, relies on its actions and time for this. If the preview shows such a page with few actions and most views under 10 s, users pass through it: map it as core, or expect the report to show many of its visits as passed through.

Rerun `--preview --map` until the busiest signatures are all `[named]` or `[noise]`.

## 5. Read sessions before building

Run `--audit 20`. It prints 20 random sessions (or attempts), each with its type and pages, and, with `--engagement`, each page's active time and named actions, with "(passed through)" on visits that didn't count. Read every one and ask: would a person reading these pages describe the session the same way?

Typical fixes from real apps:
- A start page mapped to the first step made every attempt "start" mid-flow. Move it to core.
- An `/error` page with no rule was counted as navigation. Add an `error` rule.
- A task named for a URL didn't match what users did there. Rename it for the goal.
- Merges hid a difference that matters (one product is most of the traffic, and the report is about it). Keep that product separate.

After the random sample, the audit prints one example of each type it missed. Read those too: rare types are where a wrong rule shows up first. If the random sample is near-identical (scripted demo traffic), say so in the audit note.

Repeat until at least 17 of 20 random sessions match. Then write the audit note shown on the report, honestly: how many sessions were read, how many matched, and what changed. For example: "Claude read 20 random sessions: 19 matched their type. /order/setup was moved from Build the bundle to the start page after the check."

## What the report does with the map

So the map is written for what readers will see:
- Core pages join the nearest task, so home → product → add to cart is one visit to the shopping task. An action whose rule names a task adds a visit to that task from the page it was done on.
- Session type = the set of tasks done, counting only visits where the user did something: "Bet on sports only", "Billing & payments + View & manage account". With 3+ tasks, the session is named by how it moved: looping between two tasks, returning to one, one pass, or back and forth.
- With no task, it's "Landed and left", "Only navigation and sign-in" or "Error pages only".
- The task flow shows each session's first task, then the next ones (up to 4), and where it ended.
- For each task, the report gives a Sankey of every visit to it: from the landing page, through up to 4 pages, to where the user went next. Above it, the task's pages and named actions are ranked by the share of its visits that included each one, and pairs of pages, or of actions, that share a visit more often than chance are listed with their lift. The Sankey also shows named actions as steps between pages, in the order people did them, with a "Show actions" toggle to go back to pages only. Flows that leave the task fade out into pale bars marked →, one column after the visit's last step. Action names appear in both as written, so keep them short.
- Task names appear inside the report's headlines, such as "Pay bill is the main job: 40% of sessions". Write names that read in a sentence.
- Synthetic-monitor sessions are excluded.
