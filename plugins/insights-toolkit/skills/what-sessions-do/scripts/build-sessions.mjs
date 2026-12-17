#!/usr/bin/env node

import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import assert from "node:assert/strict";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

const RESULT_CAP = 50000; // must match --max-result-records in SKILL.md Step 2
const D3_LIBS = [
  { file: "d3-array.min.js",  url: "https://cdn.jsdelivr.net/npm/d3-array@3.2.4/dist/d3-array.min.js" },
  { file: "d3-path.min.js",   url: "https://cdn.jsdelivr.net/npm/d3-path@3.1.0/dist/d3-path.min.js" },
  { file: "d3-shape.min.js",  url: "https://cdn.jsdelivr.net/npm/d3-shape@3.2.0/dist/d3-shape.min.js" },
  { file: "d3-sankey.min.js", url: "https://cdn.jsdelivr.net/npm/d3-sankey@0.12.3/dist/d3-sankey.min.js" },
];
const D3_CACHE = "/tmp/brandon-insights-d3";


// URL-like view names: drop query/fragment and trailing slash, and group ID-like path segments
// (numbers, UUIDs, long hex, long tokens, short random IDs mixing letters and 2+ digits,
// anything with 4+ digits in a row) as {id}.
const ID_SEGMENT = /^(\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?=.*\d)[0-9a-f]{12,}|(?=.*\d)[\w-]{20,}|(?=(?:.*\d){2})(?=.*[a-z])[a-z0-9]{8,}|.*\d{4,}.*)$/i;
function normalizeView(name) {
  const m = /^(https?:\/\/[^/?#]+)?(\/[^?#]*)/i.exec(name);
  if (!m) return name;
  return (m[1] || "") + m[2].split("/").map((s) => (ID_SEGMENT.test(s) ? "{id}" : s)).join("/").replace(/(.)\/+$/, "$1");
}


function loadRows(file) {
  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  const result = parsed.result ?? parsed;
  if (result?.kind === "result-file") throw new Error("Query result spilled to a file — rerun the Step 2 query with --no-agent");
  const rows = Array.isArray(parsed) ? parsed : result?.records ?? result;
  if (!Array.isArray(rows)) throw new Error(`Unexpected JSON shape in ${file} (kind=${result && result.kind})`);
  return rows;
}


function fetchUrl(url) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        resolve(fetchUrl(res.headers.location));
        return;
      }
      if (res.statusCode !== 200) { reject(new Error(`HTTP ${res.statusCode} fetching ${url}`)); return; }
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      res.on("error", reject);
    }).on("error", reject);
  });
}


async function getD3Libs() {
  fs.mkdirSync(D3_CACHE, { recursive: true });
  const parts = [];
  for (const { file, url } of D3_LIBS) {
    const cached = path.join(D3_CACHE, file);
    if (!fs.existsSync(cached)) {
      process.stderr.write(`Downloading ${file}...\n`);
      fs.writeFileSync(cached, await fetchUrl(url));
    }
    parts.push(fs.readFileSync(cached, "utf8"));
  }
  return parts.join("\n");
}

const SKILL_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const EXAMPLES_PER_CATEGORY = 6;
const VISIT_DEPTH = 10;
const FLOW_DEPTH = 4;
const MIN_ACTIVE_S = 10;
const KINDS = ["task", "core", "signin", "error", "exclude"];
const STATIC_FILE = /\.(js|mjs|css|svg|png|jpe?g|gif|webp|ico|woff2?|ttf|eot|map|json)$/i;

const time = (t) => { const ms = Date.parse(t); return Number.isNaN(ms) ? 0 : ms; };
const inc = (m, k, n = 1) => m.set(k, (m.get(k) || 0) + n);
const sum = (m) => [...m.values()].reduce((a, b) => a + b, 0);
const median = (a) => { const s = a.filter((x) => x != null).sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };

export function parseMap(json) {
  if (!json || !Array.isArray(json.tasks) || !json.tasks.length) throw new Error('task map needs {"tasks": [{"name", "kind", "match"}], "restart"?}');
  const items = json.tasks.map((t) => {
    if (typeof t.name !== "string" || !t.name.trim() || !KINDS.includes(t.kind) || typeof t.match !== "string") throw new Error(`bad task map entry: ${JSON.stringify(t)}`);
    return { name: t.name, kind: t.kind, match: t.match, re: new RegExp(t.match, "i") };
  });
  const merges = (json.merge || []).map((m) => {
    if (typeof m.match !== "string" || typeof m.as !== "string") throw new Error(`bad merge entry: ${JSON.stringify(m)}`);
    return { match: m.match, as: m.as, re: new RegExp(m.match, "i"), seen: new Map() };
  });
  const taskNames = new Set(items.filter((t) => t.kind === "task").map((t) => t.name));
  const actions = (json.actions || []).map((a) => {
    if ((typeof a.match === "string") === (typeof a.element === "string") || (!a.noise && (typeof a.name !== "string" || !a.name.trim()))) throw new Error(`bad action entry (needs match or element, and name or noise): ${JSON.stringify(a)}`);
    if (a.task != null && !taskNames.has(a.task)) throw new Error(`action "${a.name}" names task "${a.task}", which no task rule defines`);
    return { match: a.match ?? null, element: a.element ?? null, re: new RegExp(a.match ?? a.element, "i"), name: a.noise ? null : a.name, task: a.noise ? null : a.task ?? null, noise: !!a.noise, n: 0, seen: new Map() };
  });
  return { items, merges, actions, builtinNoise: 0, unmatched: new Map(), unmatchedNames: new Map(), ignored: 0, restart: json.restart ? new RegExp(json.restart, "i") : null, restartText: json.restart || null };
}

export function requestOf(raw) {
  const i = raw.indexOf(" "), method = raw.slice(0, i).trim(), path = raw.slice(i + 1);
  if (!method || STATIC_FILE.test(path.split("?")[0])) return null;
  return `${method} ${normalizeView(path).replace(/\/[^/]*<masked>[^/]*/g, "/{id}")}`;
}

