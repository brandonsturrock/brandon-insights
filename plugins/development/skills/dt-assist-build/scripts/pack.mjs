#!/usr/bin/env node
// Packs a Dynatrace Assist skill for Knowledge Base and checks its limits:
//   node pack.mjs --src <dir> [--engine <engine.mjs | engine.ts>] [--out <dir>]     default ~/Downloads
// <dir> holds the Assist edition: SKILL.md and the .md references below it. The engine is the skill's scripts as one
// function for the Dynatrace function runtime:
// - engine.ts (strict TypeScript, under 50,000 characters) ships as references/run.md, as it is.
// - engine.mjs ships gzipped and base64-encoded in references/part-N.md pieces, with a typed references/run.md that
//   loads them, checks each against its hash, unpacks them and runs the engine.
// Prints warnings, then every problem and exits 3, or writes <out>/<name>.zip. Needs the zip command (macOS and most Linux have it).
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";

const LIMIT = 50000, PART = 45000, MAX_REFS = 10;
const SDK_IMPORT = /^import \{ ([\w, ]+) \} from "@dynatrace-sdk\/[\w-]+";$/;
const DOCS_IMPORT = 'import { documentsClient } from "@dynatrace-sdk/client-document";';
const sha256 = (t) => createHash("sha256").update(t).digest("hex");
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).filter((e) => !e.name.startsWith("."))
  .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

