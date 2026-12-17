#!/usr/bin/env node
// Packs the Dynatrace Assist edition of insights-toolkit's page-tour skill as page-tour.zip:
//   node page-tour/pack.mjs [--out <dir>]          default ~/Downloads
// The engine's code, queries, template and references are read from insights-toolkit/skills/page-tour (the source of
// truth, shared with the Claude edition); SKILL.md, about.md and engine.mjs here are the Assist edition's own.
// Dynatrace Assist has no shell or Node, keeps only markdown files in folders below SKILL.md, and takes at most 10 of
// 50,000 characters each. So the zip holds SKILL.md, the references, and the scripts, queries
// and page template bundled into one function for the Dynatrace function runtime: compressed, in parts, with run.md to
// load them (dtctl exec function -f).
// Needs the zip command (macOS and most Linux have it).
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..", "..", "insights-toolkit", "skills", "page-tour");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const own = (f) => fs.readFileSync(path.join(HERE, f), "utf8");
const cut = (src, from, to, file) => {
  const i = src.indexOf(from), j = src.indexOf(to, i);
  if (i < 0 || j < 0) throw new Error(`${file}: "${from}" … "${to}" not found; update page-tour/pack.mjs`);
  return src.slice(i, j + to.length);
};
const swap = (src, from, to, file) => {
  if (!src.includes(from)) throw new Error(`${file}: "${from}" not found; update page-tour/pack.mjs`);
  return src.split(from).join(to);
};

// An ES module as a scope that hands back its exports (their imports resolve to the modules bundled before it).
function mod(file) {
  const src = read(file), names = [...src.matchAll(/^export (?:async )?(?:function\*? |const |let |class )(\w+)/gm)].map((m) => m[1]);
  const body = src.replace(/^import .*;\n/gm, "").replace(/^export /gm, "");
  return `// ── ${file}\nconst { ${names.join(", ")} } = (() => {\n${body}\nreturn { ${names.join(", ")} };\n})();\n`;
}

// The globals checkTour() (lib/tour.mjs) hands the page script; every other name is the runtime's own.
const PAGE_GLOBALS = ["document", "window", "self", "location", "navigator", "ResizeObserver", "addEventListener", "removeEventListener",
  "requestAnimationFrame", "cancelAnimationFrame", "getComputedStyle", "matchMedia", "scrollTo", "innerWidth", "innerHeight", "scrollY", "setTimeout", "clearTimeout"];