// An action is judged by its first-party API requests; only when it has none does its
// user_action.name decide. With neither, it is ignored: icon loads and analytics are not user work.
export function classifyAction(map, { reqs, name }) {
  let rule = null, api = false;
  for (const raw of reqs || []) {
    if (!raw) continue;
    const r = requestOf(raw);
    if (!r) { map.builtinNoise++; continue; }
    const k = map.actions.findIndex((a) => a.match && a.re.test(r));
    if (k < 0) { api = true; inc(map.unmatched, r); continue; }
    map.actions[k].n++;
    inc(map.actions[k].seen, r);
    if (map.actions[k].noise) continue;
    api = true;
    if (!rule || k < map.actions.indexOf(rule)) rule = map.actions[k];
  }
  if (!api && name) {
    const a = map.actions.find((x) => x.element && x.re.test(name));
    if (a) { a.n++; inc(a.seen, name); if (!a.noise) rule = a; }
    else inc(map.unmatchedNames, name);
  }
  const engaging = api || rule != null;
  if (!engaging) map.ignored++;
  return { label: rule?.name ?? null, task: rule?.task ?? null, engaging };
}

export function pageOf(map, raw) {
  const p = normalizeView(raw), m = map.merges.find((x) => x.re.test(p));
  if (!m) return p;
  inc(m.seen, p);
  return p.replace(m.re, m.as);
}

function templateCandidates(vol, minKids = 5) {
  const kids = new Map();
  for (const [p, n] of vol) {
    const i = p.lastIndexOf("/");
    if (i <= 0 || i === p.length - 1) continue;
    const parent = p.slice(0, i);
    if (!kids.has(parent)) kids.set(parent, []);
    kids.get(parent).push([p.slice(i + 1), n]);
  }
  return [...kids].filter(([, k]) => k.length >= minKids).map(([parent, k]) => ({ parent, kids: k.sort((a, b) => b[1] - a[1]), views: k.reduce((a, b) => a + b[1], 0) }))
    .sort((a, b) => b.kids.length - a.kids.length);
}

const UNMAPPED = { name: "Unmapped", kind: "core" };
const classify = (map, p) => map.items.find((x) => x.re.test(p)) || UNMAPPED;

export function toSessions(rows, map, sessionInfo = new Map(), engagement = new Map()) {
  const out = [];
  for (const r of rows) {
    const info = sessionInfo.get(r.session_id) || {};
    if (info.synthetic) continue;
    const eng = engagement.get(r.session_id);
    const steps = [];
    for (const v of (r.views || []).filter((x) => x["view.name"]).sort((a, b) => time(a.timestamp) - time(b.timestamp))) {
      const p = pageOf(map, v["view.name"]), c = classify(map, p), ts = time(v.timestamp);
      if (c.kind === "exclude") continue;
      const acts = (eng?.acts.get(v.instance) || []).map((a) => ({ ...classifyAction(map, a), ts: time(a.ts) || ts }));
      steps.push({ p, ts, type: v.type, rule: c.name, name: c.name, kind: c.kind, fg: eng?.fg.get(v.instance) ?? null, acts: acts.filter((a) => !a.task || a.task === c.name) });
      // An action whose rule names another task is a visit to that task, made from this page.
      for (const a of acts) if (a.task && a.task !== c.name) steps.push({ p, ts: a.ts, type: "action", rule: a.task, name: a.task, kind: "task", fg: null, acts: [a] });
    }
    steps.sort((a, b) => a.ts - b.ts);
    if (steps.length) out.push({ id: r.session_id, steps, durationS: info.durationS ?? null, errors: info.errors ?? null });
  }
  return out;
}

export function splitAttempts(steps, restart) {
  if (!restart) return [steps];
  const units = [[]];
  for (const s of steps) {
    const cur = units[units.length - 1];
    if (restart.test(s.p) && cur.some((x) => x.kind === "task")) units.push([]);
    units[units.length - 1].push(s);
  }
  const last = units[units.length - 1];
  if (units.length > 1 && !last.some((x) => x.kind === "task")) units[units.length - 2].push(...units.pop());
  return units;
}

export function engage(unit, minActiveS = MIN_ACTIVE_S) {
  const active = (i) => unit[i].fg ?? (i + 1 < unit.length ? (unit[i + 1].ts - unit[i].ts) / 1000 : Infinity);
  const tasks = unit.map((x, i) => [x, i]).filter(([x]) => x.kind === "task");
  const passed = new Set();
  let done = 0;
  for (let a = 0, b; a < tasks.length; a = b) {
    for (b = a; b < tasks.length && tasks[b][0].name === tasks[a][0].name; b++);
    const seg = tasks.slice(a, b), pages = new Set(seg.map(([x]) => x.p)).size;
    const ok = pages > 1 || seg.some(([x]) => x.acts.some((t) => t.engaging)) || seg.reduce((t, [, i]) => t + active(i), 0) >= minActiveS;
    if (ok) done++; else for (const [, i] of seg) passed.add(i);
  }
  return absorbCore(done ? unit.map((x, i) => passed.has(i) ? { ...x, kind: "core", passed: true } : x) : unit);
}

// Core pages (home, menus, unmapped) have no task of their own: each joins the next task in the
// unit, or the previous one when no task follows. Passed-through visits stay apart as navigation.
export function absorbCore(unit) {
  const out = [...unit];
  const join = (i, name) => { out[i] = { ...out[i], kind: "task", name, core: true }; };
  for (let i = out.length - 1, next = null; i >= 0; i--) { if (out[i].kind === "task") next = out[i].name; else if (out[i].kind === "core" && !out[i].passed && next) join(i, next); }
  for (let i = 0, prev = null; i < out.length; i++) { if (out[i].kind === "task") prev = out[i].name; else if (out[i].kind === "core" && !out[i].passed && prev) join(i, prev); }
  return out;
}

export function movement(segs) {
  const uniq = new Set(segs).size;
  if (uniq < 2) return { kind: "single" };
  for (let i = 3; i < segs.length; i++) {
    if (segs[i] === segs[i - 2] && segs[i - 1] === segs[i - 3]) return { kind: "loop", a: segs[i - 3], b: segs[i - 2] };
  }
  const counts = new Map();
  segs.forEach((s) => inc(counts, s));
  const hub = [...counts].sort((a, b) => b[1] - a[1])[0];
  if (hub[1] >= 3) return { kind: "hub", a: hub[0] };
  return segs.length === uniq ? { kind: "linear" } : { kind: "backforth" };
}

