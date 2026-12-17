// The Dynatrace Assist engine of monthly-deck and trending-deck: every step as one function for the Dynatrace function
// runtime,
//   dtctl exec function -f references/run.md --payload '{"step":"…", …}'
// decks/gen.mjs bundles this file with one deck's scripts from insights-toolkit (deck-kit, data, build-deck), its queries
// and its page assets (SKILL, DECK, QUERIES, FRONTENDS_DQL, VFS, K, D, B); it doesn't run on its own. Those scripts read
// files, so the bundle gives them an in-memory fs: the queried rows are mounted under /data, as run-queries.mjs writes them.
// The runtime keeps nothing between calls, so the rows, findings and Page id live in one private document per
// frontend and period (type <skill>-work).
import { queryExecutionClient } from "@dynatrace-sdk/client-query";
import { documentsClient } from "@dynatrace-sdk/client-document";
import { getEnvironmentUrl } from "@dynatrace-sdk/app-environment";

class StepError extends Error { constructor(msg, code) { super(msg); this.code = code; } }
const fail = (msg, code = 1) => { throw new StepError(msg, code); };
const need = (p, k) => p[k] ?? fail(`the payload needs "${k}"`);

// One call may run 120 s. Queries still running at BUDGET_MS keep their request token in the work document,
// and the next queries step polls them instead of starting again.
const BUDGET_MS = 90000;
// As run-queries.mjs: Grail returns a scan-limited fetch as a success, holding only the newest data it reached.
const PARTIAL = /scan limit|execution was stopped after/i;
// As run-queries.mjs: a raw-event query is sampled when a 1:1000 probe of its fetch and filter estimates more than 100 GB.
const SCAN_BUDGET_BYTES = 100e9, PROBE_RATIO = 1000, RATIOS = [1, 10, 100, 1000];
const pickRatio = (bytes) => RATIOS.find((r) => bytes / r <= SCAN_BUDGET_BYTES) ?? RATIOS.at(-1);
const probeText = (dql) => {
  const lines = dql.split(/\r?\n/).filter((l) => l.trim());
  return /^fetch\s+user\./.test(lines[0] ?? "") ? `${lines.slice(0, 2).join("\n")}\n| summarize c = count()` : null;
};
// dtctl --set fills {{.frontend}} as it is; a quote or backslash is escaped here so the name can't end the DQL string.
const fill = (dql, frontend) => dql.replace(/\{\{\.frontend\}\}/g, () => frontend.replace(/[\\"]/g, (c) => `\\${c}`));

const errText = (e) => {
  const d = e.body?.error?.details ?? {};
  return [d.errorType, d.errorMessage ?? e.body?.error?.message ?? e.message].filter(Boolean).join(": ");
};
// { rows, scannedBytes } | { token } (still running at the deadline) | { error }
async function run(query, ratio, deadline, token) {
  let r = token ? { state: "RUNNING" } : await queryExecutionClient.queryExecute({
    body: { query, requestTimeoutMilliseconds: 10000, maxResultRecords: 100000, ...(ratio > 1 ? { defaultSamplingRatio: ratio } : {}) },
  });
  token ??= r.requestToken; // poll answers carry no token
  // A short query can finish inside queryExecute; polling a finished one is an error.
  while (r.state === "NOT_STARTED" || r.state === "RUNNING") {
    const left = deadline - Date.now();
    if (left <= 0) return { token };
    r = await queryExecutionClient.queryPoll({ requestToken: token, requestTimeoutMilliseconds: Math.min(10000, left) });
  }
  if (r.state !== "SUCCEEDED") return { error: `query ${r.state}` };
  const g = r.result?.metadata?.grail ?? {};
  const partial = (g.notifications ?? []).map((n) => n.message ?? "").find((m) => PARTIAL.test(m));
  if (partial) return { error: `PARTIAL result (scan limit reached): ${partial}` };
  return { rows: r.result?.records ?? [], scannedBytes: Number(g.scannedBytes) || 0 };
}

const WORK = `${SKILL}-work`;
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9.-]+/g, "-").replace(/^-+|-+$/g, "");
const lastMonth = () => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); };
async function findWork(name) {
  if (!/^[a-z0-9.-]+$/.test(name || "")) fail(`"name" must be the Name line the queries step printed`);
  return (await documentsClient.listDocuments({ filter: `name == '${name}' and type == '${WORK}'` })).documents?.[0] ?? null;
}
const readWork = async (m) => JSON.parse(await (await documentsClient.downloadDocumentContent({ id: m.id })).get("text"));
const blob = (v) => new Blob([JSON.stringify(v)], { type: "application/json" });
const saveWork = (name, work, m) => m
  ? documentsClient.updateDocument({ id: m.id, optimisticLockingVersion: m.version, body: { content: blob(work) } })
  : documentsClient.createDocument({ body: { name, type: WORK, isPrivate: true, description: `Data for a ${SKILL} (Dynatrace Assist)`, content: blob(work) } });

// The rows as files where data.mjs and deck-kit.mjs look for them.
function mount(work) {
  const missing = Object.keys(QUERIES).filter((n) => !(n in work.data));
  if (missing.length) fail(`The queries haven't all finished (${missing.join(", ")}): run the queries step again.`);
  for (const [n, rows] of Object.entries(work.data)) VFS.set(`/data/${n}.json`, JSON.stringify(rows));
  VFS.set("/data/sampling.json", JSON.stringify(work.sampling));
  return DECK.data();
}
const unesc = (s) => s.replace(/&(lt|gt|quot|amp);/g, (_, e) => ({ lt: "<", gt: ">", quot: '"', amp: "&" })[e]);

