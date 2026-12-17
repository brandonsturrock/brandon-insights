#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { parseMap, pageOf, toSessions, loadEngagement } from "../../what-sessions-do/scripts/build-sessions.mjs";

export const slugOf = (app) => app.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-+|-+$/g, "");

function loadRows(file) {
  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  const rows = Array.isArray(parsed) ? parsed : (parsed.result ?? parsed).records ?? parsed.result ?? parsed;
  if (!Array.isArray(rows)) throw new Error(`Unexpected JSON shape in ${file}`);
  return rows;
}

const inc = (m, k, n = 1) => m.set(k, (m.get(k) || 0) + n);
const fmt = (n) => n.toLocaleString("en-US");
const cell = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
const table = (head, rows) => [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.map(cell).join(" | ")} |`)].join("\n");

export function profile(rows, rawMap, engagement, { app, timeRange }) {
  const map = parseMap(rawMap);
  const navByRule = new Map(), pagesByRule = new Map();
  let navs = 0;
  for (const r of rows) for (const v of r.views || []) {
    if (!v["view.name"]) continue;
    const p = pageOf(map, v["view.name"]), rule = map.items.find((x) => x.re.test(p));
    const key = rule ? rule.match : null;
    navs++;
    inc(navByRule, key);
    if (!pagesByRule.has(key)) pagesByRule.set(key, new Map());
    inc(pagesByRule.get(key), p);
  }
  const actByRule = new Map(), actByTask = new Map(), navByTask = new Map();
  let actions = 0, unnamedApi = 0;
  for (const s of toSessions(rows, map, new Map(), engagement)) for (const x of s.steps) {
    if (x.type !== "action" && x.kind === "task") inc(navByTask, x.name);
    for (const a of x.acts) {
      actions++;
      if (!a.engaging) continue;
      if (!a.label) unnamedApi++;
      else inc(actByRule, a.label);
      if (x.kind === "task") inc(actByTask, x.name);
    }
  }
  const about = rawMap.about || {};
  const taskNames = [...new Set(map.items.filter((t) => t.kind === "task").map((t) => t.name))];
  const ruleOf = (t) => rawMap.tasks.find((x) => x.match === t.match) || {};
  const top = (m, k) => [...(m || new Map())].sort((a, b) => b[1] - a[1]).slice(0, k);
  const pct = (n, d) => (d ? `${((100 * n) / d).toFixed(1)}%` : "–");

  const out = [`# App profile: ${app}`, "",
    `Data: Dynatrace RUM \`user.events\`${timeRange ? `, ${timeRange}` : ""}. ${fmt(rows.length)} sessions, ${fmt(navs)} navigations, ${fmt(actions)} \`same_view\` actions.`, ""];
  out.push("## What the app is", "", about.purpose || "_Not written yet._", "");
  if (about.audience) out.push(`**Who uses it:** ${about.audience}`, "");
  for (const n of about.notes || []) out.push(`- ${n}`);
  if (about.notes?.length) out.push("");

  out.push("## Tasks", "", table(["Task", "What the user is doing", "Navigations", "Actions"],
    taskNames.map((t) => [t, about.tasks?.[t] ?? "", fmt(navByTask.get(t) || 0), fmt(actByTask.get(t) || 0)])), "",
  "Core pages have no task of their own: in a session each joins the nearest task.", "");

  out.push("## Pages", "", "Navigations (hard and soft) are classified by the page they landed on (`view.name`).", "",
    table(["Rule", "Kind", "Task", "Purpose", "Navigations", "Top pages", "Confidence", "Source"],
      [...map.items.map((t) => {
        const raw = ruleOf(t);
        return [`\`${t.match}\``, t.kind, t.kind === "task" ? t.name : "—", raw.purpose ?? "", `${fmt(navByRule.get(t.match) || 0)} (${pct(navByRule.get(t.match) || 0, navs)})`,
          top(pagesByRule.get(t.match), 3).map(([p, n]) => `${p} (${fmt(n)})`).join(", "), raw.confidence ?? "", raw.source ?? ""];
      }), ["_no rule_", "unmapped", "—", "", `${fmt(navByRule.get(null) || 0)} (${pct(navByRule.get(null) || 0, navs)})`,
        top(pagesByRule.get(null), 5).map(([p, n]) => `${p} (${fmt(n)})`).join(", "), "", ""]]), "");

  out.push("## Actions", "", "`same_view` actions are classified by their first-party API request; with none, by `user_action.name` when a rule names it; otherwise ignored. With no `task`, an action belongs to the task of the page it was on.", "",
    table(["Action", "Rule", "Task", "Purpose", "Actions", "Confidence", "Source"],
      map.actions.map((a, i) => {
        const raw = rawMap.actions[i];
        return [a.noise ? "_noise_" : a.name, a.match ? `request \`${a.match}\`` : `element \`${a.element}\``, a.noise ? "—" : a.task ?? "page's task",
          raw.purpose ?? "", a.noise ? `${fmt(a.n)} requests` : fmt(actByRule.get(a.name) || 0), raw.confidence ?? "", raw.source ?? ""];
      })), "");

  out.push("## Not classified", "",
    `- **Ignored:** ${fmt(map.ignored)} actions fired no request to the app and have no element rule.`,
    `- **Unnamed API actions:** ${fmt(unnamedApi)} actions fired a request no rule names. They count toward the page's task.`,
    `- **Requests no rule names:** ${top(map.unmatched, 8).map(([r, n]) => `\`${r}\` (${fmt(n)})`).join(", ") || "none"}`,
    `- **Most common ignored names:** ${top(map.unmatchedNames, 8).map(([r, n]) => `\`${r}\` (${fmt(n)})`).join(", ") || "none"}`, "");

  out.push("## Open questions", "", ...(rawMap.questions?.length ? rawMap.questions.map((q, i) => `${i + 1}. ${q}`) : ["None."]), "");
  out.push("## Map", "", "The rules above as a what-sessions-do task map.", "", "```json", JSON.stringify(rawMap, null, 2), "```", "");
  return out.join("\n");
}

function selfTest() {
  const raw = {
    about: { purpose: "Test app.", tasks: { Report: "Report a problem" } },
    tasks: [{ name: "Bots", kind: "exclude", match: "^/robots" }, { name: "Home", kind: "core", match: "^/$", purpose: "Home page" }, { name: "Report", kind: "task", match: "^/report", purpose: "Report form", source: "user" }],
    actions: [{ name: "Submit report", match: "^POST /api/report$", task: "Report" }, { name: "Fill in the form", element: "outageType" }],
    questions: ["What is /x?"],
  };
  const v = (p, i) => ({ "view.name": p, timestamp: new Date(i * 2000).toISOString(), type: "soft_navigation", instance: `s-${i}` });
  const rows = [{ session_id: "s", views: [v("/", 0), v("/report", 1), v("/x", 2), v("/robots.txt", 3)] }];
  const eng = new Map([["s", { fg: new Map(), acts: new Map([["s-0", [{ reqs: ["POST /api/report"] }]], ["s-1", [{ reqs: [], name: "change on outageType on /report" }, { reqs: ["GET /a.svg"], name: "click on span on /report" }]]]) }]]);
  const md = profile(rows, raw, eng, { app: "My App" });
  assert.equal(slugOf("My App / Prod"), "my-app-prod");
  assert.match(md, /\| Report \| Report a problem \| 1 \| 2 \|/, "a task counts its page navigations and every action that belongs to it, wherever done; icon-only actions are ignored");
  assert.match(md, /\| Submit report \| request `\^POST \/api\/report\$` \| Report \|  \| 1 \|/);
  assert.match(md, /\| Fill in the form \| element `outageType` \| page's task \|  \| 1 \|/);
  assert.match(md, /\*\*Ignored:\*\* 1 actions/);
  assert.match(md, /\| _no rule_ \| unmapped \| — \|  \| 1 \(25\.0%\) \| \/x \(1\)/);
  assert.match(md, /1\. What is \/x\?/);
  assert.equal(JSON.parse(md.split("```json\n")[1].split("```")[0]).actions.length, 2);
  console.log("ok");
}

function main() {
  const { values: a } = parseArgs({ options: {
    records: { type: "string" }, engagement: { type: "string" }, map: { type: "string" }, app: { type: "string" },
    "time-range": { type: "string", default: "" }, out: { type: "string" }, "self-test": { type: "boolean", default: false },
  } });
  if (a["self-test"]) return selfTest();
  for (const k of ["records", "map", "app"]) if (!a[k]) throw new Error(`missing --${k}`);
  const rawMap = JSON.parse(fs.readFileSync(a.map, "utf8"));
  const md = profile(loadRows(a.records), rawMap, a.engagement ? loadEngagement(a.engagement) : new Map(), { app: a.app, timeRange: a["time-range"] });
  const out = (a.out || `~/.dt-reports/app-profiles/${slugOf(a.app)}.md`).replace(/^~/, process.env.HOME || "");
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, md);
  console.log(`Wrote ${out}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) try { main(); } catch (e) { console.error(`Error: ${e.message}`); process.exit(1); }
