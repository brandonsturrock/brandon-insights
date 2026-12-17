// The Dynatrace Assist engine: every step of the page tour as one function for the Dynatrace function runtime,
//   dtctl exec function -f references/run.md --payload '{"step":"…", …}'
// pack.mjs bundles this file with lib/tour.mjs, the full-page-analysis data code, the queries and the page
// template (QUERIES, PAGE_HEAD, PAGE_TAIL, tourScript, assembleData, markdownToHtml, buildContext, VERSION); it doesn't
// run on its own. The runtime has no files, so the queried data, findings, tour and built page live in one private
// document per tour (type page-tour-work, named after the tour), and the Page is created with the documents API.
import { queryExecutionClient } from "@dynatrace-sdk/client-query";
import { documentsClient } from "@dynatrace-sdk/client-document";
import { getEnvironmentUrl } from "@dynatrace-sdk/app-environment";
import { PARTIAL, TourError, buildPage, checkTour, collect, listBrowsers, listFrontends, listPages, tourName, waterfallText } from "../../insights-toolkit/skills/page-tour/scripts/lib/tour.mjs";

const fail = (msg, code = 1) => { throw new TourError(msg, code); };
const need = (p, k) => p[k] ?? fail(`the payload needs "${k}"`);

// Same contract as run-queries.mjs's dtctl query: { ok, rows, error, scannedBytes }.
async function q(file, params) {
  const query = QUERIES[file].replace(/\{\{\.(\w+)\}\}/g, (_, k) => (k in params ? String(params[k]) : fail(`${file}: no value for ${k}`)));
  try {
    let r = await queryExecutionClient.queryExecute({ body: { query, requestTimeoutMilliseconds: 60000, maxResultRecords: 100000 } });
    // A short query can finish inside queryExecute; polling a finished one is an error. Poll answers carry no token.
    const requestToken = r.requestToken;
    while (r.state === "NOT_STARTED" || r.state === "RUNNING") r = await queryExecutionClient.queryPoll({ requestToken, requestTimeoutMilliseconds: 10000 });
    if (r.state !== "SUCCEEDED") return { ok: false, rows: [], error: `query ${r.state}` };
    const g = r.result?.metadata?.grail ?? {};
    const partial = (g.notifications ?? []).map((n) => n.message ?? "").find((m) => PARTIAL.test(m));
    if (partial) return { ok: false, rows: [], error: `PARTIAL result (scan limit reached): ${partial}` };
    return { ok: true, rows: r.result?.records ?? [], scannedBytes: g.scannedBytes };
  } catch (e) {
    const d = e.body?.error?.details ?? {};
    return { ok: false, rows: [], error: [d.errorType, d.errorMessage ?? e.body?.error?.message ?? e.message].filter(Boolean).join(": ") };
  }
}

const WORK = "page-tour-work";
async function findWork(name) {
  if (!/^[a-z0-9.-]+$/.test(name || "")) fail(`"name" must be the Name line the queries step printed`);
  return (await documentsClient.listDocuments({ filter: `name == '${name}' and type == '${WORK}'` })).documents?.[0] ?? null;
}
async function loadWork(name) {
  const m = (await findWork(name)) ?? fail(`No tour data named ${name} on this tenant: run the queries step first.`);
  return { m, work: JSON.parse(await (await documentsClient.downloadDocumentContent({ id: m.id })).get("text")) };
}
const blob = (v) => new Blob([JSON.stringify(v)], { type: "application/json" });
const saveWork = (name, work, m) => m
  ? documentsClient.updateDocument({ id: m.id, optimisticLockingVersion: m.version, body: { content: blob(work) } })
  : documentsClient.createDocument({ body: { name, type: WORK, description: "Data for a page tour (page-tour skill)", content: blob(work) } });

// The page template with its script back in place: the script is bundled once, as tourScript() (the check runs it),
// and its own source text is the page's script.
function template() {
  const s = tourScript.toString(), a = "/*<tour-script>*/", b = "/*</tour-script>*/";
  return PAGE_HEAD + s.slice(s.indexOf(a) + a.length, s.lastIndexOf(b)).replace("__TOUR_DATA__", "{{DATA_JSON}}").replace("__TOUR_TOUR__", "{{TOUR_JSON}}") + PAGE_TAIL;
}