export function categorize(unit, map) {
  const order = map.items.map((x) => x.name);
  const tasks = [...new Set(unit.filter((s) => s.kind === "task").map((s) => s.name))];
  const segs = [];
  for (const s of unit) if (s.kind === "task" && segs[segs.length - 1] !== s.name) segs.push(s.name);
  const byOrder = (a, b) => order.indexOf(a) - order.indexOf(b);
  const mv = movement(segs);
  if (mv.kind === "loop" && byOrder(mv.a, mv.b) > 0) [mv.a, mv.b] = [mv.b, mv.a];
  if (map.restart) {
    if (!tasks.length) return { name: "Nothing started", tasks, segs, mv };
    const furthest = [...tasks].sort(byOrder).pop();
    const rework = segs.some((s, i) => segs.slice(0, i).some((e) => order.indexOf(e) > order.indexOf(s)));
    return { name: `Reached ${furthest}`, tasks, segs, mv, furthest, rework };
  }
  if (!tasks.length) {
    const name = unit.some((s) => s.kind === "error") ? "Error pages only" : unit.length === 1 ? "Landed and left" : "Only navigation and sign-in";
    return { name, tasks, segs, mv };
  }
  if (tasks.length === 1) return { name: `${tasks[0]} only`, tasks, segs, mv };
  if (tasks.length === 2) return { name: [...tasks].sort(byOrder).join(" + "), tasks, segs, mv };
  const name = { loop: `Several tasks, looping ${mv.a} ↔ ${mv.b}`, hub: `Several tasks, returning to ${mv.a}`, linear: "Several tasks in one pass", backforth: "Several tasks, back and forth" }[mv.kind];
  return { name, tasks, segs, mv };
}

