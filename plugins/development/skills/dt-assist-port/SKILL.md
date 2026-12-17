---
name: dt-assist-port
description: Use when converting a standalone Claude skill (a SKILL.md with references, scripts or assets, for Claude Code or claude.ai) into a Dynatrace Assist skill for Knowledge Base, or when a skill that works in Claude doesn't upload to or run in Dynatrace Assist (node, python or bash scripts, AskUserQuestion, local files, PDFs).
---

# Port a Claude skill to Dynatrace Assist

**REQUIRED:** load the dt-assist-build skill first. It covers what Assist offers, the engine contract, the SKILL.md skeleton and the packer. This skill maps the original onto it.

The port is a second edition: the original stays as it is. Port it **prompt-only** where you can: DQL computes what the scripts computed, and the agent fills fixed markup in a Pages theme. Use an engine only for what's left. Example: `monthly-review` in dt-assist-toolkit is the prompt-only port of the monthly deck.

## Map the original

| Claude skill | Assist edition |
|---|---|
| `<SKILL_BASE_DIR>/x`, relative paths | `/resources/documents/skills/<name>/x` |
| Read, Grep, Glob, Write, Edit | `read_file`, `grep`, `glob`, `write_file`, `edit_file` |
| `dtctl query …` | The `execute-dql` tool, or `dtctl` as before. In the engine, `queryExecutionClient` |
| A `node`, `python` or `bash` script | Columns of the DQL that compute what it computed (prompt-only), or, if DQL can't, a step of the engine with the script's arguments in the payload |
| Files passed between scripts | A work document per subject, which steps find by name |
| AskUserQuestion | A question in chat; stop until the user answers. Paged options ("Show more…") become a numbered list the engine returns, capped |
| HTML, PDF or files in ~/Downloads, `open` | A Page: the agent fills fixed markup and saves it with the built-in `build-page` skill (`pages-presentation` for a deck), and returns its link. Notebooks and dashboards are an option too. A PDF has no equivalent |
| The original's CSS, palette, report look | A Pages theme (`page-theme` document), id `<name>-theme`, built from that CSS |
| An HTML template or chart code | Fixed markup in a reference, with `{query.field}` placeholders and CSS charts sized from DQL columns |
| `.dql` files | `references/queries.md`, generated from the `.dql` files, which stay the source |
| `.json` and other assets | Text in an `.md` reference (the agent reads it) or a constant in the engine (the engine uses it) |
| npm packages | Web APIs and the SDKs, or the package's source bundled into the engine |
| Python | Ported to JavaScript |
| Subagents, parallel work | Sequential steps |
| Credentials in files or environment variables | The user's own Dynatrace auth through the SDKs; external secrets in the credential vault |
| Context checks and switching (`dtctl config`), `dtctl auth login`, OAuth failures | Gone: the engine runs on the tenant Assist is on, as the signed-in user |
| Values the agent computes (labels, dates, shares, ratings), checks it makes against the data | DQL columns; engine steps only for what DQL can't do, with a failed check as `Exit 3` listing every problem |
| Setup and install steps | Gone; requirements move to a reference for whoever installs the skill |

Some things can't be ported: anything that needs the user's disk, a browser, or one call over 120 s that can't be split into steps. Say so and leave it out.

## Steps

1. **Read the whole original:** SKILL.md, every reference, script and asset. For each script, note what it reads, writes and prints, and which SKILL.md steps call it.
2. **Plan the edition** with Design in dt-assist-build. For each script, ask whether DQL plus fixed markup can produce its output. Only what's left needs an engine, with steps and a work document. Note which references the agent still needs, and what can't be ported.
3. **Prompt-only: write the queries.** Move each script's maths into the queries (shares, changes, ratings, chart heights), with `{{.var}}` for the user's choices. Run them on a test tenant and compare them with the original's tables for the same subject and window: they should differ by no more than rounding.
4. **Theme and markup.** Turn the original's CSS into a Pages theme, then write the fixed markup using only the theme's classes. See Pages themes in dt-assist-build. Push the theme with `push-theme.mjs` and validate a page built with it.
5. **Engine, if any.** Port the remaining scripts' logic into one `engine.mjs`:
   - Lift the pure functions.
   - Drop each script's command-line `main` (`parseArgs`, `process`, `fs`, `require`).
   - Inline text assets (templates, client scripts, libraries) as string constants.
   - If the original must stay the source (shared or copied files), write `gen-engine.mjs` to do the lifting instead of a hand copy.
   - Either way, have `test-engine.mjs` run the original script and the engine on the same data and compare the results, so the port can't drift unnoticed.
6. **Write the Assist SKILL.md**, prompt-only or from the engine skeleton. Keep the original's stages and judgement rules, and swap every command for its row in the table above. Keep the description's triggers, worded with Dynatrace terms.
7. **Write the references.** These are the original's agent-facing references, reworded where they name scripts, flags or tables, plus the generated `queries.md` and the markup. Merge or trim them to at most 10, each under 50,000 characters. SKILL.md doesn't count. With an engine, `run.md` and the engine parts do count: about one part per 100 KB of engine (`pack.mjs` prints the count).
8. **Test, pack, upload** as in dt-assist-build.

## Layout

```
<original>/                 unchanged
<original>/dt-assist/       a layout from dt-assist-build: prompt-only (skill/, queries/, theme.html, pack.mjs) or with an engine
```

Or keep the editions together in a plugin of Assist skills, as dt-assist-toolkit does.

If generated references come from the original's files (for example `queries.md`, or a prompt with a script's flags reworded), have `pack.mjs` write them into a temporary copy of `skill/` before packing. Make it fail when an expected passage is missing, so a change to the original can't slip through unnoticed.
