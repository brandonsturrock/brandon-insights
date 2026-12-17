#!/usr/bin/env node
// Creates or updates a Pages theme (document type page-theme) from an HTML file:
//   node push-theme.mjs <theme.html> --id <document id> --name "<name>" --context <dtctl context>
// The theme is created private; share it in Documents. The description comes from the file's <meta name="description">.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

const { values: a, positionals: [file] } = parseArgs({ allowPositionals: true, options: { id: { type: "string" }, name: { type: "string" }, context: { type: "string" } } });
if (!file || !a.id || !a.name || !a.context) { console.error('usage: node push-theme.mjs <theme.html> --id <id> --name "<name>" --context <ctx>'); process.exit(1); }
const html = fs.readFileSync(file, "utf8");
const description = html.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? "";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "push-theme-"));
fs.writeFileSync(path.join(tmp, "payload.json"), JSON.stringify({ id: a.id, name: a.name, description, html }));
fs.writeFileSync(path.join(tmp, "fn.mjs"), `import { documentsClient } from "@dynatrace-sdk/client-document";
export default async function (raw) {
  const p = typeof raw === "string" ? JSON.parse(raw) : raw;
  const content = new Blob([JSON.stringify({ version: 1, html: p.html })], { type: "application/json" });
  const old = await documentsClient.getDocumentMetadata({ id: p.id }).catch(() => null);
  if (old) { await documentsClient.updateDocument({ id: p.id, optimisticLockingVersion: old.version, createSnapshot: true, body: { name: p.name, description: p.description, content } }); return "updated " + p.id; }
  await documentsClient.createDocument({ body: { id: p.id, name: p.name, type: "page-theme", description: p.description, isPrivate: true, content } });
  return "created " + p.id;
}
`);
const r = spawnSync("dtctl", ["exec", "function", "-f", path.join(tmp, "fn.mjs"), "--data", path.join(tmp, "payload.json"), "--context", a.context, "-o", "json"], { encoding: "utf8" });
fs.rmSync(tmp, { recursive: true, force: true });
let out; try { out = JSON.parse(r.stdout).result?.result; } catch { out = null; }
if (typeof out !== "string" || !/^(created|updated) /.test(out)) { console.error(r.stdout || r.stderr); process.exit(1); }
console.log(out);
