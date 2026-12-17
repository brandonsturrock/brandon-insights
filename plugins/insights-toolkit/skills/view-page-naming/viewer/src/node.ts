// Node side of the viewer's logic (bundled to dist/lib.mjs): what Claude reads to write suggestions, and
// the check build-html prints. Same code as the page, so the numbers match what the user will see.
import { toViewFragments } from "../../lib/records";
import { applyRules, cleanFragments, fieldStats, normalizeRules, similarShape, trimSlash, type Rule } from "../../lib/rules";
import { recommendViews } from "../../lib/recommend";
import { mergeKey, ruleLabel, tokenizeWhole } from "../../lib/shape";
import { toClaudeRecs } from "./data";

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === "object" && v !== null;
const n = (x: number) => x.toLocaleString("en-US");
const distinct = (frags: ReturnType<typeof toViewFragments>, rules: readonly Rule[]) => fieldStats(frags, rules, "view.name").length;
const names = (frags: ReturnType<typeof toViewFragments>, rules: readonly Rule[]) => fieldStats(frags, rules, "view.name").map((s) => s.value).sort().join("\n");

/** Per suggestion, in order (later ones are written on top of earlier ones): valid rules and distinct views. */
export function checkSuggestions(records: Raw[], claude: unknown): string[] {
  const frags = toViewFragments(records);
  const raw = Array.isArray(claude) ? claude : [];
  const lines: string[] = [];
  let rules: Rule[] = [];
  let before = distinct(frags, rules);
  let shown = names(frags, rules);
  lines.push(`distinct view.name: ${n(before)}`);
  const seen = new Set<string>();
  for (const [i, r] of raw.entries()) {
    if (!isObj(r)) {
      lines.push(`  ✗ #${i}: not an object, dropped`);
      continue;
    }
    const id = typeof r.id === "string" && r.id ? r.id : null;
    const label = id ?? `#${i}`;
    const dup = id !== null && seen.has(id);
    if (id) seen.add(id);
    const rec = toClaudeRecs([r])[0];
    const total = Array.isArray(r.rules) ? r.rules.length : 0;
    if (!rec) {
      lines.push(`  ✗ ${label}: no valid view rules (${total} given), dropped`);
      continue;
    }
    const into = new Map<string, number>(); // what the names this suggestion changes become -> how many
    for (const f of cleanFragments(frags, rules)) {
      const out = cleanFragments([f], rec.rules)[0]?.view ?? null;
      if (f.view !== null && out !== null && out !== f.view) into.set(out, (into.get(out) ?? 0) + 1);
    }
    rules = normalizeRules([...rules, ...rec.rules]);
    const after = distinct(frags, rules);
    const now = names(frags, rules);
    const same = now === shown; // renamed views count as a change even when the distinct count stays
    const bad = total - rec.rules.length;
    const many = total > 1; // the page shows one row per suggestion: one placeholder each
    lines.push(`  ${same || many || id === null || dup ? "✗" : "✓"} ${label}: ${n(before)} → ${n(after)}${same ? " (changes nothing)" : ""}${many ? ` (${total} rules: write one suggestion per rule)` : ""}${id === null ? " (needs a string id)" : ""}${dup ? " (duplicate id: ids must be unique)" : ""}${bad ? `, ${bad} invalid or non-view rule(s) dropped` : ""}`);
    // Several results from one placeholder: real sub-pages, or leftovers (a title with & in it) to check.
    if (into.size > 1) {
      const list = [...into].sort((a, b) => b[1] - a[1]);
      lines.push(`      becomes ${n(list.length)} names: ${list.slice(0, 6).map(([v, c]) => `${v} (${n(c)})`).join(" | ")}${list.length > 6 ? " | …" : ""}`);
    }
    before = after;
    shown = now;
  }
  return lines;
}

const PLACEHOLDER = /^:[A-Za-z][A-Za-z0-9_]*:$/;
/** Looks like an identifier: a number, UUID, hex run, or a code mixing letters and 2+ digits. */
function idLike(section: string): boolean {
  const s = section.replace(/\.[a-z]{2,5}$/i, ""); // the file's stem: 3406.html is an ID
  return /^\d+$/.test(s) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) || /^[0-9a-f]{8,}$/i.test(s) ||
    (/^[A-Za-z0-9_-]{5,}$/.test(s) && (s.match(/\d/g)?.length ?? 0) >= 2 && /[A-Za-z]/.test(s));
}
const pct = (a: number, b: number) => `${Math.round((100 * a) / Math.max(1, b))}%`;