const STEPS = {
  ping: async () => `${SKILL} engine ${VERSION} on ${getEnvironmentUrl()}`,
  async frontends() {
    const r = await run(FRONTENDS_DQL, 1, Date.now() + BUDGET_MS);
    if (!r.rows) fail(r.error ?? "the frontend list took too long; try again");
    return r.rows.map((x) => `${x.page_loads}\t${x["frontend.name"]}`).join("\n");
  },
  async queries(p) {
    const frontend = need(p, "frontend");
    if (!slug(frontend)) fail(`"frontend" must be a frontend name`);
    const name = `${slug(frontend)}-${SKILL}-${lastMonth()}`, m = await findWork(name), old = m ? await readWork(m) : null;
    // Resume only the same frontend's unfinished run; anything else starts fresh (and keeps the Page id).
    const resume = old?.meta.frontend === frontend && Object.keys(old.pending ?? {}).length > 0;
    const data = resume ? old.data : {}, sampling = resume ? old.sampling : {}, pending = resume ? old.pending : {}, errors = {};
    const deadline = Date.now() + BUDGET_MS, probes = new Map();
    const ratioFor = (text) => {
      if (!probes.has(text)) probes.set(text, run(fill(text, frontend), PROBE_RATIO, deadline)
        .then((r) => (r.rows ? pickRatio(r.scannedBytes * PROBE_RATIO) : 1), () => 1));
      return probes.get(text);
    };
    await Promise.all(Object.keys(QUERIES).filter((n) => !(n in data)).map(async (n) => {
      const query = fill(QUERIES[n], frontend), was = pending[n];
      delete pending[n];
      try {
        let ratio = was?.ratio, r;
        if (was) r = await run(query, ratio, deadline, was.token).catch(() => null); // an expired token runs it again
        if (!r) { const probe = probeText(QUERIES[n]); ratio = probe ? await ratioFor(probe) : 1; r = await run(query, ratio, deadline); }
        if (r.rows) { data[n] = r.rows; sampling[n] = ratio; } else if (r.token) pending[n] = { token: r.token, ratio }; else errors[n] = r.error;
      } catch (e) { errors[n] = errText(e); }
    }));
    await saveWork(name, { meta: { frontend, period: lastMonth() }, data, sampling, pending, findings: old?.findings, pageId: old?.pageId }, m);
    const lines = Object.keys(QUERIES).map((n) => n in data ? `${n}: ${data[n].length} rows${sampling[n] > 1 ? ` (sampled 1:${sampling[n]})` : ""}`
      : n in pending ? `${n}: still running` : `${n}: FAILED ${errors[n]}`);
    if (Object.keys(errors).length) return `Exit 1: a query failed.\n${lines.join("\n")}`;
    if (Object.keys(pending).length) return `Exit 5: ${Object.keys(pending).length} queries are still running. Run the queries step again with the same frontend.\n${lines.join("\n")}`;
    if (!data[DECK.check].length) return `Exit 4: ${DECK.check} returned no rows: ${frontend} has no RUM data for the period, usually because the name is mistyped.`;
    return `${lines.join("\n")}\nName: ${name}`;
  },
  async tables(p) {
    const m = (await findWork(p.name)) ?? fail(`No ${SKILL} data named ${p.name} on this tenant: run the queries step first.`);
    return D.renderTables(mount(await readWork(m)));
  },
  async publish(p) {
    const m = (await findWork(p.name)) ?? fail(`No ${SKILL} data named ${p.name} on this tenant: run the queries step first.`);
    const work = await readWork(m), data = mount(work);
    const md = p.findings ?? work.findings ?? fail(`the payload needs "findings"`, 3);
    let findings;
    try { findings = K.parseFindings(md, B.SPEC); } catch (e) { if (e.findings) fail(`Fix these. ${e.message}`, 3); throw e; }
    const generatedAt = new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";
    const environment = new URL(getEnvironmentUrl()).hostname.split(".")[0];
    const html = B.buildDeck({ data, findings, frontend: work.meta.frontend, environment, generatedAt, sampling: K.samplingNote("/data") });
    const name = unesc(html.match(/<title>([^<]*)<\/title>/)[1]);
    const description = DECK.describe(work.meta.frontend, name.split(" · ").at(-1));
    const content = blob({ version: 1, html });
    const old = work.pageId && (await documentsClient.getDocumentMetadata({ id: work.pageId }).catch(() => null));
    let id = work.pageId;
    if (old) {
      const snapshotDescription = String(p.note || "Before: update from Dynatrace Assist").slice(0, 128);
      await documentsClient.updateDocument({ id, optimisticLockingVersion: old.version, createSnapshot: true, body: { name, description, content, snapshotDescription } });
    } else id = (await documentsClient.createDocument({ body: { name, type: "page", isPrivate: true, description, content } })).id;
    await saveWork(p.name, { ...work, findings: md, pageId: id }, m);
    const url = `${getEnvironmentUrl().replace(/\/+$/, "")}/ui/intent/dynatrace.pages/view-page#${encodeURIComponent(JSON.stringify({ "dt.document.id": id }))}`;
    return `${old ? "updated" : "created"}: ${url}\nPage: ${name}`;
  },
};

// The payload arrives as a JSON string (--data) or an object (--payload). The answer is text; a failure starts "Exit <code>:".
export default async function (raw) {
  let p;
  try { p = typeof raw === "string" ? JSON.parse(raw || "{}") : raw ?? {}; } catch (e) { return `Exit 1: the payload is not JSON (${e.message})`; }
  if (!STEPS[p.step]) return `Exit 1: "step" must be one of ${Object.keys(STEPS).join(", ")}`;
  try { return await STEPS[p.step](p); } catch (e) { return `Exit ${e instanceof StepError ? e.code : 1}: ${e instanceof StepError ? e.message : errText(e)}`; }
}