const STEPS = {
  ping: async () => `page-tour engine ${VERSION} on ${getEnvironmentUrl()}`,
  frontends: async () => (await listFrontends(q)).join("\n"),
  pages: async (p) => (await listPages(q, need(p, "frontend"))).join("\n"),
  browsers: async (p) => (await listBrowsers(q, need(p, "frontend"), need(p, "page"))).join("\n"),
  async queries(p) {
    const lines = [];
    const work = await collect(q, { frontend: need(p, "frontend"), page: need(p, "page"), browser: p.browser, pick: p.pick, timeframe: p.timeframe }, (l) => lines.push(l));
    const name = tourName(p.frontend, p.page), old = await findWork(name);
    // Fresh data, the same Page: a rerun updates the Page published before.
    const pageId = old ? (await loadWork(name)).work.pageId : undefined;
    await saveWork(name, { ...work, pageId }, old);
    return [...lines, `Name: ${name}`].join("\n");
  },
  async read(p) {
    const data = assembleData((await loadWork(p.name)).work);
    return `Context digest:\n${JSON.stringify(buildContext(data), null, 1)}\n\nWaterfall listing:\n${waterfallText(data)}`;
  },
  async build(p) {
    const { m, work } = await loadWork(p.name);
    const md = p.findings ?? work.findings ?? fail(`the payload needs "findings"`, 3);
    let tour = p.tour ?? work.tour ?? fail(`the payload needs "tour"`, 3);
    if (typeof tour === "string") try { tour = JSON.parse(tour); } catch (e) { fail(`tour: ${e.message}`, 3); }
    const data = assembleData(work);
    const { html, total } = buildPage({ tmpl: template(), meta: work.meta, data, md, tour, md2html: markdownToHtml, date: new Date().toISOString().slice(0, 10) });
    const copy = (v) => JSON.parse(JSON.stringify(v));
    const lines = checkTour(data, (g) => tourScript(g, copy(data), copy(tour)));
    await saveWork(p.name, { ...work, findings: md, tour, html }, m);
    return [`Built ${p.name} (${(html.length / 1024).toFixed(0)} KB, tour ${total}s)`, ...lines].join("\n");
  },
  async publish(p) {
    const { m, work } = await loadWork(p.name);
    if (!work.html) fail("Nothing built yet: run the build step first.");
    const { frontend, page } = work.meta;
    const name = p.title ?? `${frontend} · ${page} · Page tour`;
    const description = p.description ?? `Guided tour of one ${page} load on ${frontend}: waterfall, Core Web Vitals, findings and modelled opportunities.`;
    const content = blob({ version: 1, html: work.html });
    const old = work.pageId && (await documentsClient.getDocumentMetadata({ id: work.pageId }).catch(() => null));
    let id = work.pageId;
    // ponytail: the snapshot keeps the previous version but carries no note (the API's description field isn't set here).
    if (old) await documentsClient.updateDocument({ id, optimisticLockingVersion: old.version, createSnapshot: true, body: { name, description, content } });
    else {
      id = (await documentsClient.createDocument({ body: { name, type: "page", description, content } })).id;
      await saveWork(p.name, { ...work, pageId: id }, m);
    }
    return `${old ? "updated" : "created"}: ${getEnvironmentUrl().replace(/\/+$/, "")}/ui/intent/dynatrace.pages/view-page#${encodeURIComponent(JSON.stringify({ "dt.document.id": id }))}`;
  },
};

// The payload arrives as a JSON string. The answer is text; a failure starts "Exit <code>:", as the CLI's exit codes.
export default async function (raw) {
  let p;
  try { p = typeof raw === "string" ? JSON.parse(raw || "{}") : raw ?? {}; } catch (e) { return `Exit 1: the payload is not JSON (${e.message})`; }
  if (!STEPS[p.step]) return `Exit 1: "step" must be one of ${Object.keys(STEPS).join(", ")}`;
  try { return await STEPS[p.step](p); } catch (e) { return `Exit ${e instanceof TourError ? e.code : 1}: ${e.message}`; }
}