interface Slot { prefix: string; rest: string; fillers: Map<string, number>; already: Set<string>; }
/**
 * Every view with one section at a time taken out: prefix + * + rest. A slot many values fill, with the same
 * text before AND after, is a placeholder candidate; /products/* and /products/* /details are separate slots,
 * so a placeholder there never merges the two.
 */
function slots(views: readonly { value: string; events: number }[]): Slot[] {
  const m = new Map<string, Slot>();
  for (const { value, events } of views) {
    const toks = tokenizeWhole(value, "view.name");
    let prefix = "";
    toks.forEach((t, i) => {
      if (t.kind === "seg") {
        const rest = toks.slice(i + 1).map((x) => x.text).join("");
        const k = `${prefix}\u0000${rest}`;
        const slot = m.get(k) ?? { prefix, rest, fillers: new Map<string, number>(), already: new Set<string>() };
        // A placeholder already in the data here (Dynatrace's :id:, :uuid:) caught only some of the values.
        if (PLACEHOLDER.test(t.text)) slot.already.add(t.text);
        else slot.fillers.set(t.text, (slot.fillers.get(t.text) ?? 0) + events);
        m.set(k, slot);
      }
      prefix += t.text;
    });
  }
  return [...m.values()];
}

/**
 * Folders whose children hold mostly the same sub-paths (/en/… and /fr/…, /v1/… and /v2/…, /a/… and /b/…):
 * the child is a variant (language, region, version, test arm), not a different page.
 */
function parallelTrees(views: readonly { value: string }[]): { prefix: string; group: [string, number][]; shared: number }[] {
  const tree = new Map<string, Map<string, Set<string>>>();
  for (const { value } of views) {
    const toks = tokenizeWhole(value, "view.name");
    let prefix = "";
    toks.forEach((t, i) => {
      if (t.kind === "seg" && prefix.endsWith("/") && !PLACEHOLDER.test(t.text)) {
        const rest = toks.slice(i + 1).map((x) => x.text).join("");
        const kids = tree.get(prefix) ?? new Map<string, Set<string>>();
        kids.set(t.text, (kids.get(t.text) ?? new Set<string>()).add(rest));
        tree.set(prefix, kids);
      }
      prefix += t.text;
    });
  }
  const out: { prefix: string; group: [string, number][]; shared: number }[] = [];
  for (const [prefix, kids] of tree) {
    const big = [...kids].filter(([, s]) => s.size >= 3).sort((a, b) => b[1].size - a[1].size);
    const used = new Set<string>();
    for (const [lead, set] of big) {
      if (used.has(lead)) continue;
      const group = big.filter(([c, s]) => !used.has(c) && [...s].filter((x) => set.has(x)).length / Math.min(s.size, set.size) >= 0.5);
      if (group.length < 2) continue;
      group.forEach(([c]) => used.add(c));
      const shared = [...set].filter((x) => group.every(([, s]) => s.has(x))).length;
      out.push({ prefix, group: group.map(([c, s]) => [c, s.size]), shared });
    }
  }
  return out.sort((a, b) => b.shared - a.shared);
}

/**
 * What is left once the suggestions so far are applied: slots many values fill (IDs, collections), parallel
 * trees (variants), folders, the busiest views and the built-in recommendations.
 */
