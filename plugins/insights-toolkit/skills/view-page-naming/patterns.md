# Placeholder and merge candidates

Three kinds of section become placeholders, and names that are one page merge (section 4). Never split or rename by query strings or `#` fragments: Dynatrace captures them itself. Everything else is left alone for now, with no rule, workaround or mention: splits, and a non-digit value inside part of a section (`ca_lic.html`, `home_en.html`, `en.html`). Don't replace a whole section to get at part of it. Trailing slashes (`/offers/` vs `/offers`) are one built-in rule in the Merge tab that runs after every other rule, so write prefixes and examples as the names read in the data.

| Kind | What varies | Rule | Typical name |
|---|---|---|---|
| 1. Identifier | a unique string per user, file, record, session | `placeholder` | `:id:`, `:user_id:`, `:document_id:`, `:order_id:` |
| 2. Collection member | one item of a larger group, same page layout for every item | `placeholder` | `:product:`, `:category:`, `:article:`, `:item:` |
| 3. Variant | language, region, version, test arm: the same page in another flavour | `anywhere` (or `placeholder` at one position) | `:lang:`, `:country:`, `:version:`, `:variant:` |

## Where to look in the digest

- **SLOTS** is the main list. Each line is `prefix * rest`: every view with one section taken out, grouped by the text before and after it, with how many values fill the slot, views, the share of values that look like IDs, the share seen only once, their shapes, and the busiest values. A slot filled by many values is a candidate.
- **PARALLEL TREES** lists sibling folders that contain mostly the same sub-paths: kind 3 candidates.
- **FOLDERS** and **TOP views** are context: the fixed pages around a slot, and which values carry the traffic.
- **BUILT-IN** placeholder recommendations: the page finds these itself (digit and hex IDs, ISO language codes) and recomputes them after every accepted rule. They sit in the same Placeholders list as yours; one touching the same views as a suggestion of yours is hidden while yours is open. Write what they miss, and write your own over one whenever you'd name, scope or capture it better (`except`, capture, a `:league:` level instead of one `:team_id:` per league).

## A placeholder Dynatrace already put there

Dynatrace replaces some IDs before the data reaches Grail (`:id:`, `:uuid:`), but not always all of them: a slot can hold `:uuid:` next to values it missed. SLOTS then says `already in the data here: :uuid:`. When the slot gets a placeholder (it still has to pass the tests below), name it the same (`"name": "uuid"`), so the missed values and the ones Dynatrace caught end up as one name, whatever kind the values are.

## Minimum

Any placeholder needs at least 2 different values in the data; standing for one value it only hides that value. SLOTS lists slots with 3+ values; 2-value ones show up in FOLDERS.

## The rule that keeps different pages apart

A placeholder replaces one section and keeps the rest of the value. `/products/:product:` and `/products/:product:/details` stay two views, and so do `/u/:user_id:/settings` and `/u/:user_id:/orders`. SLOTS shows this directly: the same prefix with a different `rest` is a different slot, and one rule on the prefix covers both while keeping them apart. Never make two different screens into one name.

## 1. Identifiers

**What they look like:** numbers (`/order/48213`), UUIDs (`/doc/3f2a…-…`), hex hashes (`/file/9c1e7a0b55`), short random codes (`/s/x7Kq2`, `/u/ab12c`), letter-and-digit references (`/booking/QX7R2M`, `/claim/CL-2026-00413`), timestamps or dates as names (`/report/20261103T1042`, `/news/2026/11/03/`), generated file names (`/export/ab12x20261103.pdf`), IDs inside a section (`/invoice-48213.html`, `/order_48213_receipt`).

**Signals in SLOTS:** id-like share high, once share high (most values in a single view), one or two shapes, hundreds or thousands of values with few views each, values that look random rather than like words.

**Write:**
- `placeholder` on the slot's prefix, named for the entity when the folder says what it is (`/orders/` → `:order_id:`, `/accounts/` → `:account_id:`), else `:id:`.
- An ID inside a section: `digits` with the ID's shape (`"0"` = one digit run, `"0-0-0"` = a date) so the rest of the section stays (`invoice-:id:.html`). A prefix may end mid-section (`/reports/report_` + the code).
- All values one shape (`aa0` = two letters + digits, `0.aaaa` = `123.html`): add `shape`, so a fixed page added to the folder later (`/orders/new`) is not swallowed.
- Several ID levels (`/users/<id>/files/<id>`): one rule per level, outer first, the inner prefix written with the outer placeholder (`/users/:user_id:/files/`).
- Mostly IDs plus a few fixed pages (`new`, `search`, `index.html`): `except` those.
- Capture business IDs people look records up by (order, booking, account, case); never session IDs, tokens or hashes.
- Personal data as the "ID" (an email, a name, a serialized record over several sections): placeholder with `tail: true`, never capture, and tell the user it needs masking in the RUM URL capture settings. Don't quote it.

## 2. Collection members (category pages)

**What they look like:** one page per product (`/p/blue-running-shoe`), category or subcategory (`/shop/shoes/`, `/c/kitchen/knives/`), brand, article or blog post, help article, course or lesson, listing (`/homes/123-main-st`), hotel, destination or city, recipe, game, show or episode, team, player or league, store or branch, plan or tier, event, job posting, profile.

**Signals in SLOTS:** many values of a similar shape (`slug.html`, hyphenated words), id-like share low, values that read like names of things of one kind, the same `rest` after each. The busiest value is often a generic page (list, launcher, index).