export function engineSource() {
  const br = read("scripts/build-report.mjs");
  // build-report.mjs is a byte-identical copy from the tools plugin, so its code is lifted, not imported:
  // the markdown helpers, and the data assembly that otherwise runs only from its command line.
  const md = cut(br, "function extractMarkdownSection", "\n}\n\nfunction parseArgs", "build-report.mjs").replace(/\n\nfunction parseArgs$/, "").replace(/^export /gm, "");
  const assemble = cut(br, "const actionRow = loadRecords(", "data.findings = computeFindings(data);", "build-report.mjs");
  const tmpl = read("assets/tour.html.tmpl"), i = tmpl.indexOf("<script>") + 8, j = tmpl.indexOf("</script>", i);
  if (tmpl.indexOf("<script", i) !== -1 || tmpl.split("{{DATA_JSON}}").length !== 2 || tmpl.split("{{TOUR_JSON}}").length !== 2)
    throw new Error("tour.html.tmpl: expected one <script> holding {{DATA_JSON}} and {{TOUR_JSON}} once each");
  const script = tmpl.slice(i, j).replace("{{DATA_JSON}}", "__TOUR_DATA__").replace("{{TOUR_JSON}}", "__TOUR_TOUR__");
  const Q = path.join(ROOT, "references", "queries");
  const queries = Object.fromEntries(fs.readdirSync(Q).filter((f) => f.endsWith(".dql")).sort().map((f) => [f, fs.readFileSync(path.join(Q, f), "utf8")]));
  const entry = own("engine.mjs");
  const sdk = entry.match(/^import .* from "@dynatrace-sdk\/.*";$/gm).join("\n");
  const body = [
    mod("scripts/lib/findings.mjs"), mod("scripts/lib/normalize.mjs"), mod("scripts/lib/context.mjs"), mod("scripts/lib/tour.mjs"),
    `// ── scripts/build-report.mjs (markdown helpers)\nconst { markdownToHtml } = (() => {\n${md}\nreturn { markdownToHtml };\n})();\n`,
    `// ── scripts/build-report.mjs (data assembly), over the work document instead of a data folder\nfunction assembleData(work) {\nconst args = { data: null }, skipped = [];\n` +
      // As build-report's loadRecords: dtctl --agent moves columns identical in every row into result.constant.
      `const loadRecords = (_, file) => { const r = work.data[file.replace(/\\.json$/, "")]?.result; if (!r) { skipped.push(file); return []; } ` +
      `return (r.records ?? []).map((x) => ({ ...r.constant, ...x })); };\n` +
      `${assemble}\ndata.page = work.meta.page;\nif (work.data["page-resources"]) data.pageResources = pageResources(work.data["page-resources"].result.records);\nreturn JSON.parse(JSON.stringify(data));\n}\n`,
    `// ── references/queries/*.dql\nconst QUERIES = ${JSON.stringify(queries, null, 0)};\n`,
    `// ── assets/tour.html.tmpl\nconst PAGE_HEAD = ${JSON.stringify(tmpl.slice(0, i))};\nconst PAGE_TAIL = ${JSON.stringify(tmpl.slice(j))};\n` +
      `function tourScript(__env, __TOUR_DATA__, __TOUR_TOUR__) {\nconst { ${PAGE_GLOBALS.join(", ")} } = __env;\n/*<tour-script>*/${script}/*</tour-script>*/\n}\n`,
    `// ── engine.mjs\n${entry.replace(/^import .*;\n/gm, "")}`,
  ].join("\n");
  const version = `${new Date().toISOString().slice(0, 10)}-${createHash("sha1").update(body).digest("hex").slice(0, 7)}`;
  return `// page-tour engine ${version}, generated by dt-assist-toolkit/page-tour/pack.mjs: do not edit.\n` +
    `// This is JavaScript for the Dynatrace function runtime, not a document to read: run it with\n` +
    `//   dtctl exec function -f <this file> --payload '{"step":"ping"}'\n${sdk}\nconst VERSION = ${JSON.stringify(version)};\n${body}`;
}

// The Knowledge Base stores a skill's files as tenant documents (type ai-agent-resource, named /skills/<skill>/<path>)
// and refuses any over 50,000 characters, so the engine ships gzipped and base64-encoded in part-N.md pieces, with run.md,
// which loads them, checks each against its hash, unpacks them and runs the engine. A skill holds at most 10 references.
const PART = 45000, ENGINE_DIR = "/skills/page-tour/references/", MAX_REFS = 10;
const sha256 = (t) => createHash("sha256").update(t).digest("hex");
export function enginePack() {
  const src = engineSource(), version = src.match(/^\/\/ page-tour engine (\S+),/)[1];
  const sdk = src.match(/^import .* from "@dynatrace-sdk\/.*";$/gm), names = sdk.map((l) => l.match(/^import \{ (\w+) \}/)[1]).join(", ");
  const body = `"use strict";\n${swap(src.replace(/^import .*;\n/gm, ""), "export default async function", "return async function", "engine.mjs")}`;
  const b64 = gzipSync(body, { level: 9 }).toString("base64"), parts = [];
  for (let i = 0; i < b64.length; i += PART) parts.push(b64.slice(i, i + PART));
  const run = `// page-tour engine ${version}: the loader, generated by dt-assist-toolkit/page-tour/pack.mjs: do not edit.
// This is TypeScript for the Dynatrace function runtime, not a document to read: run it with
//   dtctl exec function -f <this file> --payload '{"step":"ping"}'
// Dynatrace Assist type-checks it strictly; the engine it runs is plain JavaScript.
// The engine is too big for one Knowledge Base reference, so it is gzipped, base64-encoded and split into part-1.md …
// part-${parts.length}.md of this skill. Skill files are tenant documents: this reads them, skips any whose text doesn't match its
// hash (a same-named document by someone else, or another version), unpacks them and runs the engine.
${sdk.join("\n")}
const VERSION = ${JSON.stringify(version)}, DIR = ${JSON.stringify(ENGINE_DIR)};
const PARTS = ${JSON.stringify(parts.map(sha256), null, 1)};
const sha256 = async (t: string): Promise<string> => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, "0")).join("");

export default async function (payload: unknown) {
  const docs = (await documentsClient.listDocuments({ filter: \`name starts-with '\${DIR}part-' and type == 'ai-agent-resource'\`, pageSize: 1000 })).documents ?? [];
  const texts: string[] = [];
  for (const [i, hash] of PARTS.entries()) {
    let text: string | undefined;
    for (const d of docs.filter((d) => d.name === \`\${DIR}part-\${i + 1}.md\`)) {
      const t = await (await documentsClient.downloadDocumentContent({ id: d.id })).get("text");
      if ((await sha256(t)) === hash) { text = t; break; }
    }
    if (text === undefined) return \`Exit 2: the page-tour skill is missing part-\${i + 1}.md of engine \${VERSION}. Upload page-tour.zip again.\`;
    texts.push(text);
  }
  const gz = Uint8Array.from(atob(texts.join("")), (c) => c.charCodeAt(0));
  const js = await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
  // ponytail: the runtime marks new Function deprecated. When it goes, ship one engine per step, each under 50,000
  // characters; the check can't come along (the page script it runs is 127 KB).
  return new Function(${JSON.stringify(names)}, js)(${names})(payload);
}
`;
  return { version, run, parts };
}

