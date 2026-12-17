// node page-tour/test-engine.mjs: the Dynatrace Assist engine, as shipped (run.md loading its parts), over insights-toolkit's
// Astroshop fixture with the SDKs faked in memory. It must list the same waterfall and build the same page as the CLI,
// then publish it once and update it after.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { enginePack } from "./pack.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "insights-toolkit", "skills", "page-tour");
const { tourName } = await import(pathToFileURL(path.join(ROOT, "scripts", "lib", "tour.mjs")));
const FX = path.join(ROOT, "assets", "fixtures", "astroshop");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "page-tour-assist-test-"));
// The fixture is a run-queries.mjs work dir packed into one file; unpack it for the CLI.
const WORK = path.join(tmp, "work"), packed = JSON.parse(fs.readFileSync(path.join(FX, "work.json"), "utf8"));
fs.mkdirSync(path.join(WORK, "data"), { recursive: true });
fs.writeFileSync(path.join(WORK, "meta.json"), JSON.stringify(packed.meta));
for (const [name, env] of Object.entries(packed.data)) fs.writeFileSync(path.join(WORK, "data", `${name}.json`), JSON.stringify(env));
const good = JSON.parse(fs.readFileSync(path.join(FX, "tour.json"), "utf8"));
fs.writeFileSync(path.join(tmp, "tour.json"), JSON.stringify(good));
const cli = spawnSync(process.execPath, [path.join(ROOT, "scripts", "build-tour.mjs"), "--work", WORK, "--findings", path.join(FX, "findings.md"), "--tour", path.join(tmp, "tour.json"), "--out", path.join(tmp, "out.html")], { encoding: "utf8" });
assert.equal(cli.status, 0, cli.stderr);

{
  const cliHtml = fs.readFileSync(path.join(tmp, "out.html"), "utf8");
  const cliWaterfall = spawnSync(process.execPath, [path.join(ROOT, "scripts", "build-tour.mjs"), "--work", WORK, "--print-waterfall"], { encoding: "utf8" }).stdout.trim();
  const docs = new Map();
  const put = async (id, body, version) => docs.set(id, { ...docs.get(id), ...body, id, version, text: body.content ? await body.content.text() : docs.get(id).text });
  globalThis.__sdk = {
    queryExecutionClient: {},
    getEnvironmentUrl: () => "https://tenant.example/",
    documentsClient: {
      listDocuments: async ({ filter }) => {
        const [, op, n, t] = filter.match(/name (==|starts-with) '(.*)' and type == '(.*)'/);
        return { documents: [...docs.values()].filter((d) => (op === "==" ? d.name === n : d.name.startsWith(n)) && d.type === t) };
      },
      downloadDocumentContent: async ({ id }) => ({ get: async () => docs.get(id).text }),
      getDocumentMetadata: async ({ id }) => docs.get(id) ?? Promise.reject(new Error("404")),
      createDocument: async ({ body }) => { const id = `doc${docs.size + 1}`; await put(id, body, 1); return docs.get(id); },
      updateDocument: async ({ id, optimisticLockingVersion: v, body }) => { assert.equal(v, docs.get(id).version); await put(id, body, v + 1); return { documentMetadata: docs.get(id) }; },
    },
  };
  // As shipped: run.md loads the engine parts from the skill's documents.
  const { run: loader, parts } = enginePack();
  for (const [i, text] of parts.entries()) docs.set(`part${i}`, { id: `part${i}`, name: `/skills/page-tour/references/part-${i + 1}.md`, type: "ai-agent-resource", text });
  const f = path.join(tmp, "run.mts"); // run.md is TypeScript: Node strips the types from .mts
  fs.writeFileSync(f, loader.replace(/^import \{ (\w+) \} from "@dynatrace-sdk\/[\w-]+";$/gm, (_, n) => `const { ${n} } = globalThis.__sdk;`));
  const engine = (await import(pathToFileURL(f))).default, run = (p) => engine(JSON.stringify(p));
  const name = tourName(packed.meta.frontend, packed.meta.page);
  await put("work", { name, type: "page-tour-work", content: new Blob([JSON.stringify(packed)]) }, 1);
  assert.match(await run({ step: "ping" }), /^page-tour engine \S+ on https:\/\/tenant\.example\/$/);
  assert.match(await run({ step: "nope" }), /^Exit 1: "step" must be one of/);
  const read = await run({ step: "read", name });
  assert.ok(read.startsWith("Context digest:\n{") && read.endsWith(`Waterfall listing:\n${cliWaterfall}`), read.slice(0, 300));
  const built = await run({ step: "build", name, findings: fs.readFileSync(path.join(FX, "findings.md"), "utf8"), tour: good });
  assert.match(built, /html: Banner in the HTML ≈ 448 ms \(saves 556 ms, 55%\)/, built);
  assert.equal(JSON.parse(docs.get("work").text).html, cliHtml, "the engine builds the CLI page");
  assert.match(await run({ step: "build", name, tour: { ...good, beats: [] } }), /^Exit 3: Fix these[\s\S]*beats is empty/);
  const created = await run({ step: "publish", name });
  assert.match(created, /^created: https:\/\/tenant\.example\/ui\/intent\/dynatrace\.pages\/view-page#/);
  const page = [...docs.values()].find((d) => d.type === "page");
  assert.equal(JSON.parse(page.text).html, cliHtml);
  assert.equal(await run({ step: "publish", name }), created.replace("created", "updated"));
  assert.equal(docs.get(page.id).version, 2);
  docs.get("part1").text += " ";
  assert.match(await run({ step: "ping" }), /^Exit 2: the page-tour skill is missing part-2\.md/);
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log("ok");