export function analyze(sessions, map, { minActiveS = MIN_ACTIVE_S } = {}) {
  const units = [];
  for (const s of sessions) {
    const parts = splitAttempts(s.steps, map.restart).map((u) => engage(u, minActiveS));
    for (const [ui, steps] of parts.entries()) {
      const c = categorize(steps, map);
      let reloads = 0, repeats = 0;
      const navs = steps.filter((x) => x.type !== "action");
      navs.forEach((x, i) => { if (i && x.p === navs[i - 1].p) { if (x.type === "hard_navigation") reloads++; else repeats++; } });
      const span = steps.length > 1 ? (steps[steps.length - 1].ts - steps[0].ts) / 1000 : null;
      const firstTask = steps.findIndex((x) => x.kind === "task");
      const signedInAgain = firstTask >= 0 && steps.slice(firstTask).some((x) => x.kind === "signin");
      units.push({ steps, ...c, signedInAgain, pages: new Set(navs.map((x) => x.p)).size, durationS: map.restart ? span : s.durationS, errors: s.errors, reloads, repeats, end: ui < parts.length - 1 ? "Started over" : "Session ended" });
    }
  }
  const N = units.length;

  const cats = new Map();
  for (const u of units) {
    if (!cats.has(u.name)) cats.set(u.name, []);
    cats.get(u.name).push(u);
  }
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const pick = (arr, k) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, k); };
  const example = (u) => ({ durationS: u.durationS, errors: u.errors, steps: u.steps.slice(0, 40).map((x) => [x.name, x.p, x.passed ? 1 : 0, x.acts.filter((t) => t.engaging).length]), more: Math.max(0, u.steps.length - 40) });
  const share = (us, f) => us.filter(f).length / us.length;
  const order = map.items.map((x) => x.name);
  const categories = [...cats].map(([name, us]) => {
    const taskCount = new Map();
    us.forEach((u) => u.tasks.forEach((t) => inc(taskCount, t)));
    const orders = new Map();
    us.forEach((u) => inc(orders, u.tasks.join(" → ")));
    const moves = new Map();
    us.forEach((u) => inc(moves, u.mv.kind));
    return {
      name, n: us.length,
      taskSet: [...taskCount].filter(([, n]) => n >= us.length / 2).map(([t]) => t).sort((a, b) => order.indexOf(a) - order.indexOf(b)),
      medDurationS: median(us.map((u) => u.durationS)),
      medPages: median(us.map((u) => u.pages)),
      onePage: share(us, (u) => u.steps.length === 1),
      withErrors: us.some((u) => u.errors != null) ? share(us, (u) => u.errors > 0) : null,
      reloaded: share(us, (u) => u.reloads > 0),
      repeated: share(us, (u) => u.repeats > 0),
      rework: map.restart ? share(us, (u) => u.rework) : null,
      signedInAgain: share(us, (u) => u.signedInAgain),
      orders: [...orders].sort((a, b) => b[1] - a[1]).slice(0, 5),
      moves: Object.fromEntries(moves),
      examples: pick(us.filter((u) => u.steps.length > 1).length ? us.filter((u) => u.steps.length > 1) : us, EXAMPLES_PER_CATEGORY).map(example),
    };
  }).sort((a, b) => b.n - a.n);

  const tasks = new Map(), pageViews = new Map(), taskPages = new Map();
  let pv = 0;
  for (const u of units) {
    for (const x of u.steps) {
      if (x.type === "action") continue;
      pv++;
      inc(pageViews, x.rule);
      if (!taskPages.has(x.rule)) taskPages.set(x.rule, new Map());
      inc(taskPages.get(x.rule), x.p);
    }
    const last = [...u.segs].pop();
    for (const t of u.tasks) {
      if (!tasks.has(t)) tasks.set(t, { name: t, units: 0, alone: 0, back: 0, endedIn: 0, errors: 0, withInfo: 0, time: [], unnamed: 0 });
      const s = tasks.get(t);
      s.units++;
      if (u.tasks.length === 1) s.alone++;
      if (u.segs.filter((g) => g === t).length > 1) s.back++;
      if (t === last) s.endedIn++;
      if (u.errors != null) { s.withInfo++; if (u.errors > 0) s.errors++; }
      let sec = 0;
      u.steps.forEach((x, i) => { if (x.name === t && i + 1 < u.steps.length) sec += (u.steps[i + 1].ts - x.ts) / 1000; });
      if (sec > 0) s.time.push(sec);
      for (const x of u.steps) if (x.kind === "task" && x.name === t) s.unnamed += x.acts.filter((a) => a.engaging && !a.label).length;
    }
  }
  const passedVisits = new Map(), doneVisits = new Map();
  for (const u of units) for (let i = 0; i < u.steps.length; i++) {
    const x = u.steps[i];
    if (x.kind !== "task" && !x.passed) continue;
    let j = i + 1;
    while (j < u.steps.length && u.steps[j].kind !== "task" && !u.steps[j].passed) j++;
    if (j < u.steps.length && u.steps[j].name === x.name && !!u.steps[j].passed === !!x.passed) continue;
    inc(x.passed ? passedVisits : doneVisits, x.name);
  }
  const taskList = [...tasks.values()].map((s) => ({ name: s.name, units: s.units, alone: s.alone / s.units, back: s.back / s.units, endedIn: s.endedIn / s.units, errors: s.withInfo ? s.errors / s.withInfo : null, medTimeS: median(s.time),
    unnamed: s.unnamed,
    passed: (passedVisits.get(s.name) || 0) / ((passedVisits.get(s.name) || 0) + (doneVisits.get(s.name) || 0) || 1) }))
    .sort((a, b) => b.units - a.units);

  const visits = new Map();
  const index = (list, ix, k) => { if (!ix.has(k)) { ix.set(k, list.length); list.push(k); } return ix.get(k); };
  for (const u of units) {
    const ts = u.steps.filter((x) => x.kind === "task");
    for (let i = 0, j; i < ts.length; i = j) {
      const t = ts[i].name;
      for (j = i; j < ts.length && ts[j].name === t; j++);
      if (!visits.has(t)) visits.set(t, { name: t, n: 0, views: [], kinds: [], vi: new Map(), exits: [], ei: new Map(), paths: new Map(), actPaths: new Map(), has: new Map(), co: new Map() });
      const V = visits.get(t);
      const step = (label, kind) => { const k = kind + label; if (!V.vi.has(k)) { V.vi.set(k, V.views.length); V.views.push(label); V.kinds.push(kind); } return V.vi.get(k); };
      const pages = [], mixed = [], seen = new Set();
      const push = (list, x) => { if (list.length <= VISIT_DEPTH && x !== list[list.length - 1]) list.push(x); };
      for (let k = i; k < j; k++) {
        const pg = step(ts[k].p, 0);
        push(pages, pg); push(mixed, pg); seen.add(pg);
        for (const a of ts[k].acts) if (a.label) { const x = step(a.label, 1); push(mixed, x); seen.add(x); }
      }
      const items = [...seen].sort((a, b) => a - b);
      for (const x of items) inc(V.has, x);
      items.forEach((a, m) => items.slice(m + 1).forEach((b) => { if (V.kinds[a] === V.kinds[b]) inc(V.co, a + "," + b); }));
      const e = index(V.exits, V.ei, j < ts.length ? ts[j].name : u.end);
      for (const [store, p] of [[V.paths, pages], [V.actPaths, mixed]]) {
        const key = p.join(",") + "|" + e;
        if (!store.has(key)) store.set(key, [0, p, e]);
        store.get(key)[0]++;
      }
      V.n++;
    }
  }
  const visitList = [...visits.values()].map((V) => ({ name: V.name, n: V.n, views: V.views, kinds: V.kinds, exits: V.exits, paths: [...V.paths.values()], actPaths: [...V.actPaths.values()],
    present: [0, 1].flatMap((kind) => [...V.has].filter(([x]) => V.kinds[x] === kind).sort((a, b) => b[1] - a[1]).slice(0, 12)),
    pairs: [...V.co].map(([k, n]) => { const [a, b] = k.split(",").map(Number); return [a, b, n, (n * V.n) / (V.has.get(a) * V.has.get(b))]; })
      .filter(([, , n, lift]) => n >= Math.max(10, V.n * 0.002) && lift >= 1.5).sort((a, b) => b[2] - a[2] || b[3] - a[3]).slice(0, 6) }));

  const flowTasks = taskList.map((t) => t.name), flowEnds = ["Session ended", "Started over"], flowPaths = new Map();
  const mix = { none: 0, one: 0, two: 0, more: 0 };
  for (const u of units) {
    const k = u.tasks.length;
    mix[k === 0 ? "none" : k === 1 ? "one" : k === 2 ? "two" : "more"]++;
    if (!k) continue;
    const p = u.segs.slice(0, FLOW_DEPTH + 1).map((t) => flowTasks.indexOf(t)), e = flowEnds.indexOf(u.end);
    const key = p.join(",") + "|" + e;
    if (!flowPaths.has(key)) flowPaths.set(key, [0, p, e]);
    flowPaths.get(key)[0]++;
  }

  const has = (u, t) => u.tasks.includes(t);
  const pairs = [];
  const names = taskList.map((t) => t.name);
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    const both = units.filter((u) => has(u, names[i]) && has(u, names[j])).length;
    const expected = (taskList[i].units * taskList[j].units) / N;
    if (both >= Math.max(10, N * 0.002)) pairs.push({ a: names[i], b: names[j], n: both, lift: both / expected });
  }
  pairs.sort((a, b) => b.lift - a.lift);

  const phases = map.restart ? map.items.filter((x) => x.kind === "task").map((x) => x.name) : null;
  const reach = phases && phases.map((ph, i) => {
    const reached = units.filter((u) => u.furthest && phases.indexOf(u.furthest) >= i);
    const back = (u) => u.segs.some((g, k) => g === ph && u.segs.slice(0, k).some((e) => phases.indexOf(e) > i));
    return { phase: ph, reached: reached.length, rework: reached.length ? share(reached, back) : 0 };
  });

  const rules = map.items.map((x) => ({
    name: x.name, kind: x.kind, match: x.match, share: (pageViews.get(x.name) || 0) / pv,
    pages: [...(taskPages.get(x.name) || [])].sort((a, b) => b[1] - a[1]).slice(0, 6),
    pageCount: (taskPages.get(x.name) || new Map()).size,
  }));
  const unmapped = [...(taskPages.get("Unmapped") || [])].sort((a, b) => b[1] - a[1]);
  return {
    units: N, pageViews: pv, minActiveS, categories, tasks: taskList, pairs, reach, rules, visits: visitList, visitDepth: VISIT_DEPTH,
    mix, flow: { tasks: flowTasks, ends: flowEnds, paths: [...flowPaths.values()], depth: FLOW_DEPTH },
    unmapped: { share: (pageViews.get("Unmapped") || 0) / pv, top: unmapped.slice(0, 10) },
    onePage: share(units, (u) => u.steps.length === 1),
    oneTask: share(units, (u) => u.tasks.length === 1),
    withErrors: units.some((u) => u.errors != null) ? share(units, (u) => u.errors > 0) : null,
    unitsPerSession: N / sessions.length,
    passedShare: sum(passedVisits) / (sum(passedVisits) + sum(doneVisits) || 1),
  };
}