// The references, worded for a host with no files: the CLI's commands become the engine's steps.
function references() {
  const ex = JSON.parse(read("assets/fixtures/astroshop/tour.json"));
  return {
    "references/opportunities.md": read("references/opportunities.md"),
    "references/tour-authoring.md": swap(read("references/tour-authoring.md"), "`assets/fixtures/astroshop/tour.json`", "`references/example.md`", "tour-authoring.md"),
    "references/findings-prompt.md": swap(read("references/findings-prompt.md"),
      '```bash\nnode <SKILL_BASE_DIR>/scripts/build-report.mjs --data <data-dir> --page-title "<PAGE>" --print-context\n```',
      "the **Context digest** part of the engine's `read` step.", "findings-prompt.md"),
    "references/example.md": `# Worked example: Astroshop home\n\nA finished findings and tour for one demo page, as the build step takes them.\n\n` +
      `## findings\n\n~~~markdown\n${read("assets/fixtures/astroshop/findings.md").trim()}\n~~~\n\n## tour\n\n~~~json\n${JSON.stringify(ex, null, 1)}\n~~~\n`,
    "references/about.md": own("about.md"),
  };
}

function zip(out, skill, files) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "page-tour-assist-"));
  for (const [f, text] of Object.entries(files)) {
    if (text.length >= 50000) throw new Error(`${skill}/${f} is over the Knowledge Base's 50,000-character limit`);
    fs.mkdirSync(path.dirname(path.join(tmp, skill, f)), { recursive: true });
    fs.writeFileSync(path.join(tmp, skill, f), text);
  }
  const file = path.join(out, `${skill}.zip`);
  fs.rmSync(file, { force: true });
  const z = spawnSync("zip", ["-qr", file, skill], { cwd: tmp, encoding: "utf8" });
  fs.rmSync(tmp, { recursive: true, force: true });
  if (z.status !== 0) throw new Error(z.stderr || z.error?.message || "zip failed");
  console.log(`Wrote ${file}: ${Object.keys(files).length} files`);
}

async function main() {
  const { values: a } = parseArgs({ options: { out: { type: "string", default: path.join(os.homedir(), "Downloads") } } });
  const { version, run, parts } = enginePack();
  const files = { "SKILL.md": swap(own("SKILL.md"), "{{ENGINE_VERSION}}", version, "SKILL.md"), ...references(),
    "references/run.md": run, ...Object.fromEntries(parts.map((p, i) => [`references/part-${i + 1}.md`, p])) };
  if (Object.keys(files).length - 1 > MAX_REFS) throw new Error(`${Object.keys(files).length - 1} references: a skill holds ${MAX_REFS}`);
  zip(a.out, "page-tour", files);
  console.log(`Engine ${version} in ${parts.length} parts`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
