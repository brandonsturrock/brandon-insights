---
name: dt-assist-port
description: Use when converting a standalone Claude skill (a SKILL.md with references, scripts or assets, for Claude Code or claude.ai) into a Dynatrace Assist skill for Knowledge Base, or when a skill that works in Claude doesn't upload to or run in Dynatrace Assist (node, python or bash scripts, AskUserQuestion, local files, PDFs).
---

# Port a Claude skill to Dynatrace Assist

**REQUIRED:** load the dt-assist-build skill first. It covers what Assist offers, the engine contract, the SKILL.md skeleton and the packer. This skill maps the original onto it.

The port is a second edition: the original stays as it is, and the Assist edition sits next to it.

## Map the original

| Claude skill | Assist edition |
|---|---|
| `<SKILL_BASE_DIR>/x`, relative paths | `/resources/documents/skills/<name>/x` |
| Read, Grep, Glob, Write, Edit | `read_file`, `grep`, `glob`, `write_file`, `edit_file` |
| `dtctl query …` | The `execute-dql` tool, or `dtctl` as before. In the engine, `queryExecutionClient` |
| A `node`, `python` or `bash` script | A step of the engine, with the script's arguments in the payload |
| Files passed between scripts | A work document per subject, which steps find by name |
| AskUserQuestion | A question in chat; stop until the user answers. Paged options ("Show more…") become a numbered list the engine returns, capped |
| HTML, PDF or files in ~/Downloads, `open` | A Dynatrace document the engine creates (a Page, notebook or dashboard), with its link. A PDF has no equivalent |
| `.dql`, `.json`, templates, other assets | Text in an `.md` reference (the agent reads it) or a constant in the engine (the engine uses it) |
| npm packages | Web APIs and the SDKs, or the package's source bundled into the engine |
| Python | Ported to JavaScript |
| Subagents, parallel work | Sequential steps |
| Credentials in files or environment variables | The user's own Dynatrace auth through the SDKs; external secrets in the credential vault |
| Context checks and switching (`dtctl config`), `dtctl auth login`, OAuth failures | Gone: the engine runs on the tenant Assist is on, as the signed-in user |
| Values the agent computes (labels, dates, slugs), checks it makes against the data | Engine steps; a failed check is `Exit 3` with every problem |
| Setup and install steps | Gone; requirements move to a reference for whoever installs the skill |

Some things can't be ported: anything that needs the user's disk, a browser, or one call over 120 s that can't be split into steps. Say so and leave it out.

## Steps

1. **Read the whole original:** SKILL.md, every reference, script and asset. For each script, note what it reads, writes and prints, and which SKILL.md steps call it.
2. **Plan the edition** with Design in dt-assist-build: which scripts become which engine steps, what goes into the work document, which references the agent still needs, and what can't be ported.
3. **Write the engine.** Port the scripts' logic into one `engine.mjs`:
   - Lift the pure functions.
   - Drop each script's command-line `main` (`parseArgs`, `process`, `fs`, `require`).
   - Inline text assets (templates, client scripts, libraries) as string constants.
   - If the original must stay the source (shared or copied files), write `gen-engine.mjs` to do the lifting instead of a hand copy.
   - Either way, have `test-engine.mjs` run the original script and the engine on the same data and compare the results, so the port can't drift unnoticed.
4. **Write the Assist SKILL.md** from the skeleton. Keep the original's stages and judgement rules, and swap every command for its row in the table above. Keep the description's triggers, worded with Dynatrace terms.
5. **Write the references.** These are the original's agent-facing references, reworded where they name scripts or flags. Merge or trim them to at most 10, each under 50,000 characters. SKILL.md doesn't count, but `run.md` and the engine parts do: about one part per 100 KB of engine (`pack.mjs` prints the count).
6. **Test, pack, upload** as in dt-assist-build.

## Layout

```
<original>/                 unchanged
<original>/dt-assist/       the layout of dt-assist-build: skill/, engine.mjs, test-engine.mjs, gen-engine.mjs
```

If generated references come from the original's files (for example a reference with a script's flags reworded), have the generator write them into `dt-assist/skill/` before packing.