**The test:** do all values share one page layout, each showing a different item? You only see names: values that are items of one kind (products, games, cities), with the same extension and the same sub-pages, are assumed to share a layout; say "judgement call" in `why` when the folder could also be distinct screens. Yes → placeholder, however few they are and however much traffic each has: 8 products on one template are a collection, and `capture` keeps the product as its own dimension. 40 help-centre sections that each lay out differently are not.

**Write:**
- `placeholder` named for the kind of thing (`:product:`, `:category:`, `:article:`, `:city:`), with `capture` (people filter by them).
- `except` the generic page among the specific ones: `index`, `all`, `list`, `search`, `new`, `featured`, a launcher or wrapper. It usually has far more views than any item.
- Fixed pages next to items: `shape` (`"w.aaaa"` = one word plus `.html`) or `except` the fixed pages. If neither separates them, leave the slot and say why.
- Hierarchies (`/c/<department>/<category>/<subcategory>`): one rule per level whose values share a layout, parent first, each captured. A level stays as is only when its pages are different screens (a department with its own landing layout per department).
- Item names containing a space end the section there; the rest stays in the name. When the items have no sub-pages (SLOTS shows no `rest` after them), add `tail: true` so the rest goes too; the check line `becomes N names` lists such leftovers.
- Items with their own sub-pages (`/products/<item>/reviews`, `/courses/<course>/lesson/<n>`): one rule on the item level; the sub-pages stay separate views. An inner ID gets its own rule.

**Not a collection:** a folder of different screens (account, settings, checkout, login, help topics), even with many children. Their slot has mixed shapes and the values read like different functions.

## 3. Variants (language, region, version, test arm)

**What they look like:** language or locale (`/en/`, `/fr-ca/`, `/en_US/`, `/de-de/`), country or market (`/us/`, `/uk/`, `/intl/`), both (`/us/en/`), version or edition (`/v1/`, `/v2/`, `/new/`, `/beta/`, `/classic/`), A/B or test arms (`/a/`, `/b/`, `/variant-2/`, `/exp/`), channel or device copies (`/m/`, `/amp/`, `/app/`), brand or white-label copies of one site (`/brand-x/`).

**Signals:** PARALLEL TREES (sibling folders holding mostly the same sub-paths); a slot with few values (2–10) that are codes or version labels, each carrying a large share of the site. The built-in recommendations find ISO language codes in folders; other forms (`/english/`, `/v2/`, `/b/`) are yours to spot.

**Write:**
- `anywhere` with the values (every whole section equal to one of them, wherever it is), named `:lang:`, `:country:`, `:version:`, `:variant:`, with `capture`. Use a `placeholder` at one position instead when a value is also an ordinary word elsewhere in the site (`/id/`, `/it/`, `/new/`).
- These go first in `claude.json`; every later rule is written with the variant placeholder in its prefix (`/shop/:lang:/p/`).

**Not a variant:** siblings that share sub-page names but show different content, e.g. the same stats pages per league or per product line. That is kind 2 (a collection of leagues or lines): name it as what it is.

## 4. Merges: one page, several names

A merge is one screen reached under more than one name. It is a judgement about the page, not the wording: similar names can be different screens, and different names can be one screen.

**What they look like:**
- One URL spelled differently: case (`/About`, `/about`), with or without an extension (`/faq`, `/faq.html`, `/faq.htm`), a folder and its index page (`/help`, `/help/index.html`), doubled or stray extensions (`x.html.html`, `x.html%20`), %-encoded and plain (`/caf%C3%A9`, `/café`). MERGE CANDIDATES lists these.
- Old and new paths for one screen, or aliases: `/my-account` and `/account`, `/signin` and `/login`, `/basket` and `/cart`, a renamed step (`/checkout/step1` and `/checkout/shipping`). Nothing lists these: read FOLDERS and TOP views for names that mean the same thing in the same place.
- One template under two folders once placeholders are in: `/p/:product:` and `/product/:product:`, `/news/:article:` and `/articles/:article:`. Look at TOP views after your placeholders.

**The test:** would a user say it is the same screen? Yes → merge. Merge case variants when both carry real traffic (the server serves both); a spelling with a handful of views may be a 404 from a typo, so merging it hides an error: judgement call, say so in `why`.

**Not a merge:** a list and its item (`/products` and `/product`: the singular is often the detail page), steps of one flow, a page and its sub-page, two screens with similar names (`/account` and `/accounts` in an admin area), and pages that differ only by trailing slash (the built-in rule merges every one of those).

**Write:**
- One `viewRename` per screen: `from` = the other exact names (as they read after your placeholders), `to` = the busiest clean spelling (lowercase, no index page or doubled extension).
- After every placeholder in `claude.json`.
- Many groups with the same difference (every page with and without `.html`): write the busiest (up to ~10) and tell the user the pattern; the site or its URL capture is where it gets fixed for good.

## Capture or not

One capture name per concept across folders: games in three folders all capture `game`, so one property filters them all.


| Capture (`event_properties.<name>`) | Never |
|---|---|
| language, country, version, test arm | session IDs, tokens, hashes, cache busters |
| product, category, article, city, plan, store | emails, names, any personal data |
| business IDs people look records up by | IDs nobody filters on |

## Each suggestion

One rule per suggestion (a merge's `from` may list many names): two folders of the same kind (`/movies/`, `/shows/`) or two levels (`:league:`, then `:team:`) are two suggestions, parent first. `why` holds what the user needs to check it. A merge: the names with their views and why they are one screen. A placeholder: the slot, how many values and views, 2–3 examples, what's excluded and why, what's captured, and whether it's a judgement call. A small or clean app may need one suggestion or none: say what you checked.
