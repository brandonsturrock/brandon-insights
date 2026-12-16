# About this skill (Dynatrace Assist edition)

For people installing the skill; the agent works from SKILL.md.

## What it makes

One Dynatrace Pages page per page of a RUM web frontend: an interactive waterfall of one real load at the LCP p75, an aggregate waterfall of every load, findings & metrics, and a guided-tour video with modelled what-if opportunities.

## How it runs

One skill, `page-tour.zip`: the instructions and references the agent reads, and the engine. The engine is the skill's scripts, queries and page template bundled into one program for the Dynatrace function runtime. Knowledge Base takes `.md` files of up to 50,000 characters, so it ships compressed in `part-N.md` pieces, plus `run.md`, which loads them, checks each against its hash and unpacks them.

Assist runs `run.md` with `dtctl exec function -f`, one call per step:

| Step | Does |
|---|---|
| `ping` | Checks the engine runs |
| `frontends`, `pages`, `browsers` | Lists what can be toured (last 7 days) |
| `queries` | Picks one load near the LCP p75 and runs the 16 Grail queries |
| `read` | Returns the context digest and the waterfall listing for the agent |
| `build` | Checks the agent's findings and tour, builds the page and estimates each opportunity |
| `publish` | Creates or updates the Page |

## Requirements

- The skill enabled in Knowledge Base.
- Dynatrace Assist with its dtctl tool, which can run `dtctl exec function`.
- The function runtime's `new Function`, which it marks deprecated. If a runtime release removes it, `ping` fails with that error.
- The user's permissions: read RUM user events (`storage:user.events:read` and the buckets they are in), run ad-hoc functions (`app-engine:functions:run`), and create documents (`document:documents:write`).
- No npm packages, no browser and no other skills.

## What it leaves on the tenant

- The Page, private to its creator until shared.
- One private document per toured page, type `page-tour-work`, named `<frontend>-<page>-page-tour`. It holds the query results, the findings, the tour and the built page, so that later steps and republishing work without files. Delete it in Documents once the Page is final; a rerun creates it again.

## Cost

The `queries` step scans user events for the page over up to 7 days, about as much as a full page analysis. On very busy pages it drops to 24 hours or 2 hours by itself.

## Updating

Upload the new zip over the old skill: the first step stops if the upload is incomplete. An earlier two-skill install also has a page-tour-engine skill: delete it. The engine's version is in the first line of `run.md` and in the `ping` answer.