export function loadEngagement(file) {
  const out = new Map();
  for (const r of loadRows(file)) {
    const fg = new Map(), acts = new Map();
    for (const e of [...(r.events || [])].sort((a, b) => time(a?.ts) - time(b?.ts))) {
      if (!e || !e.view) continue;
      if ("reqs" in e) { if (!acts.has(e.view)) acts.set(e.view, []); acts.get(e.view).push({ reqs: e.reqs || [], name: e.name ?? null, ts: e.ts }); }
      else if (e.fg != null) fg.set(e.view, Math.max(fg.get(e.view) || 0, Number(e.fg) / 1e9));
    }
    out.set(r.session_id, { fg, acts });
  }
  return out;
}

function loadSessionInfo(file) {
  const info = new Map();
  let synthetic = 0, total = 0;
  for (const r of loadRows(file)) {
    total++;
    const syn = /synthetic/i.test(r.end_reason || "");
    if (syn) synthetic++;
    info.set(r.session_id, { synthetic: syn, durationS: r.duration != null ? Number(r.duration) / 1e9 : null, errors: r.errors != null ? Number(r.errors) : null });
  }
  return { info, synthetic, total };
}

function selfTest() {
  const map = parseMap({ tasks: [
    { name: "Error", kind: "error", match: "/error" }, { name: "Home", kind: "core", match: "^/$" }, { name: "Sign in", kind: "signin", match: "^/login" },
    { name: "A", kind: "task", match: "^/a" }, { name: "B", kind: "task", match: "^/b" }, { name: "C", kind: "task", match: "^/c" },
  ] });
  const row = (id, ...pages) => ({ session_id: id, views: pages.map((p, i) => ({ "view.name": p, timestamp: new Date(i * 60000).toISOString(), type: "soft_navigation", instance: `${id}-${i}` })) });
  const S = toSessions([row("1", "/"), row("2", "/a"), row("3", "/a", "/b"), row("4", "/a", "/b", "/a", "/b", "/c"), row("5", "/a", "/c", "/a", "/b", "/a"),
    row("6", "/a", "/b", "/c"), row("7", "/error"), row("8", "/", "/x"), row("9", "/a", "/b", "/a", "/c")], map,
  new Map([["9", { synthetic: true }]]));
  const name = (id) => categorize(S.find((s) => s.id === id).steps, map).name;
  assert.equal(S.length, 8);
  assert.equal(name("1"), "Landed and left");
  assert.equal(name("2"), "A only");
  assert.equal(name("3"), "A + B");
  assert.equal(name("4"), "Several tasks, looping A ↔ B");
  assert.equal(name("5"), "Several tasks, returning to A");
  assert.equal(name("6"), "Several tasks in one pass");
  assert.equal(name("7"), "Error pages only");
  assert.equal(name("8"), "Only navigation and sign-in");
  assert.equal(movement(["A", "B", "A", "C"]).kind, "backforth");
  const loopBA = toSessions([row("l", "/b", "/a", "/b", "/a", "/c", "/login", "/a")], map)[0].steps;
  assert.equal(categorize(loopBA, map).name, "Several tasks, looping A ↔ B");
  assert.equal(analyze([{ steps: loopBA, durationS: 1, errors: 0 }], map).categories[0].signedInAgain, 1);
  const R = analyze(S, map);
  assert.equal(R.categories.reduce((t, c) => t + c.n, 0), R.units);
  assert.equal(R.unmapped.top[0][0], "/x");
  assert.deepEqual(R.mix, { none: 3, one: 1, two: 1, more: 3 });
  assert.equal(R.flow.paths.reduce((t, [n]) => t + n, 0), 5);
  assert.deepEqual(R.categories.find((c) => c.name === "A + B").taskSet, ["A", "B"]);
  const mm = parseMap({ merge: [{ match: "^/shows/[^/]+$", as: "/shows/{show}" }], tasks: [{ name: "Watch", kind: "task", match: "^/shows/" }] });
  assert.deepEqual(["/shows/the-office", "/shows/lost?x=1", "/shows/lost/cast"].map((p) => pageOf(mm, p)), ["/shows/{show}", "/shows/{show}", "/shows/lost/cast"]);
  assert.equal(mm.merges[0].seen.size, 2);
  const visitsOf = (VR, t) => { const V = VR.visits.find((v) => v.name === t); return V.paths.flatMap(([n, p, e]) => Array(n).fill(p.map((i) => V.views[i]).join(">") + " => " + V.exits[e])).sort(); };
  const one = analyze(toSessions([row("v", "/a", "/a2", "/a2", "/b", "/a", "/")], map), map);
  assert.deepEqual(visitsOf(one, "A"), ["/a>/ => Session ended", "/a>/a2 => B"], "a core page at the end joins the previous task");
  const nav = analyze(toSessions([row("n", "/a", "/", "/a", "/b")], map), map);
  assert.deepEqual(visitsOf(nav, "A"), ["/a>/>/a => B"], "a core page between visits joins the next task, so the visit is not split");
  assert.deepEqual(visitsOf(analyze(toSessions([row("h", "/", "/b", "/c")], map), map), "B"), ["/>/b => C"], "a core page before a task joins it");

  const quick = (id, ...pages) => ({ session_id: id, views: pages.map((p, i) => ({ "view.name": p, timestamp: new Date(i * 2000).toISOString(), type: "soft_navigation", instance: `${id}-${i}` })) });
  const em = parseMap({ tasks: map.items.map(({ name, kind, match }) => ({ name, kind, match })), actions: [{ match: "/poll$", noise: true }, { match: "^POST /api/save$", name: "Save" }] });
  const eng = new Map([
    ["act", { fg: new Map(), acts: new Map([["act-0", [{ reqs: ["POST /api/save"] }]]]) }],
    ["noise", { fg: new Map(), acts: new Map([["noise-0", [{ reqs: ["GET /api/poll", " /beacon", "GET /app.js"], name: "click on span on /b" }]]]) }],
    ["long", { fg: new Map([["long-0", 30]]), acts: new Map() }],
    ["short", { fg: new Map([["short-0", 3]]), acts: new Map() }],
  ]);
  const kindOf = (id, ...pages) => categorize(engage(toSessions([quick(id, ...pages)], em, new Map(), eng)[0].steps), em).name;
  assert.equal(kindOf("act", "/b", "/c"), "B + C", "a one-view visit with a non-noise action is done");
  assert.equal(kindOf("noise", "/b", "/c"), "C only", "a visit whose only action is noise passes through");
  assert.equal(kindOf("long", "/b", "/c"), "B + C", "a long view is done");
  assert.equal(kindOf("short", "/b", "/c"), "C only", "a short view with no action passes through");
  assert.equal(kindOf("gap", "/b", "/c"), "C only", "without a summary, time to the next view decides");
  assert.equal(kindOf("last", "/a", "/b"), "B only", "the last view with no data counts as done");
  assert.equal(kindOf("only", "/a", "/"), "A only", "a unit whose only task passed through keeps it");
  assert.equal(kindOf("two", "/a", "/a2", "/b"), "A + B", "two views make a visit done");
  assert.equal(em.actions[1].n, 1);
  assert.equal(em.builtinNoise, 2);
  assert.equal(requestOf("GET /api/downloads/<masked>US-26-1/pans?x=1"), "GET /api/downloads/{id}/pans");
  const AR = analyze(toSessions([quick("act", "/b", "/c")], em, new Map(), eng), em);
  const AV = AR.visits.find((v) => v.name === "B");
  assert.deepEqual(AV.present.map(([x, n]) => [AV.views[x], n]), [["/b", 1], ["Save", 1]], "a visit counts each page and named action once");
  const xm = parseMap({ tasks: map.items.map(({ name, kind, match }) => ({ name, kind, match })), actions: [{ match: "^POST /api/save$", name: "Save" }, { match: "^GET /api/export$", name: "Export" }] });
  const both = Array.from({ length: 10 }, (_, i) => [`x${i}`, { fg: new Map(), acts: new Map([[`x${i}-0`, [{ reqs: ["POST /api/save"] }, { reqs: ["GET /api/export"] }]]]) }]);
  const idle = Array.from({ length: 10 }, (_, i) => [`y${i}`, { fg: new Map([[`y${i}-0`, 30]]), acts: new Map() }]);
  const XR = analyze(toSessions([...both, ...idle].map(([id]) => quick(id, "/b", "/c")), xm, new Map(), new Map([...both, ...idle])), xm);
  const XV = XR.visits.find((v) => v.name === "B");
  assert.deepEqual(XV.pairs.map(([a, b, n, lift]) => [XV.views[a], XV.views[b], n, lift]), [["Save", "Export", 10, 2]], "actions done in the same visit pair up; a page with an action does not");
  assert.equal(AR.tasks.find((t) => t.name === "B").passed, 0);
  const steps = (VR, t, key) => { const V = VR.visits.find((v) => v.name === t); return V[key].map(([n, p, e]) => `${n}: ${p.map((i) => (V.kinds[i] ? "▸" : "") + V.views[i]).join(">")} => ${V.exits[e]}`); };
  const reps = new Map([["reps", { fg: new Map(), acts: new Map([["reps-0", [{ reqs: ["POST /api/save"] }, { reqs: ["POST /api/save"] }, { reqs: ["GET /api/poll"] }]]]) }]]);
  const RR = analyze(toSessions([quick("reps", "/b", "/b", "/c")], em, new Map(), reps), em);
  assert.deepEqual(steps(RR, "B", "paths"), ["1: /b => C"], "pages only: repeats merge");
  assert.deepEqual(steps(RR, "B", "actPaths"), ["1: /b>▸Save>/b => C"], "with actions: repeated actions merge, noise is left out, a page after an action shows again");
  const BR = analyze(toSessions([quick("short", "/b", "/c")], em, new Map(), eng), em);
  assert.deepEqual([BR.mix.one, BR.tasks.find((t) => t.name === "B")], [1, undefined]);

  const tm = parseMap({ tasks: [...map.items.map(({ name, kind, match }) => ({ name, kind, match })), { name: "Bots", kind: "exclude", match: "^/robots\\.txt$" }],
    actions: [{ match: "^POST /api/report$", name: "Submit report", task: "C" }, { match: "^GET /api/lookup$", name: "Look up" }, { element: "outageType", name: "Fill in the report" }] });
  const ta = (id, ...acts) => [id, { fg: new Map(), acts: new Map([[`${id}-0`, acts]]) }];
  const tEng = new Map([ta("cross", { reqs: ["POST /api/report"], ts: new Date(500).toISOString() }), ta("shared", { reqs: ["GET /api/lookup"] }),
    ta("named", { reqs: [" /g/collect"], name: "change on outageType on /b" }), ta("generic", { reqs: ["GET /icon.svg"], name: "click on img on /b" })]);
  const tk = (id, ...pages) => categorize(engage(toSessions([quick(id, ...pages)], tm, new Map(), tEng)[0].steps), tm).name;
  assert.equal(tk("cross", "/", "/a"), "A + C", "an action whose rule names a task counts as that task, from any page");
  assert.equal(tk("shared", "/b", "/c"), "B + C", "an action with no task stays with the page's task");
  assert.equal(tk("named", "/b", "/c"), "B + C", "with no API request, an element rule makes the action count");
  assert.equal(tk("generic", "/b", "/c"), "C only", "with no API request and no element rule, the action is ignored");
  assert.equal(tk("bots", "/robots.txt", "/a"), "A only", "excluded pages leave the session");
  assert.equal(toSessions([quick("bots", "/robots.txt")], tm).length, 0);
  const CR = analyze(toSessions([quick("cross", "/", "/a")], tm, new Map(), tEng), tm);
  assert.equal(CR.pageViews, 2, "a task visit made from an action is not a page view");
  assert.throws(() => parseMap({ tasks: [{ name: "A", kind: "task", match: "^/a" }], actions: [{ match: "x", name: "X", task: "Nope" }] }), /names task "Nope"/);

  const wf = parseMap({ restart: "^/start$", tasks: [{ name: "Home", kind: "core", match: "^/start$" }, { name: "Check", kind: "task", match: "^/a" }, { name: "Build", kind: "task", match: "^/b" }, { name: "Review", kind: "task", match: "^/c" }] });
  const W = toSessions([row("w", "/start", "/a", "/b", "/a", "/b", "/c", "/start", "/a", "/start")], wf);
  const parts = splitAttempts(W[0].steps, wf.restart);
  assert.equal(parts.length, 2);
  assert.equal(categorize(parts[0], wf).name, "Reached Review");
  assert.equal(categorize(parts[0], wf).rework, true);
  assert.equal(categorize(parts[1], wf).name, "Reached Check");
  const WR = analyze(W, wf);
  assert.deepEqual(WR.reach.map((r) => r.reached), [2, 1, 1]);
  assert.deepEqual(WR.reach.map((r) => r.rework), [0.5, 0, 0]);
  console.log("ok");
}