export function digest(records: Raw[], claude: unknown, top = 40): string {
  const frags = toViewFragments(records);
  const rules = normalizeRules(toClaudeRecs(claude).flatMap((r) => r.rules));
  const views = fieldStats(frags, rules, "view.name");
  const pages = fieldStats(frags, rules, "page.name");
  const out: string[] = [
    `view.name: ${n(distinct(frags, []))} distinct raw, ${n(views.length)} after ${rules.length} suggested rules; page.name: ${n(pages.length)}; views: ${n(views.reduce((s, v) => s + v.events, 0))}`,
    `page.name differs from view.name on ${n(frags.filter((f) => f.page !== null && f.view !== f.page).length)} of ${n(frags.length)} view x page pairs`,
    "",
    "SLOTS: prefix * rest, filled by 3+ values (values, views, id-like share, seen-once share, top shapes, busiest values):",
  ];
  for (const s of slots(views).filter((x) => x.fillers.size >= 3).sort((a, b) => b.fillers.size - a.fillers.size).slice(0, top)) {
    const f = [...s.fillers].sort((a, b) => b[1] - a[1]);
    const shapes = new Map<string, number>();
    for (const [v] of f) shapes.set(similarShape(v), (shapes.get(similarShape(v)) ?? 0) + 1);
    const topShapes = [...shapes].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([sh, c]) => `${sh}×${c}`).join(" ");
    out.push(`${String(f.length).padStart(6)}  ${s.prefix}*${s.rest}   ${n(f.reduce((a, [, c]) => a + c, 0))} views · id-like ${pct(f.filter(([v]) => idLike(v)).length, f.length)} · once ${pct(f.filter(([, c]) => c === 1).length, f.length)} · ${topShapes}`);
    out.push(`        ${f.slice(0, 10).map(([v, c]) => `${v} (${n(c)})`).join(" | ")}`);
    if (s.already.size) out.push(`        already in the data here: ${[...s.already].join(", ")} (a placeholder here takes that name)`);
  }
  out.push("", "PARALLEL TREES: sibling folders with mostly the same sub-paths (variant segment candidates):");
  for (const t of parallelTrees(views).slice(0, 20))
    out.push(`  ${t.prefix}{${t.group.map(([c, k]) => `${c} ${n(k)}`).join(", ")}}  ${n(t.shared)} sub-paths in all of them`);
  // Trailing-slash-only groups are the built-in trimSlash rule's; the rest are Claude's to judge.
  out.push("", "MERGE CANDIDATES: names that differ only by case, %-encoding, extension, index page or trailing characters (views):");
  const loose = new Map<string, { value: string; events: number }[]>();
  for (const v of views) loose.set(mergeKey(v.value), [...(loose.get(mergeKey(v.value)) ?? []), v]);
  [...loose.values()].filter((g) => new Set(g.map((v) => trimSlash(v.value))).size > 1)
    .sort((a, b) => b.reduce((s, v) => s + v.events, 0) - a.reduce((s, v) => s + v.events, 0)).slice(0, top)
    .forEach((g) => out.push(`  ${g.map((v) => `${v.value} (${n(v.events)})`).join(" | ")}`));
  out.push("", "FOLDERS with 2+ distinct next sections (children, views: busiest first):");
  const folders = new Map<string, Map<string, number>>();
  for (const { value, events } of views) {
    let prefix = "";
    for (const t of tokenizeWhole(value, "view.name")) {
      if (t.kind === "seg" && prefix.endsWith("/")) {
        const m = folders.get(prefix) ?? new Map<string, number>();
        m.set(t.text, (m.get(t.text) ?? 0) + events);
        folders.set(prefix, m);
      }
      prefix += t.text;
    }
  }
  [...folders].filter(([, m]) => m.size >= 2).sort((a, b) => b[1].size - a[1].size).slice(0, top).forEach(([prefix, m]) => {
    const kids = [...m].sort((a, b) => b[1] - a[1]);
    out.push(`${String(m.size).padStart(5)} ${prefix} :: ${kids.slice(0, 12).map(([k, c]) => `${k} (${n(c)})`).join(" | ")}`);
  });
  out.push("", `TOP ${top} views:`);
  for (const v of views.slice(0, top)) out.push(`${n(v.events).padStart(9)}  ${v.value}`);
  const fragsAfter = cleanFragments(frags, rules);
  const rec = recommendViews(applyRules(fragsAfter, []), fragsAfter);
  out.push("", `BUILT-IN placeholder recommendations still open (the page shows these too): ${rec.placeholders.length}`);
  for (const p of rec.placeholders.slice(0, 20)) out.push(`  ${ruleLabel(p.rule)}  (${p.variants} variants, ${n(p.before)} → ${n(p.after)})`);
  return out.join("\n");
}