export function pack({ src, engine }) {
  const problems = [], warnings = [], files = {};
  for (const f of walk(src)) {
    if (engine && path.resolve(f) === path.resolve(engine)) continue;
    const rel = path.relative(src, f).split(path.sep).join("/");
    if (rel.endsWith(".md")) files[rel] = fs.readFileSync(f, "utf8");
    else problems.push(`${rel}: Knowledge Base stores only .md files; put its text in a reference or the engine`);
  }
  const skill = files["SKILL.md"], fm = skill?.match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? "", name = fm.match(/^name: *([^\s]+) *$/m)?.[1];
  if (skill === undefined) problems.push("SKILL.md: missing");
  else if (!/^[a-z0-9-]+$/.test(name ?? "")) problems.push("SKILL.md: the frontmatter needs name: <lowercase-with-dashes>");
  if (skill !== undefined && !/^description: *\S/m.test(fm)) problems.push("SKILL.md: the frontmatter needs a description");
  let version, parts = 0;
  if (engine) {
    const code = fs.readFileSync(engine, "utf8");
    version = `${new Date().toISOString().slice(0, 10)}-${sha256(code).slice(0, 7)}`;
    const out = engineFiles(code.split("{{ENGINE_VERSION}}").join(version), /\.m?ts$/.test(engine), name, version, problems);
    for (const f of Object.keys(out)) if (f in files) problems.push(`${f}: the packer writes this file; remove it from ${src}`);
    Object.assign(files, out);
    parts = Object.keys(out).length - 1;
    if (skill !== undefined) {
      files["SKILL.md"] = skill.split("{{ENGINE_VERSION}}").join(version);
      if (!skill.includes(`/resources/documents/skills/${name}/references/run.md`)) problems.push(`SKILL.md: never runs /resources/documents/skills/${name}/references/run.md`);
      const steps = [...new Set([...skill.matchAll(/"step"\s*:\s*"(\w+)"/g)].map((m) => m[1]))];
      for (const s of steps) if (!new RegExp(`\\b${s}\\s*[:(]|["'\`]${s}["'\`]`).test(code)) warnings.push(`SKILL.md runs step "${s}", which the engine doesn't seem to define`);
      if (!steps.includes("ping")) warnings.push(`SKILL.md: no {"step":"ping"} to check the upload first`);
      if (!skill.includes("{{ENGINE_VERSION}}")) warnings.push("SKILL.md: no {{ENGINE_VERSION}}, so ping can't show a stale upload");
    }
    // ponytail: a regex can't tell code from strings, so these only warn.
    for (const [re, what] of [[/\brequire\(/, "require()"], [/\bprocess\.\w/, "process"], [/\b__dirname\b/, "__dirname"]])
      if (re.test(code)) warnings.push(`engine: uses ${what}, which the runtime doesn't have (fine if only inside a string)`);
  }
  // Links to the skill's own references, relative or by full path (part-N.md pieces are the packer's).
  for (const [f, t] of Object.entries(files)) {
    if (/^references\/(run|part-\d+)\.md$/.test(f)) continue;
    for (const m of t.matchAll(new RegExp(`(?:^|[\\s\`(\\["'])(?:/resources/documents/skills/${name}/)?(references/[\\w./-]+\\.md)`, "gm")))
      if (!(m[1] in files) && !/^references\/part-/.test(m[1])) problems.push(`${f}: links ${m[1]}, which isn't in the skill`);
  }
  const refs = Object.keys(files).filter((f) => f !== "SKILL.md");
  if (refs.length > MAX_REFS) problems.push(`${refs.length} references: Knowledge Base takes ${MAX_REFS} per skill; merge some`);
  for (const [f, t] of Object.entries(files)) if (t.length >= LIMIT) problems.push(`${f}: ${t.length} characters; Knowledge Base takes under ${LIMIT}`);
  return { name, version, parts, files, problems, warnings };
}

function engineFiles(code, ts, name, version, problems) {
  const imports = code.split("\n").filter((l) => l.startsWith("import ")), sdk = imports.filter((l) => SDK_IMPORT.test(l));
  for (const l of imports) if (!sdk.includes(l)) problems.push(`engine: import only from @dynatrace-sdk/*, one line each; inline this: ${l}`);
  if (!/^export default async function\b/m.test(code)) problems.push("engine: needs export default async function (payload) at the top level");
  if (ts) return { "references/run.md": code };
  // The loader hands the engine the SDK clients the engine imports.
  const names = sdk.flatMap((l) => l.match(SDK_IMPORT)[1].split(",").map((s) => s.trim().split(/\s+as\s+/).pop()));
  const body = `"use strict";\n${code.replace(/^import .*\n/gm, "").replace(/^export default async function\b/m, "const __default = async function").replace(/^export /gm, "")}\n;return __default;\n`;
  try { new Function(names.join(", "), body); } catch (e) { problems.push(`engine: ${e.message}`); }
  const b64 = gzipSync(body, { level: 9 }).toString("base64"), out = { "references/run.md": "" };
  for (let i = 0; i * PART < b64.length; i++) out[`references/part-${i + 1}.md`] = b64.slice(i * PART, (i + 1) * PART);
  const n = Object.keys(out).length - 1, dir = `/skills/${name}/references/`;
  const loaderImports = names.includes("documentsClient") ? sdk : [...sdk, DOCS_IMPORT];
  out["references/run.md"] = `// ${name} engine ${version}: the loader, generated by pack.mjs: do not edit.
// This is TypeScript for the Dynatrace function runtime, not a document to read. Dynatrace Assist runs it with
//   dtctl exec function -f /resources/documents/skills/${name}/references/run.md --payload '{"step":"ping"}'
// and type-checks it strictly. Knowledge Base takes references under 50,000 characters, so the engine is gzipped,
// base64-encoded and split into ${n > 1 ? `part-1.md … part-${n}.md` : "part-1.md"} of this skill. Skill files are tenant documents: this reads them,
// skips any whose text doesn't match its hash (a same-named document by someone else, or another version), unpacks
// them and runs the engine.
${loaderImports.join("\n")}
const VERSION = ${JSON.stringify(version)}, DIR = ${JSON.stringify(dir)};
const PARTS = ${JSON.stringify(Object.values(out).slice(1).map(sha256), null, 1)};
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
    if (text === undefined) return \`Exit 2: the ${name} skill is missing part-\${i + 1}.md of engine \${VERSION}. Upload ${name}.zip again.\`;
    texts.push(text);
  }
  const gz = Uint8Array.from(atob(texts.join("")), (c) => c.charCodeAt(0));
  const js = await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
  // ponytail: the runtime marks new Function deprecated. When it goes, write the engine as strict TypeScript
  // (engine.ts) under 50,000 characters, one per step if need be.
  return new Function(${JSON.stringify(names.join(", "))}, js)(${names.join(", ")})(payload);
}
`;
  return out;
}

function zip(out, name, files) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dt-assist-pack-"));
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(tmp, name, f)), { recursive: true });
    fs.writeFileSync(path.join(tmp, name, f), text);
  }
  const file = path.join(out, `${name}.zip`);
  fs.rmSync(file, { force: true });
  const z = spawnSync("zip", ["-qr", file, name], { cwd: tmp, encoding: "utf8" });
  fs.rmSync(tmp, { recursive: true, force: true });
  if (z.status !== 0) throw new Error(z.stderr || z.error?.message || "zip failed");
  return file;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values: a } = parseArgs({ options: { src: { type: "string" }, engine: { type: "string" }, out: { type: "string", default: path.join(os.homedir(), "Downloads") } } });
  if (!a.src) { console.error("usage: node pack.mjs --src <dir> [--engine <engine.mjs | engine.ts>] [--out <dir>]"); process.exit(1); }
  const { name, version, parts, files, problems, warnings } = pack(a);
  for (const w of warnings) console.error(`warning: ${w}`);
  if (problems.length) { console.error(problems.map((p) => `- ${p}`).join("\n")); process.exit(3); }
  const file = zip(a.out, name, files);
  console.log(`Wrote ${file}: SKILL.md and ${Object.keys(files).length - 1} references${version ? `; engine ${version}${parts ? ` in ${parts} part${parts > 1 ? "s" : ""}` : ""}` : ""}`);
}
