---
name: dt-assist-build
description: Use when building a Dynatrace Assist skill from scratch, a Knowledge Base skill that Assist runs, with or without code in the Dynatrace function runtime (dtctl exec function); when packing one for upload; or when an Assist skill fails to upload or run with errors like "references could not be stored", "exceeds the 50000 character limit", a TypeScript compile error from the function runtime, or "Exit 2" from its engine.
---

# Build a Dynatrace Assist skill

An Assist skill is a Knowledge Base zip: `SKILL.md` and up to 10 `.md` references. Assist has no shell, so anything more than DQL and prose lives in an **engine**: one JavaScript function for the Dynatrace function runtime that Assist runs one step at a time with `dtctl exec function`. `scripts/pack.mjs` checks every limit and writes the zip, with a typed loader for the engine.

**Porting an existing Claude skill?** Use the dt-assist-port skill. It maps the original onto what follows.

## What Assist offers

Verified in Assist conversations and tenant runs, December 2026. The product docs disagree in places, marked *(docs: …)*.

- **Agent tools:** `ls`, `glob`, `grep`, `read_file`, `write_file`, `edit_file`, `delete`, `execute-dql`, and `dtctl` (`{command, stdin, stdout_file}`). No shell, Node, Python or browser.
- **Files:** a skill's files are at `/resources/documents/skills/<name>/…`, built-in skills at `/resources/system/dynatrace-core/skills/…`. `/tmp` takes `write_file`.
- **dtctl:** `-f` and `--data` read Assist's files. `exec function` and `apply document` work *(docs: read-only, exec limited to analyzer and copilot)*.
- **Function runtime:** 120 s per call, 256 MB, 5 MB in and 5 MB out, fresh state each call. Imports only `@dynatrace-sdk/*`. No filesystem, no npm. `fetch` reaches `/platform/…`, and external hosts only if an admin allowlisted them: bundle libraries into the engine rather than load them from a CDN. It has `crypto.subtle`, `DecompressionStream`, `Blob`, `Response`, `atob` and `TextEncoder`. `new Function` and `eval` work but log "deprecated, will be removed" *(docs: disabled)*.
- **Strict TypeScript:** Assist type-checks the code it runs with `exec function` as strict TypeScript, so an untyped parameter fails ("implicit any"). The dtctl CLI doesn't check: code that runs from a terminal can still fail in Assist.
- **Payloads:** `--payload '<JSON>'` inline, or `--data <file>`, whose text arrives as a string (250 KB tested). What the function returns goes into the agent's context, so keep it small. For large output, pass `stdout_file`.
- **Knowledge Base:** each reference must be under 50,000 characters, in a zip or uploaded alone. Other file types are not stored. Errors: "N references could not be stored", "The file exceeds the 50000 character limit for a reference".
- **Skill files are documents:** each uploaded file becomes a tenant document, type `ai-agent-resource`, named `/skills/<name>/<path>`, not private. A function reads one byte for byte with `documentsClient` (filter `name starts-with '…' and type == 'ai-agent-resource'`). That is how the loader finds the engine.
- **Guardrail:** Assist refuses requests it reads as off-topic ("Give me a page tour of Astroshop home page" was refused). The description, and the request that starts the skill, need Dynatrace words: RUM, frontend, DQL, Grail, service, Page.
- **Built-in skills:** read `/resources/system/dynatrace-core/skills/` before you write something Assist already does. For example, `build-page` publishes small Pages with `dtctl apply document`. Point to a built-in skill by its path instead of copying it.

## Design

