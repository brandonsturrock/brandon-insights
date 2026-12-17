---
name: insights-context
description: Use before answering any request about Dynatrace RUM, frontends, web apps, mobile apps, pages, views, user actions, user sessions, event or session properties, Core Web Vitals, frontend errors, Session Replay, RUM settings, or DQL on user.events and user.sessions. Loads the saved frontend memory from /workspace/public/insights-memory/frontends/ so the answer knows what each frontend, page, user action and property means.
---

# Insights context

Frontend memory, written by the `frontend-memory` skill and by people, explains each RUM frontend: what it is, what its pages and user actions do, what its properties mean, how it is set up and what is still unclear. Read it before answering; it turns names like `click on reportDetails-FormButton-submitF on /report-outage` into "submits an outage report".

## Steps

1. `read_file /workspace/public/insights-memory/frontends/index.md`. Missing: no frontend has memory yet. Answer as usual, and add one line at the end: the `frontend-memory` skill can scan the frontend so later answers know it.
2. Pick the frontends the request is about: named in it, earlier in the conversation, or matched by what the index line says ("the outage app"). None clear and the request needs one: ask which frontend, offering the names from the index.
3. For each, read only what the request needs from `/workspace/public/insights-memory/frontends/<frontend>/`:

   | Request is about | Read |
   |---|---|
   | anything about the frontend | `profile.md` (always) |
   | properties, segments, business values, filters on `event_properties.*` or `session_properties.*` | `properties.md` |
   | setup, settings, data quality, missing data, naming, "why is X empty" | `configuration.md` |
   | a page, action or property that `profile.md` marks `low`, or listed as a question | `questions.md` |

   A frontend not in the index: say its memory doesn't exist yet, suggest the `frontend-memory` skill in one line, and go on without it.

## Using the memory

- **Meaning, not numbers.** Use it for what things are, which exact `view.name`, `user_action.name` and property keys to query, and which ones belong together. Counts in it are a past snapshot: compute anything you report with a fresh query.
- **Use the exact names** from the memory in DQL, and describe them in the user's words from it ("outage report submissions", not the raw action name), with the raw name where the user needs it.
- **Data caveats apply** to every answer about that frontend: cost control below 100%, no signed-in users, generic action names. Mention one when it changes the answer.
- **Confidence:** state `low` entries as a guess. Open questions in `questions.md` are unknowns; don't present a best guess as fact.
- **Stale:** `Last scanned` more than 30 days ago, or a page or action the data shows that the memory doesn't: say the memory may be out of date and the `frontend-memory` skill can refresh it.
- Don't mention the memory files unless they change the answer or the user asks where something came from.

## When the user teaches you something

The user answers an open question, corrects an entry, or tells you what a page, action or property is for. Ask once whether to save it to the frontend memory. If yes, for each file you change:

1. `read_file` it just before writing. `write_file` replaces the whole file, and other people edit these files.
2. Change only what the user told you: update the entry and set `source: user`; move a settled question from `## Open` to `## Answered` with the answer, `answered by: user` and today's date. Keep everything else exactly as it was, including `## Notes`.
3. `write_file` the whole file, then `read_file` it to check.

Never write a part of a file, and never write a file you didn't just read.