async function main() {
  const { values: args } = parseArgs({
    options: {
      records: { type: "string" }, sessions: { type: "string" }, engagement: { type: "string" }, map: { type: "string" }, app: { type: "string" }, out: { type: "string" },
      "time-range": { type: "string", default: "" }, "audit-note": { type: "string", default: "" }, audit: { type: "string" },
      preview: { type: "boolean", default: false }, "self-test": { type: "boolean", default: false }, "generated-at": { type: "string" },
    },
  });
  if (args["self-test"]) return selfTest();
  const fail = (msg) => { console.error(`Error: ${msg}`); process.exit(1); };
  if (!args.records) fail("missing --records");
  const rows = loadRows(args.records);

  const readMap = () => { try { return parseMap(JSON.parse(fs.readFileSync(args.map, "utf8"))); } catch (e) { fail(`--map ${args.map}: ${e.message}`); } };
  if (args.preview) {
    const pmap = args.map ? readMap() : { merges: [] };
    const vol = new Map();
    let single = 0;
    for (const r of rows) { const v = (r.views || []).filter((x) => x["view.name"]); if (v.length === 1) single++; for (const x of v) inc(vol, pageOf(pmap, x["view.name"])); }
    const total = [...vol.values()].reduce((a, b) => a + b, 0);
    const top = [...vol].sort((a, b) => b[1] - a[1]);
    console.log(`${rows.length} sessions · ${total} page views · ${vol.size} distinct pages · ${((100 * single) / rows.length).toFixed(0)}% single-page sessions`);
    for (const [p, n] of top.slice(0, 120)) console.log(`${((100 * n) / total).toFixed(2).padStart(6)}%  ${p}`);
    if (top.length > 120) console.log(`… ${top.length - 120} more pages, ${((100 * top.slice(120).reduce((a, b) => a + b[1], 0)) / total).toFixed(1)}% of page views`);
    console.log("\nParents with 5+ child pages (merge candidates: same template, different content?)");
    const cands = templateCandidates(vol);
    if (!cands.length) console.log("  (none)");
    for (const c of cands.slice(0, 40)) console.log(`${String(c.kids.length).padStart(5)} pages ${String(c.views).padStart(7)} views  ${c.parent}/  ${c.kids.slice(0, 6).map(([k, n]) => `${k.slice(0, 40)} (${n})`).join(", ")}`);
    if (!args.engagement) return;
    const eng = loadEngagement(args.engagement), per = new Map(), reqAll = new Map(), nameAll = new Map(), fixed = new Map();
    for (const r of rows) {
      const e = eng.get(r.session_id) || { fg: new Map(), acts: new Map() };
      const v = (r.views || []).filter((x) => x["view.name"]).sort((a, b) => time(a.timestamp) - time(b.timestamp));
      const names = v.map((x) => pageOf(pmap, x["view.name"])), tasks = names.map((n) => pmap.items?.find((t) => t.re.test(n))?.name);
      v.forEach((x, i) => {
        const name = names[i], pageTask = tasks[i];
        if (!per.has(name)) per.set(name, { n: 0, withAct: 0, short: 0, timed: 0, active: [], reqs: new Map(), names: new Map() });
        const P = per.get(name), acts = e.acts.get(x.instance) || [];
        const t = e.fg.get(x.instance) ?? (i + 1 < v.length ? (time(v[i + 1].timestamp) - time(x.timestamp)) / 1000 : null);
        P.n++;
        if (acts.some((q) => !pmap.actions || classifyAction(pmap, q).engaging)) P.withAct++;
        if (t != null) { P.timed++; P.active.push(t); if (t < MIN_ACTIVE_S) P.short++; }
        for (const a of acts) {
          if (pmap.actions) classifyAction(pmap, a);
          const qs = new Set(a.reqs.filter(Boolean).map(requestOf).filter(Boolean));
          for (const q of qs) {
            const rule = pmap.actions?.find((r) => r.match && r.re.test(q));
            if (!rule?.task || rule.noise) continue;
            if (!fixed.has(q)) fixed.set(q, { label: rule.name, task: rule.task, n: 0, away: new Map(), led: 0 });
            const F = fixed.get(q);
            F.n++;
            if (pageTask === rule.task) continue;
            inc(F.away, pageTask || name);
            if (tasks.slice(i + 1).includes(rule.task)) F.led++;
          }
          for (const q of qs) { inc(P.reqs, q); inc(reqAll, q); }
          const api = [...qs].some((q) => !pmap.actions?.find((r) => r.match && r.noise && r.re.test(q)));
          if (!api && a.name) { inc(P.names, a.name); inc(nameAll, a.name); }
        }
      });
    }
    console.log(`\nEngagement per view (top 40 by views): views · with an action (noise excluded) · under ${MIN_ACTIVE_S} s active · median active, then the requests its actions fired`);
    for (const [name, P] of [...per].sort((a, b) => b[1].n - a[1].n).slice(0, 40)) {
      console.log(`${String(P.n).padStart(7)}  ${String(Math.round((100 * P.withAct) / P.n)).padStart(3)}%  ${P.timed ? String(Math.round((100 * P.short) / P.timed)).padStart(3) + "%" : "   –"}  ${String(Math.round(median(P.active) ?? 0)).padStart(5)} s  ${name}`);
      for (const [q, n] of [...P.reqs].sort((a, b) => b[1] - a[1]).slice(0, 4)) console.log(`${" ".repeat(30)}${String(n).padStart(6)}  ${q}`);
      for (const [q, n] of [...P.names].sort((a, b) => b[1] - a[1]).slice(0, 3)) console.log(`${" ".repeat(30)}${String(n).padStart(6)}  "${q}" (no API request)`);
    }
    console.log(`\nTop request signatures across all actions (no-method requests and static files are already noise)${pmap.actions ? "; [named] / [noise] / [–] by the map" : ""}`);
    for (const [q, n] of [...reqAll].sort((a, b) => b[1] - a[1]).slice(0, 80)) {
      const rule = pmap.actions?.find((a) => a.match && a.re.test(q));
      console.log(`${String(n).padStart(7)}  ${pmap.actions ? (rule ? (rule.noise ? "[noise] " : `[${rule.name}${rule.task ? " → " + rule.task : ""}] `) : "[–] ") : ""}${q}`);
    }
    if (fixed.size) {
      console.log(`\nRequests whose rule names a task, and where they fired. "away" is the share fired on pages of another task (or no task); "then" is the share of those after which the session went on to a page of the named task. A read with away ≥ 10% and then < 50% is the other page's own lookup: take it out of the rule into one without task`);
      for (const [q, F] of [...fixed].sort((a, b) => b[1].n - a[1].n)) {
        const away = sum(F.away);
        console.log(`${String(F.n).padStart(7)}  away ${String(Math.round((100 * away) / F.n)).padStart(3)}%  ${away ? "then " + String(Math.round((100 * F.led) / away)).padStart(3) + "%" : " ".repeat(9)}  [${F.label} → ${F.task}] ${q}${away ? " · " + [...F.away].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([p, n]) => `${p} (${n})`).join(", ") : ""}`);
      }
    }
    console.log(`\nTop user_action.name of actions with no API request (only static files, noise or third-party requests). With no element rule they are ignored${pmap.actions ? "; [named] / [noise] / [–] by the map" : ""}`);
    for (const [q, n] of [...nameAll].sort((a, b) => b[1] - a[1]).slice(0, 60)) {
      const rule = pmap.actions?.find((a) => a.element && a.re.test(q));
      console.log(`${String(n).padStart(7)}  ${pmap.actions ? (rule ? (rule.noise ? "[noise] " : `[${rule.name}${rule.task ? " → " + rule.task : ""}] `) : "[–] ") : ""}${q}`);
    }
    return;
  }

  if (!args.map) fail("missing --map");
  const map = readMap();
  const sinfo = args.sessions ? loadSessionInfo(args.sessions) : { info: new Map(), synthetic: 0, total: null };
  const sessions = toSessions(rows, map, sinfo.info, args.engagement ? loadEngagement(args.engagement) : new Map());
  const R = analyze(sessions, map);

  if (args.audit) {
    const k = Number(args.audit) || 20;
    console.log(`unmapped: ${(100 * R.unmapped.share).toFixed(1)}% of page views${R.unmapped.top.length ? " · top: " + R.unmapped.top.slice(0, 6).map(([p, n]) => `${p} (${n})`).join(", ") : ""}`);
    console.log(`${R.units} ${map.restart ? "attempts" : "sessions"} · ${R.categories.length} categories · ${R.categories.slice(0, 8).map((c) => `${c.name} ${((100 * c.n) / R.units).toFixed(1)}%`).join(" · ")}\n`);
    const pool = sessions.flatMap((s) => splitAttempts(s.steps, map.restart)).filter((u) => u.length > 1);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const print = (label, u) => {
      console.log(`${label} [${categorize(engage(u), map).name}]`);
      const shown = engage(u);
      for (const x of shown.slice(0, 15)) {
        const acts = x.acts.filter((t) => t.engaging), labels = [...new Set(acts.map((t) => t.label || "unnamed"))];
        console.log(`   ${x.name}${x.passed ? " (passed through)" : ""}: ${x.p}${x.fg != null ? ` · ${Math.round(x.fg)} s` : ""}${acts.length ? ` · ${acts.length} action${acts.length > 1 ? "s" : ""}: ${labels.join(", ")}` : ""}`);
      }
      if (u.length > 15) console.log(`   … +${u.length - 15} more`);
    };
    const seen = new Set();
    for (let i = 0; i < Math.min(k, pool.length); i++) {
      const u = pool[Math.floor(rnd() * pool.length)];
      seen.add(categorize(engage(u), map).name);
      print(`#${i + 1}`, u);
    }
    const missed = R.categories.filter((c) => !seen.has(c.name)).slice(0, 15);
    if (missed.length) console.log(`\nOne example of each type the sample missed (${missed.length} of ${R.categories.length - seen.size}):`);
    for (const c of missed) {
      const u = pool.find((x) => categorize(engage(x), map).name === c.name) || sessions.flatMap((s) => splitAttempts(s.steps, map.restart)).find((x) => categorize(engage(x), map).name === c.name);
      print(`${c.name}:`, u);
    }
    return;
  }

  for (const k of ["app", "out"]) if (!args[k]) fail(`missing --${k}`);
  const data = {
    app: args.app, timeRange: args["time-range"], auditNote: args["audit-note"], workflow: !!map.restart, restart: map.restartText,
    generatedAt: args["generated-at"] || new Date().toLocaleString("en-US", { timeZone: "UTC" }) + " UTC",
    sessions: sessions.length, sessionsQueried: sinfo.total, synthetic: sinfo.synthetic, capped: rows.length >= RESULT_CAP, cap: RESULT_CAP, ...R,
    merges: map.merges.map((m) => ({ match: m.match, as: m.as, pageCount: m.seen.size, pages: [...m.seen].sort((a, b) => b[1] - a[1]).slice(0, 6) })),
    engagement: !!args.engagement, actionRules: map.actions.map((a) => ({ name: a.name, match: a.match, element: a.element, task: a.task, noise: a.noise, n: a.n, seen: [...a.seen].sort((x, y) => y[1] - x[1]).slice(0, 4) })), builtinNoise: map.builtinNoise, ignored: map.ignored,
    unmatchedRequests: [...map.unmatched].sort((a, b) => b[1] - a[1]).slice(0, 10),
  };
  const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const html = fs.readFileSync(path.join(SKILL_ROOT, "assets", "sessions.html.tmpl"), "utf8")
    .split("__TITLE__").join(escapeHtml(`What sessions do — ${args.app}`))
    .split("__D3_LIBS__").join(await getD3Libs())
    .split("__CORE_JS__").join(fs.readFileSync(path.join(SKILL_ROOT, "assets", "sankey-core.js"), "utf8"))
    .split("__DATA_JSON__").join(JSON.stringify(data).replace(/</g, "\\u003c"));
  const outPath = args.out.replace(/^~/, process.env.HOME || "");
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, html);
  const pct = (x) => (x == null ? null : +(100 * x).toFixed(1));
  let cum = 0;
  const cover80 = R.categories.findIndex((c) => (cum += c.n) / R.units >= 0.8) + 1;
  console.log(JSON.stringify({
    out: outPath, sessions: sessions.length, synthetic: sinfo.synthetic, units: R.units, workflow: !!map.restart, capped: rows.length >= RESULT_CAP,
    merges: map.merges.map((m) => `${m.as} (${m.seen.size} pages)`),
    categories: R.categories.length, categoriesCovering80: cover80, unmappedPageViews: pct(R.unmapped.share),
    top: R.categories.slice(0, 6).map((c) => `${c.name} ${pct(c.n / R.units)}%`),
    ...(args.engagement && { visitsPassedThrough: pct(R.passedShare), unmatchedRequests: data.unmatchedRequests.slice(0, 5).map(([r, n]) => `${r} (${n})`) }),
  }, null, 2));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.message); process.exit(1); });