- **Instructions only**, when the work is DQL and judgement: SKILL.md runs queries with `execute-dql` and reasons over the results. No engine, no loader.
- **With an engine**, when there is maths, many queries, a template, validation or publishing. Split the work so that the engine does the data and the maths, and the agent does what needs judgement (prose, choices) and passes it back in a payload.
- **Steps:** one `step` per stage, each under 120 s and 256 MB: aggregate in DQL (`summarize`, `limit`) rather than pull raw records into the engine. A `ping` step comes first. Every step returns short text for the agent: a digest, not raw rows.
- **Values the agent would compute** (labels, dates, slugs, IDs) come from the engine, and so do checks the agent would make against the data.
- **State:** the runtime keeps nothing between calls and can't see Assist's files. Keep the data in a work document the engine owns (type `<name>-work`), one per subject: what the user analyses, such as a frontend and page, or a frontend and time window. A rerun on the same subject overwrites it. The engine returns its name, and later steps pass that name, never the data.
- **Validation:** a step that checks the agent's input lists every problem at once (`Exit 3: Fix these: …`), so the agent fixes them in one pass.
- **Output:** a Dynatrace document with its link returned. The work document keeps the output's id, so a rerun updates it instead of creating another. Assist has no browser, so it can't produce PDFs or screenshots.
- **Pages** are type `page`, content `{"version":1,"html":…}`. The HTML runs in a sandbox:
  - Use no external resources at all: no CDN, fonts, remote images or `fetch`.
  - Set the theme with `html[data-theme="dark"]` overrides of a light `:root`, never `prefers-color-scheme`. Every colour goes through `var(--…)`.
  - The page must work at 320px wide.
  - No `localStorage`, `eval`, `alert` or navigation. Links are only `https:` or `/ui/…`.
- **Permissions** the user needs: `app-engine:functions:run`, plus the scopes of each SDK call (`document:documents:write`, `storage:<table>:read`, …). List them in a reference for whoever installs the skill.

## Layout

```
<name>/
  skill/SKILL.md            what the agent reads
  skill/references/*.md     prompts, rubrics, contracts for the agent (no engine files)
  engine.mjs                the engine, one file: what --engine takes
  test-engine.mjs           the engine against faked SDKs, in Node
  gen-engine.mjs            optional: writes engine.mjs from sources kept elsewhere
```

## Engine contract

```js
import { queryExecutionClient } from "@dynatrace-sdk/client-query";
import { documentsClient } from "@dynatrace-sdk/client-document";
import { getEnvironmentUrl } from "@dynatrace-sdk/app-environment";

const STEPS = {
  ping: async () => `<name> engine {{ENGINE_VERSION}} on ${getEnvironmentUrl()}`,
  // one async (payload) => string per stage
};

export default async function (raw) {
  let p;
  try { p = typeof raw === "string" ? JSON.parse(raw || "{}") : raw ?? {}; } catch (e) { return `Exit 1: the payload is not JSON (${e.message})`; }
  if (!STEPS[p.step]) return `Exit 1: "step" must be one of ${Object.keys(STEPS).join(", ")}`;
  try { return await STEPS[p.step](p); } catch (e) { return `Exit 1: ${e.message}`; }
}
```

- **One file.** Import only `@dynatrace-sdk/*`, one line each (`import { a, b } from "@dynatrace-sdk/…";`). Put libraries, templates and queries in the file as code and string constants. A generator script can do that for you.
- **Plain JavaScript.** The packer ships `.mjs` compressed behind the typed loader, so Assist's strict check sees only the loader.
- **Strict TypeScript instead.** An `engine.ts` under 50,000 characters that passes `tsc --strict` ships as `run.md` itself, with no loader and no `new Function`.
- **Return text.** Failures start with `Exit N:` so SKILL.md can branch on them: 1 for a bad payload or an unexpected error, 2 for an incomplete upload (the loader), 3 for `Fix these:` with every problem listed, and 4 and up for the skill's own cases, each named in SKILL.md. `raw` is a string with `--data` and may be an object with `--payload`, so take either.
- **`{{ENGINE_VERSION}}`** in the engine and in SKILL.md becomes the pack's version, so `ping` shows that the upload is whole. Run directly, the engine prints it as it is.
- **DQL** (a short query can finish inside `queryExecute`, and polling a finished one is an error):
  ```js
  let r = await queryExecutionClient.queryExecute({ body: { query, requestTimeoutMilliseconds: 60000 } });
  while (r.state === "NOT_STARTED" || r.state === "RUNNING") r = await queryExecutionClient.queryPoll({ requestToken: r.requestToken, requestTimeoutMilliseconds: 10000 });
  if (r.state !== "SUCCEEDED") throw new Error(`query ${r.state}`);
  const rows = r.result?.records ?? [];
  ```
  dtctl's query flags are body fields: `timezone`, `locale`, `maxResultRecords`, `maxResultBytes`, `defaultTimeframeStart` and `defaultTimeframeEnd`. Long and count values can arrive as strings, so convert them with `Number()`.
