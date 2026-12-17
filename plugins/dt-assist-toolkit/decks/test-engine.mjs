// node decks/test-engine.mjs: each deck's Dynatrace Assist engine over insights-toolkit's Astroshop fixture, with the
// SDKs faked in memory. It must sample as run-queries.mjs did, resume queries still running, print the CLI's tables,
// build the CLI's deck, refuse broken findings, then publish once and update after. The packer must accept the skill.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DECKS, PACKER, SRC, engineSource, writeSource } from "./gen.mjs";

const { pack } = await import(pathToFileURL(PACKER));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "deck-assist-test-"));
const realNow = Date.now;

for (const deck of Object.keys(DECKS)) {
  const dir = path.join(SRC, deck), FX = path.join(dir, "assets", "fixtures");
  const B = await import(pathToFileURL(path.join(dir, "scripts", "build-deck.mjs")));
  const D = await import(pathToFileURL(path.join(dir, "scripts", "data.mjs")));
  const K = await import(pathToFileURL(path.join(dir, "scripts", "deck-kit.mjs")));
  const cliData = deck === "monthly-deck" ? D.buildCurrentMonthData(path.join(FX, "data")) : D.buildTrendingData(path.join(FX, "data"), 6);
  const findingsMd = fs.readFileSync(path.join(FX, "findings.md"), "utf8");
  const sampled = JSON.parse(fs.readFileSync(path.join(FX, "data", "sampling.json"), "utf8"));
  const Q = path.join(dir, "references", "queries"), FRONTEND = 'Astro"shop';
  const fill = (n) => fs.readFileSync(path.join(Q, `${n}.dql`), "utf8").replaceAll("{{.frontend}}", 'Astro\\"shop');
  const names = fs.readdirSync(Q).filter((f) => f.endsWith(".dql")).map((f) => f.slice(0, -4));
  const rows = (n) => { const r = JSON.parse(fs.readFileSync(path.join(FX, "data", `${n}.json`), "utf8")).result; return r.records.map((x) => ({ ...r.constant, ...x })); };

  // Grail: each query answers its fixture rows; a probe answers a scan that gives the ratio the fixture was sampled at.
  // "slow" stays running through the first queries call.
  let skew = 0, slowPolls = 0;
  const slow = names[0], executed = [];
  Date.now = () => realNow() + skew;
  const done = (records, scannedBytes = 1) => ({ state: "SUCCEEDED", result: { records, metadata: { grail: { scannedBytes } } } });
  const queryExecutionClient = {
    queryExecute: async ({ body }) => {
      if (body.query.endsWith("| summarize c = count()")) {
        const n = names.find((x) => fill(x).startsWith(body.query.split("\n| summarize")[0]));
        assert.equal(body.defaultSamplingRatio, 1000);
        return done([{ c: 1 }], sampled[n] === 10 ? 0.5e9 : 1e6);
      }
      if (/^timeseries loads/.test(body.query)) return done([{ "frontend.name": "Astroshop", page_loads: 42 }]);
      const n = names.find((x) => fill(x) === body.query) ?? assert.fail(`unexpected query ${body.query.slice(0, 80)}`);
      executed.push(n);
      assert.equal(body.defaultSamplingRatio ?? 1, sampled[n], `${n} sampled as run-queries.mjs did`);
      return n === slow ? { state: "RUNNING", requestToken: "tok-slow" } : done(rows(n));
    },
    queryPoll: async ({ requestToken }) => {
      assert.equal(requestToken, "tok-slow");
      if (slowPolls++ === 0) { skew += 200000; return { state: "RUNNING" }; }
      return done(rows(slow));
    },
  };
  const docs = new Map();
  const put = async (id, body, version) => docs.set(id, { ...docs.get(id), ...body, id, version, text: body.content ? await body.content.text() : docs.get(id).text });
  globalThis.__sdk = {
    queryExecutionClient,
    getEnvironmentUrl: () => "https://demo.example/",
    documentsClient: {
      listDocuments: async ({ filter }) => {
        const [, n, t] = filter.match(/name == '(.*)' and type == '(.*)'/);
        return { documents: [...docs.values()].filter((d) => d.name === n && d.type === t) };
      },
      downloadDocumentContent: async ({ id }) => ({ get: async () => docs.get(id).text }),
      getDocumentMetadata: async ({ id }) => docs.get(id) ?? Promise.reject(new Error("404")),
      createDocument: async ({ body }) => { const id = `doc${docs.size + 1}`; await put(id, body, 1); return docs.get(id); },
      updateDocument: async ({ id, optimisticLockingVersion: v, body }) => { assert.equal(v, docs.get(id).version); await put(id, body, v + 1); return {}; },
    },
  };
  const f = path.join(tmp, `${deck}.mjs`);
  fs.writeFileSync(f, engineSource(deck).replace(/^import \{ (\w+) \} from "@dynatrace-sdk\/[\w-]+";$/gm, (_, n) => `const { ${n} } = globalThis.__sdk;`));
  const engine = (await import(pathToFileURL(f))).default, run = (p) => engine(JSON.stringify(p));

  assert.equal(await run({ step: "ping" }), `${deck} engine {{ENGINE_VERSION}} on https://demo.example/`);
  assert.match(await run({ step: "nope" }), /^Exit 1: "step" must be one of ping, frontends, queries, tables, publish$/);
  assert.equal(await run({ step: "frontends" }), "42\tAstroshop");

  const first = await run({ step: "queries", frontend: FRONTEND });
  assert.match(first, new RegExp(`^Exit 5: 1 queries are still running[\\s\\S]*\\n${slow}: still running`), first);
  const second = await run({ step: "queries", frontend: FRONTEND });
  assert.equal(executed.filter((n) => n === slow).length, 1, "the second call polls the running query instead of starting it again");
  const name = second.match(/\nName: (\S+)$/)?.[1] ?? assert.fail(second);
  assert.match(name, new RegExp(`^astro-shop-${deck}-\\d{4}-\\d{2}$`));
  for (const n of names) assert.ok(second.includes(`${n}: ${rows(n).length} rows${sampled[n] > 1 ? ` (sampled 1:${sampled[n]})` : ""}`), `${n} line in\n${second}`);

  assert.equal(await run({ step: "tables", name }), D.renderTables(cliData), "the engine prints the CLI's tables");

  const broken = findingsMd.replace(/^Headline: .*\n/m, "");
  assert.match(await run({ step: "publish", name, findings: broken }), /^Exit 3: Fix these\. Findings don't fit the deck:\n- Traffic: missing the "Headline:" line/);
  assert.equal([...docs.values()].filter((d) => d.type === "page").length, 0, "nothing published on Exit 3");

  const created = await run({ step: "publish", name, findings: findingsMd });
  assert.match(created, /^created: https:\/\/demo\.example\/ui\/intent\/dynatrace\.pages\/view-page#%7B%22dt\.document\.id%22%3A%22doc\d+%22%7D\nPage: Astro"shop · /, created);
  const page = [...docs.values()].find((d) => d.type === "page"), html = JSON.parse(page.text).html;
  const generatedAt = html.match(/Generated ([^<]+)<\/span>/)[1];
  const cliHtml = B.buildDeck({ data: cliData, findings: K.parseFindings(findingsMd, B.SPEC), frontend: FRONTEND, environment: "demo", generatedAt, sampling: K.samplingNote(path.join(FX, "data")) });
  assert.equal(html, cliHtml, "the engine builds the CLI's deck");
  assert.equal(page.name, created.split("\nPage: ")[1]);

  assert.equal(await run({ step: "publish", name, note: "Before: wording" }), created.replace("created", "updated"), "a republish keeps the Page");
  assert.equal(docs.get(page.id).version, 2);
  // A fresh queries run for the same frontend refreshes the data and keeps the Page.
  slowPolls = 1;
  assert.match(await run({ step: "queries", frontend: FRONTEND }), /\nName: /);
  assert.equal(await run({ step: "publish", name }), created.replace("created", "updated"));

  // The packer takes the skill: references, sizes, steps.
  const out = pack(writeSource(deck, path.join(tmp, `${deck}-src`)));
  assert.deepEqual(out.problems, [], out.problems.join("\n"));
  assert.deepEqual(out.warnings, [], out.warnings.join("\n"));
  console.log(`${deck}: ok (engine in ${out.parts} part${out.parts > 1 ? "s" : ""})`);
}
Date.now = realNow;
fs.rmSync(tmp, { recursive: true, force: true });
