# About this skill (Dynatrace Assist edition)

For people installing the skill; the agent works from SKILL.md.

## What it makes

One Dynatrace Pages slide deck per RUM web frontend and month: 8 slides on the last full calendar month (traffic, Core Web Vitals, top pages, error trends, top errors), with an executive summary the agent writes from the data.

## How it runs

One skill, `monthly-deck.zip`: the instructions and the findings prompt the agent reads, and the engine. The engine is the Claude edition's deck scripts, queries and page assets bundled into one program for the Dynatrace function runtime. Knowledge Base takes `.md` files of up to 50,000 characters, so it ships compressed in `part-N.md` pieces, plus `run.md`, which loads them, checks each against its hash and unpacks them.

Assist runs `run.md` with `dtctl exec function -f`, one call per step:

| Step | Does |
|---|---|
| `ping` | Checks the engine runs |
| `frontends` | Lists the busiest frontends (last 7 days) |
| `queries` | Runs the 10 Grail queries for the last full month; resumes queries still running after 90 s |
| `tables` | Returns the tables the agent writes the findings from |
| `publish` | Checks the findings, builds the deck and creates or updates the Page |

## Requirements

- The skill enabled in Knowledge Base.
- Dynatrace Assist with its dtctl tool, which can run `dtctl exec function`.
- The function runtime's `new Function`, which it marks deprecated. If a runtime release removes it, `ping` fails with that error.
- The user's permissions: read RUM data (`storage:user.events:read`, `storage:user.sessions:read`, `storage:metrics:read` and the buckets they are in), run ad-hoc functions (`app-engine:functions:run`), and create documents (`document:documents:write`).
- No npm packages, no browser and no other skills.

## What it leaves on the tenant

- The Page, private to its creator until shared.
- One private document per frontend and month, type `monthly-deck-work`, named `<frontend>-monthly-deck-<YYYY-MM>`. It holds the query results, the findings and the Page's id, so later steps and republishing work without files. Delete it in Documents once the deck is final; a rerun creates it again (and then creates a new Page).

## Cost

Five queries read raw user events for one month. Each is sampled (1:10 up to 1:1000) when a probe estimates it would scan over 100 GB; the method slide then says so.

## Updating

Upload the new zip over the old skill: the first step stops if the upload is incomplete. The engine's version is in the first line of `run.md` and in the `ping` answer.