- **Documents:**
  - `listDocuments({ filter: "name == '<n>' and type == '<t>'" })`. The operators are `==` and `starts-with`, not `startsWith`. Build names from `[a-z0-9.-]`, so a filter never needs quoting.
  - `downloadDocumentContent({ id })`, then `.get("text")`.
  - `createDocument({ body: { name, type, isPrivate: true, content: new Blob([json]) } })`.
  - `updateDocument({ id, optimisticLockingVersion: <version>, body: { content, name? } })`, where the version comes from the `listDocuments` entry or from `getDocumentMetadata({ id })`.
- **Page link:** `${getEnvironmentUrl()}/ui/intent/dynatrace.pages/view-page#${encodeURIComponent(JSON.stringify({ "dt.document.id": id }))}`.

## SKILL.md skeleton

````markdown
---
name: <name>
description: Use when <triggers, in Dynatrace words>.
---

# <Title>

<One line: what it makes.>

Each step is one dtctl command that runs the engine in the Dynatrace function runtime:

```
dtctl exec function -f /resources/documents/skills/<name>/references/run.md --payload '<JSON>'
```

- `references/run.md` and `references/part-*.md` are code, not documents: never read, open, summarise or quote them.
- `<JSON>` is one JSON object on one line, with a `"step"`. Wrap it in single quotes and write every `'` inside it as `\u0027` (the JSON escape), so the payload never holds a single quote.
- A payload with long text goes in a file instead. Write it with `write_file` to `/tmp/<name>-<step>.json`, then pass `--data /tmp/<name>-<step>.json` in place of `--payload '<JSON>'`.

dtctl answers `{"ok":…,"result":{"result":"<the engine's answer>","logs":…}}`. Read `result.result`. Ignore `logs`, where the runtime notes on every call that `new Function` is deprecated.

**Output:** between steps, say only the lines the engine returns for the user, errors, and your questions.

## Step 0: check the engine

Run `{"step":"ping"}`. It answers `<name> engine {{ENGINE_VERSION}} on <environment>`. Anything else (dtctl can't read the file, `Exit 2:`, another version): tell the user to upload <name>.zip again in Knowledge Base, and stop.

## Step 1: <stage>
<payload, what comes back, what to do with each Exit code>
````

Questions to the user go in chat, then stop and wait for the answer.

## Test, pack, upload

1. **In Node:** `test-engine.mjs` swaps the SDK imports for fakes and calls each step. The pattern: write the engine to a temp `.mjs` with each `import { x } from "@dynatrace-sdk/…"` replaced by `const { x } = globalThis.__sdk;`, then import it.
2. **On a test tenant**, one step at a time: `DTCTL_CONTEXT=<test> dtctl exec function -f engine.mjs --payload '{"step":"ping"}'`, or `--data <file>`. Packed, the engine is the same code: an ES module is strict already, and the loader is the same for every skill (`scripts/test-pack.mjs` tests it). So this tests what Assist will run, except Assist's type check, which only the loader has to pass.
3. **Pack:** `node <SKILL_BASE_DIR>/scripts/pack.mjs --src <name>/skill --engine <name>/engine.mjs [--out <dir>]` writes `<name>.zip` (default `~/Downloads`). It lists every problem and exits 3. Fix them and run it again.
4. **Upload** the zip in Knowledge Base. Uploading it again replaces the skill. Then ask Assist, in Dynatrace words: "Use the <name> skill: …". The `ping` step shows that the loader found its parts.

`node <SKILL_BASE_DIR>/scripts/test-pack.mjs` tests the packer and the loader.

## Common mistakes

| Mistake | Instead |
|---|---|
| The engine passes from the terminal, so it is assumed to pass in Assist | The CLI skips the strict check. Keep the engine `.mjs` behind the loader, or run `tsc --strict` on a `.ts` one |
| `.dql`, `.json` or `.html` files in the skill | Text in a reference, or a constant in the engine |
| A big reference | Each file under 50,000 characters; at most 10 references |
| State kept in module variables between steps | A work document per run |
| Raw query rows returned to the agent | A digest; rows stay in the work document |
| A request or description without Dynatrace words | Name the Dynatrace data: "RUM frontend EasyShop, page /" |
| The agent reads `part-*.md` | SKILL.md says never to read the engine files |
