// node scripts/test-build-tour.mjs: builds the committed Astroshop fixture and checks the tour contract.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseEnvelope } from "./run-queries.mjs";
import { browserPlan, browserNote, rebase, startTier, tourName } from "./lib/tour.mjs";
import { enginePack } from "./pack-assist.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const FX = path.join(ROOT, "assets", "fixtures", "astroshop");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "page-tour-test-"));
// The fixture is a run-queries.mjs work dir packed into one file (it keeps the skill zip small); unpack it.
const WORK = path.join(tmp, "work"), packed = JSON.parse(fs.readFileSync(path.join(FX, "work.json"), "utf8"));
fs.mkdirSync(path.join(WORK, "data"), { recursive: true });
fs.writeFileSync(path.join(WORK, "meta.json"), JSON.stringify(packed.meta));
for (const [name, env] of Object.entries(packed.data)) fs.writeFileSync(path.join(WORK, "data", `${name}.json`), JSON.stringify(env));
const build = (tour, extra = []) => {
  const t = path.join(tmp, "tour.json");
  fs.writeFileSync(t, JSON.stringify(tour));
  return spawnSync(process.execPath, [path.join(ROOT, "scripts", "build-tour.mjs"), "--work", WORK, "--findings", path.join(FX, "findings.md"), "--tour", t, "--out", path.join(tmp, "out.html"), ...extra], { encoding: "utf8" });
};
const good = JSON.parse(fs.readFileSync(path.join(FX, "tour.json"), "utf8"));

{
  // --check runs the page's script in node:vm, so the estimates need no browser.
  const r = build(good, ["--check"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /html: Banner in the HTML ≈ 448 ms \(saves 556 ms, 55%\)/);
  const html = fs.readFileSync(path.join(tmp, "out.html"), "utf8");
  assert.ok(html.startsWith("<!DOCTYPE html>"), "Pages needs a doctype");
  assert.ok(!/\{\{[A-Z_]+\}\}/.test(html), "every placeholder filled");
  assert.ok(!/<(script|link)[^>]+(src|href)="https?:/i.test(html), "no external resources (Pages sandbox)");
  assert.match(html, /"pageResources":\{"rows":\[\{/, "the All loads tab gets the fixture's resources");
}

// The Dynatrace Assist engine (pack-assist.mjs) over the same fixture, with the SDKs faked in memory: it must list the
// same waterfall and build the same page as the CLI, then publish it once and update it after.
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

// The rules an author breaks: each is reported, all at once, with exit 3.
{
  const bad = structuredClone(good);
  bad.beats[2].where = { url: "no-such-file" };
  const w = bad.beats.find((b) => b.kind === "whatif");
  w.model = { teleport: true };
  delete w.note;
  bad.beats.at(-1).points.push("{est:nope}");
  const r = build(bad);
  assert.equal(r.status, 3);
  for (const msg of ["matches no request", "unknown model keys teleport", "needs a note", "{est:nope} names no earlier scenario"])
    assert.ok(r.stderr.includes(msg), `reports: ${msg}\n${r.stderr}`);
}

// Browser plan: Chromium with full data first, Presto Opera never, top non-Chromium last.
{
  const rows = ["IE", "Opera", "Chrome"].map((n) => ({ "browser.name": n }));
  assert.deepEqual(browserPlan(rows), [["Opera", 107], ["Chrome", 107], ["Opera", 58], ["Chrome", 58], ["Opera", 15], ["Chrome", 15], ["IE", 0]]);
  assert.deepEqual(browserPlan(rows, "Firefox"), [["Firefox", 0]]);
  assert.match(browserNote("Chrome", "Chrome", 107), /^top browser; reports render-blocking/);
  assert.match(browserNote("Safari", "Microsoft Edge", 107), /Safari is the top browser but reports no render-blocking/);
  assert.match(browserNote("Chrome", "Chrome", 58), /no Chromium 107\+ load matched/);
}
// Starting window from the 2-hour baseline's scan, on measured tenants: 4.1 GB failed at 24 h, 0.34 GB ran at 7 days.
assert.equal(startTier(4.1e9), "now()-2h");
assert.equal(startTier(1e9), "now()-1d");
assert.equal(startTier(0.34e9), "now()-7d");
assert.equal(startTier(undefined), "now()-7d");
// A refused query is a failure, not zero rows; constant columns merge back into rows.
assert.equal(parseEnvelope('{"ok":false,"error":{"message":"JOIN_RIGHT_TABLE_SIZE"}}').ok, false);
assert.deepEqual(parseEnvelope('{"ok":true,"result":{"kind":"records","constant":{"a":1},"records":[{"b":2}]}}').rows, [{ a: 1, b: 2 }]);
// Rebase: rows move to navigation start + performance.start_time, sorted.
{
  const rows = [
    { "performance.initiator_type": "img", start_time: "2026-12-01T10:00:00.000Z", "performance.start_time": "250000000", duration: "100000000" },
    { "performance.initiator_type": "navigation", start_time: "2026-12-01T10:00:01.000Z", "performance.start_time": "0", duration: "500000000" },
  ];
  assert.equal(rebase(rows), 2);
  assert.equal(rows[0]["performance.initiator_type"], "navigation");
  assert.equal(rows[1].start_time, "2026-12-01T10:00:01.250000000Z");
  assert.equal(rows[1].end_time, "2026-12-01T10:00:01.350000000Z");
}
// Files copied from the tools plugin's full-page-analysis stay byte-identical (skipped when installed on its own).
const FPA = path.join(ROOT, "..", "..", "..", "tools", "skills", "full-page-analysis");
if (fs.existsSync(FPA)) {
  const copied = ["scripts/build-report.mjs", "scripts/lib/normalize.mjs", "scripts/lib/findings.mjs", "scripts/lib/context.mjs",
    "assets/report.html.tmpl", "assets/strato-tokens.css", "references/findings-prompt.md",
    ...fs.readdirSync(path.join(ROOT, "references", "queries")).filter((f) => f.startsWith("fpa-")).map((f) => `references/queries/${f}`)];
  for (const f of copied) assert.equal(fs.readFileSync(path.join(ROOT, f), "utf8"), fs.readFileSync(path.join(FPA, f), "utf8"), `${f} differs from tools/full-page-analysis`);
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log("ok");
