// node scripts/test-pack.mjs: packs a sample skill, runs its loader against faked SDKs, and checks the limits.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { pack } from "./pack.mjs";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dt-assist-pack-test-"));
const write = (f, t) => { fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true }); fs.writeFileSync(path.join(tmp, f), t); };
write("ok/skill/SKILL.md", "---\nname: sample\ndescription: Use when testing.\n---\n\nRun `dtctl exec function -f /resources/documents/skills/sample/references/run.md` with {\"step\":\"ping\"}: `sample engine {{ENGINE_VERSION}}`. Read `references/notes.md`.\n");
write("ok/skill/references/notes.md", "# Notes\n");
// Hex noise compresses to half, so the engine needs several parts. Code after the default export still runs.
write("ok/engine.mjs", `import { getEnvironmentUrl } from "@dynatrace-sdk/app-environment";
const NOISE = "${randomBytes(75000).toString("hex")}";
export function helper() { return NOISE.length; }
export default async function (raw) {
  const p = typeof raw === "string" ? JSON.parse(raw) : raw;
  return p.step === "ping" ? \`sample engine {{ENGINE_VERSION}} on \${getEnvironmentUrl()} (\${helper()}, \${AFTER})\` : \`Exit 1: no step \${p.step}\`;
}
const AFTER = "after";
`);

const r = pack({ src: path.join(tmp, "ok/skill"), engine: path.join(tmp, "ok/engine.mjs") });
assert.deepEqual(r.problems, []);
assert.deepEqual(r.warnings, []);
assert.equal(r.name, "sample");
assert.ok(r.parts >= 2, `${r.parts} parts`);
assert.ok(r.files["SKILL.md"].includes(`sample engine ${r.version}`), "SKILL.md gets the version");

// The loader as Assist runs it: the parts are tenant documents, plus a same-named one by someone else.
const docs = Object.entries(r.files).filter(([f]) => f.startsWith("references/part-"))
  .map(([f, text], i) => ({ id: `d${i}`, name: `/skills/sample/${f}`, type: "ai-agent-resource", text }));
docs.unshift({ id: "other", name: "/skills/sample/references/part-1.md", type: "ai-agent-resource", text: "someone else's" });
globalThis.__sdk = {
  getEnvironmentUrl: () => "https://t.example/",
  documentsClient: {
    listDocuments: async ({ filter }) => {
      const [, n, t] = filter.match(/^name starts-with '(.*)' and type == '(.*)'$/);
      return { documents: docs.filter((d) => d.name.startsWith(n) && d.type === t) };
    },
    downloadDocumentContent: async ({ id }) => ({ get: async () => docs.find((d) => d.id === id).text }),
  },
};
const f = path.join(tmp, "run.mts"); // run.md is TypeScript: Node strips the types from .mts
fs.writeFileSync(f, r.files["references/run.md"].replace(/^import \{ (.*) \} from "@dynatrace-sdk\/[\w-]+";$/gm, "const { $1 } = globalThis.__sdk;"));
const run = (await import(pathToFileURL(f))).default;
assert.equal(await run('{"step":"ping"}'), `sample engine ${r.version} on https://t.example/ (150000, after)`);
docs.at(-1).text += " ";
assert.match(await run({ step: "ping" }), new RegExp(`^Exit 2: the sample skill is missing part-${r.parts}\\.md of engine ${r.version}\\. Upload sample\\.zip again\\.$`));

// Every limit is reported, all at once.
write("bad/SKILL.md", "---\nname: Bad Name\n---\nSee `references/missing.md`.\n");
write("bad/queries/q.dql", "fetch logs");
for (let i = 0; i < 11; i++) write(`bad/references/r${i}.md`, i ? "x" : "x".repeat(50000));
write("bad/engine.mjs", 'import fs from "node:fs";\nexport default async function () { return fs; }\n');
const b = pack({ src: path.join(tmp, "bad") }).problems.join("\n");
for (const msg of ["queries/q.dql: Knowledge Base stores only .md", "name: <lowercase-with-dashes>", "needs a description", "11 references", "references/r0.md: 50000 characters", "SKILL.md: links references/missing.md"])
  assert.ok(b.includes(msg), `reports: ${msg}\n${b}`);
write("bad/engine.mjs", 'import fs from "node:fs";\nexport default async function () { process.exit(fs); }\n');
const e = pack({ src: path.join(tmp, "ok/skill"), engine: path.join(tmp, "bad/engine.mjs") });
assert.ok(e.problems.join("\n").includes('inline this: import fs from "node:fs";'), e.problems.join("\n"));
assert.deepEqual(e.warnings, ['SKILL.md runs step "ping", which the engine doesn\'t seem to define', "engine: uses process, which the runtime doesn't have (fine if only inside a string)"]);

fs.rmSync(tmp, { recursive: true, force: true });
console.log("ok");
