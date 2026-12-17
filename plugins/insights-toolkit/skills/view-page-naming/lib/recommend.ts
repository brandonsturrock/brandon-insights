// Recommendations from the cleaned rows: placeholders for ID-like sections, merges of actions that do
// the same thing, and "Navigate to {view.name}" for soft navigations whose trigger says nothing. Pure heuristics, so they are
// suggestions only; each one maps to a normal rule when accepted.
import { applyAnywhere, applyPlaceholder, delimsFor, newId, type AnywhereRule, type CleanRow, type ValueRule, type RenameRule, type RuleField, type SplitField, type SplitRule, type ViewRenameRule } from "./rules";
import type { Fragment } from "./records";
import { defaultName, fieldValues, idShape, ruleHits, sectionRule, tokenize, tokenizeWhole } from "./shape";

export interface PlaceholderRec {
  id: string;
  kind: "placeholder";
  rule: ValueRule;
  examples: string[]; // distinct sections seen at that position
  variants: number;
  before: number; // distinct values of the field, across all actions
  after: number;
  afterAll?: number; // digit IDs: once every ID in that section is a placeholder (Seln_<market>_<selection>)
  actions: number;
}
export interface MergeRec {
  id: string;
  kind: "merge";
  rows: CleanRow[];
  to: string;
  trigger: string;
  sharedPaths: string[];
  sharedViews: string[]; // soft navigations that all go to the same views
}
export interface SplitRec {
  id: string;
  kind: "split";
  row: CleanRow;
  trigger: string;
  areas: string[]; // first section of each destination
}
/** Views (or pages) that are the same page written differently: case, trailing + / . / - etc. */
export interface ViewMergeRec {
  id: string;
  kind: "viewMerge";
  field: SplitField;
  values: { value: string; events: number }[];
  to: string;
  page?: boolean; // also rename page.name the same way
}
/** View or page names ending in "/": one rule takes the slash off all of them. */
export interface TrimRec {
  id: string;
  kind: "trimSlash";
  names: number; // distinct view and page names that end in "/"
  examples: string[];
}
export type Recommendation = PlaceholderRec | ViewMergeRec | MergeRec | SplitRec | TrimRec;

// --- placeholders ---------------------------------------------------------

const ID = /^(?:\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{8,}|(?=[^\d]*\d)[A-Za-z0-9_-]{6,})$/i;
const MIN_VARIANTS = 3;
const ID_SHARE = 0.8; // of the distinct sections at a position
const ID_EVENT_SHARE = 0.9; // of the events at that position: real names there (a, button) must not get replaced
const isPlaceholder = (s: string) => /^:[A-Za-z][A-Za-z0-9_]*:$/.test(s);
/** An ID inside a section is one by construction (it has a 3+ digit group); whole sections use ID. */
const idLike = (t: { text: string; digits?: boolean }) => (t.digits ? /\d{3,}/.test(t.text) : ID.test(t.text));
/** The value with every 3+ digit run in the section after `prefix` masked: the end state of a digit placeholder chain. */
function maskSection(prefix: string, v: string, field: RuleField): string {
  if (!v.startsWith(prefix)) return v;
  const rest = v.slice(prefix.length);
  const section = new RegExp(`^[^${delimsFor(field)}]*`).exec(rest)?.[0] ?? "";
  return prefix + section.replace(/[0-9]+(?:[_-][0-9]+)*/g, (id) => (/\d{3,}/.test(id) ? "#" : id)) + rest.slice(section.length);
}

/**
 * Every distinct value of a field with roughly how many events carry it (exact for names and paths; for
 * view/page names, the events of the actions seen on it). Sources count since they name the same views.
 */
function allValues(rows: readonly CleanRow[], field: RuleField): Map<string, number> {
  const out = new Map<string, number>();
  const add = (v: string, n: number) => out.set(v, (out.get(v) ?? 0) + n);
  for (const r of rows) {
    if (field === "url.path") for (const [p, n] of Object.entries(r.pathCounts)) add(p, n);
    else for (const v of fieldValues(r, field)) add(v, r.count);
    const navs = field === "view.name" ? r.viewNavs : field === "page.name" ? r.pageNavs : [];
    for (const n of navs) if (n.source) add(n.source, 0);
  }
  return out;
}

function placeholderRecs(rows: readonly CleanRow[], fields: readonly RuleField[] = ["url.path", "view.name", "page.name", "user_action.name"]): PlaceholderRec[] {
  const recs: PlaceholderRec[] = [];
  for (const field of fields) {
    const values = allValues(rows, field);
    // prefix (text before a section) -> the sections seen right after it, and one value's tokens to name it
    // Whole sections and digit runs inside sections are kept apart: their rules replace different things.
    type Slot = { sections: Set<string>; events: number; idEvents: number; tokens: ReturnType<typeof tokenize>; index: number };
    const at = new Map<string, Slot>();
    const held = new Map<string, string>(); // prefix -> a placeholder already in the data there (Dynatrace's :uuid:)
    for (const [v, events] of values) {
      const tokens = tokenize(v, field);
      let prefix = "";
      tokens.forEach((t, i) => {
        if (t.kind === "seg" && isPlaceholder(t.text) && !held.has(prefix)) held.set(prefix, t.text.slice(1, -1));
        if (t.kind === "seg" && !isPlaceholder(t.text)) {
          const key = `${prefix}\u0000${t.digits ? `d${idShape(t.text)}` : "s"}`;
          const slot = at.get(key) ?? { sections: new Set<string>(), events: 0, idEvents: 0, tokens, index: i };
          slot.sections.add(t.text);
          slot.events += events;
          if (idLike(t)) slot.idEvents += events;
          at.set(key, slot);
        }
        prefix += t.text;
      });
    }
    for (const [key, { sections, events, idEvents, tokens, index }] of at) {
      const list = [...sections];
      const digits = key.includes("\u0000d");
      if (list.length < MIN_VARIANTS || list.filter((text) => idLike({ text, digits })).length / list.length < ID_SHARE) continue;
      if (events > 0 && idEvents / events < ID_EVENT_SHARE) continue;
      // Leftmost ID first: a prefix that still holds a raw ID (Seln_1050038_…) is covered once that ID is a
      // placeholder, and recommendations are recomputed after every accept.
      if (tokens.slice(0, index).some((t) => t.kind === "seg" && !isPlaceholder(t.text) && idLike(t))) continue;
      // Values Dynatrace already replaced here keep their name: the new rule only covers the ones it missed.
      const prefix = tokens.slice(0, index).map((t) => t.text).join("");
      const rule = sectionRule(tokens, index, (!digits && held.get(prefix)) || defaultName(tokens, index), field);
      recs.push({
        id: `placeholder|${field}|${key}`,
        kind: "placeholder",
        rule,
        examples: list.slice(0, 4),
        variants: list.length,
        before: values.size,
        after: new Set([...values.keys()].map((v) => applyPlaceholder(rule, v))).size,
        ...(digits ? { afterAll: new Set([...values.keys()].map((v) => maskSection(rule.prefix, v, field))).size } : {}),
        actions: ruleHits(rows, rule),
      });
    }
  }
  return recs.sort((a, b) => b.variants - a.variants);
}

// --- language / country codes -----------------------------------------------

// ISO 639-1 languages and ISO 3166-1 alpha-2 regions, as the JS runtime knows them (no list to keep up).
// ponytail: alpha-3 countries (USA, CAN) aren't covered; add a list if a frontend uses them.
const LANG = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
const REGION = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
const isLang = (c: string) => /^[a-z]{2}$/.test(c) && LANG.of(c) !== undefined;
const isRegion = (c: string) => /^[A-Za-z]{2}$/.test(c) && ![undefined, "Unknown Region"].includes(REGION.of(c.toUpperCase()));
/** en -> lang, US / us (not a language) -> country, en-US / en_ca -> locale. */
function codeKind(s: string): "lang" | "country" | "locale" | null {
  const loc = /^([a-z]{2})[-_]([A-Za-z]{2})$/.exec(s);
  if (loc) return isLang(loc[1]) && isRegion(loc[2]) ? "locale" : null;
  return isLang(s) ? "lang" : isRegion(s) ? "country" : null;
}

/**
 * Language / country / locale codes: wherever two or more of one kind share a position (/content/alc/en/…,
 * /content/alc/fr/…), every one of those codes becomes :lang: (:country:, :locale:) anywhere in the value.
 * Codes only seen alone at a position (/users/id/…) are left out.
 */
function localeRecs(rows: readonly CleanRow[], fields: readonly ("url.path" | "view.name")[] = ["url.path", "view.name"]): PlaceholderRec[] {
  const recs: PlaceholderRec[] = [];
  for (const field of fields) {
    const values = allValues(rows, field === "view.name" ? "view.name" : field);
    if (field === "view.name") for (const [v, n] of allValues(rows, "page.name")) values.set(v, (values.get(v) ?? 0) + n);
    const at = new Map<string, Set<string>>(); // prefix + kind -> codes
    for (const v of values.keys()) {
      let prefix = "";
      for (const t of tokenizeWhole(v, field)) {
        const kind = t.kind === "seg" && prefix.endsWith("/") ? codeKind(t.text) : null;
        if (kind) at.set(`${kind}\u0000${prefix}`, (at.get(`${kind}\u0000${prefix}`) ?? new Set<string>()).add(t.text));
        prefix += t.text;
      }
    }
    const codes = new Map<string, Set<string>>(); // kind -> codes from positions holding 2+
    for (const [key, set] of at) {
      const kind = key.split("\u0000")[0];
      if (set.size >= 2) for (const c of set) codes.set(kind, (codes.get(kind) ?? new Set<string>()).add(c));
    }
    for (const [kind, set] of codes) {
      const rule: AnywhereRule = { id: newId(), enabled: true, kind: "anywhere", field, values: [...set].sort(), name: kind };
      const after = new Set([...values.keys()].map((v) => applyAnywhere(rule, v))).size;
      if (after === values.size) continue;
      recs.push({
        id: `anywhere|${field}|${kind}`,
        kind: "placeholder",
        rule,
        examples: rule.values.slice(0, 4),
        variants: rule.values.length,
        before: values.size,
        after,
        actions: ruleHits(rows, rule),
      });
    }
  }
  return recs;
}

// --- views that are the same page -------------------------------------------

/** Only a trailing "/" loads the same page; case or other trailing characters are likely a 404. The root "/" stays itself. */
const plain = (v: string) => v.replace(/\/+$/, "") || v;
const samePage = plain;

function viewMergeRecs(rows: readonly CleanRow[]): ViewMergeRec[] {
  const recs: ViewMergeRec[] = [];
  for (const field of ["view.name", "page.name"] as const) {
    const groups = new Map<string, { value: string; events: number }[]>();
    for (const [value, events] of allValues(rows, field)) {
      const k = samePage(value);
      groups.set(k, [...(groups.get(k) ?? []), { value, events }]);
    }
    for (const [k, values] of groups) {
      if (values.length < 2) continue;
      values.sort((a, b) => b.events - a.events);
      // prefer the plain spelling (no trailing junk), else the busiest
      const to = values.find((v) => v.value === plain(v.value))?.value ?? values[0].value;
      recs.push({ id: `viewMerge|${field}|${k}`, kind: "viewMerge", field, values, to });
    }
  }
  return recs.sort((a, b) => b.values.reduce((s, v) => s + v.events, 0) - a.values.reduce((s, v) => s + v.events, 0));
}

/** The view/page cleanup's recommendations: placeholders and trailing slashes. */
export function recommendViews(rows: readonly CleanRow[], fragments: readonly Fragment[]) {
  return {
    placeholders: pairPlaceholders([...localeRecs(rows, ["view.name"]), ...placeholderRecs(rows, ["view.name", "page.name"])]),
    // Trailing slashes: one rule for all names (best practice: no trailing "/"), not a merge per pair.
    trim: trimRec(fragments),
  };
}

function trimRec(fragments: readonly Fragment[]): TrimRec | null {
  const seen = new Map<string, number>();
  for (const f of fragments) for (const v of [f.view, f.page]) if (v !== null && v.length > 1 && v.endsWith("/")) seen.set(v, (seen.get(v) ?? 0) + f.count);
  if (!seen.size) return null;
  return { id: "trimSlash", kind: "trimSlash", names: seen.size, examples: [...seen].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([v]) => v) };
}

// --- merges and splits ----------------------------------------------------

/** Elements that say nothing about what the user wanted. */
const GENERIC = new Set(["", "masked", "span", "div", "a", "button", "li", "ul", "img", "svg", "path", "i", "p", "label", "td", "tr", "input"]);
/** Default names read "<event> on <element> on <view>": the part before the view is the trigger. */
const trigger = (name: string) => /^(.*) on [^ ]*$/.exec(name)?.[1] ?? null;
const elementOf = (trig: string) => /^\S+ on (.*)$/.exec(trig)?.[1] ?? "";
const meaningful = (r: CleanRow, trig: string) =>
  !GENERIC.has(elementOf(trig).toLowerCase()) || r.elements.some((e) => !GENERIC.has(e.toLowerCase()));
const intersect = (lists: readonly (readonly string[])[]) => lists.reduce<string[]>((acc, l) => acc.filter((x) => l.includes(x)), [...(lists[0] ?? [])]);
const shapeOf = (view: string) => tokenize(view).find((t) => t.kind === "seg")?.text ?? "/";
const MERGE_TYPES = new Set(["soft_navigation", "same_view"]);

/**
 * url.paths that fire with many different triggers: analytics beacons (/g/collect), session replay,
 * pollers, image loads. A request that belongs to one function comes with one trigger (Login, Logout,
 * trade/buy), so a path seen with BACKGROUND_TRIGGERS or more distinct triggers says nothing about
 * what an action does. Measured on Newlook_2 (/g/collect: 879 triggers), Astroshop (flag-service
 * EventStream: 3, images: 11) and EasyTrade (every function request: 1).
 */
export const BACKGROUND_TRIGGERS = 3;
export function backgroundPaths(rows: readonly CleanRow[]): Set<string> {
  const triggers = new Map<string, Set<string>>();
  for (const r of rows) {
    const t = trigger(r.name) ?? r.name;
    for (const p of r.paths) triggers.set(p, (triggers.get(p) ?? new Set()).add(t));
  }
  return new Set([...triggers].flatMap(([p, t]) => (t.size >= BACKGROUND_TRIGGERS ? [p] : [])));
}

function mergeRecs(rows: readonly CleanRow[], background: ReadonlySet<string>): MergeRec[] {
  const groups = new Map<string, CleanRow[]>();
  for (const r of rows) {
    const trig = MERGE_TYPES.has(r.type) ? trigger(r.name) : null;
    if (!trig || !meaningful(r, trig)) continue;
    const key = JSON.stringify([r.type, trig]);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const recs: MergeRec[] = [];
  for (const [key, group] of groups) {
    if (group.length < 2) continue;
    const [type, trig] = JSON.parse(key) as [string, string];
    const paths = intersect(group.map((r) => r.paths.filter((p) => !background.has(p))));
    const views = intersect(group.map((r) => r.views));
    const sameViews = views.length > 0 && group.every((r) => r.views.length === views.length);
    if (!paths.length && !(type === "soft_navigation" && sameViews)) continue;
    recs.push({
      id: `merge|${key}`,
      kind: "merge",
      rows: [...group].sort((a, b) => b.count - a.count),
      to: trig,
      trigger: trig,
      sharedPaths: paths,
      sharedViews: sameViews ? views : [],
    });
  }
  return recs.sort((a, b) => b.rows.length - a.rows.length);
}

function splitRecs(rows: readonly CleanRow[], background: ReadonlySet<string>): SplitRec[] {
  const recs: SplitRec[] = [];
  for (const r of rows) {
    if (r.type !== "soft_navigation") continue;
    const shapes = [...new Set(r.views.map(shapeOf))];
    const trig = trigger(r.name) ?? r.name;
    const oneRequest = r.paths.filter((p) => !background.has(p)).length === 1;
    // Generic trigger and no single request: name it by where it goes, whether that is one place or many.
    // The source never goes in the name; view.source.name stays queryable on every event.
    if (!r.views.length || r.name.startsWith("Navigate to ") || meaningful(r, trig) || oneRequest) continue;
    recs.push({ id: `split|${r.type}|${r.name}`, kind: "split", row: r, trigger: trig, areas: shapes });
  }
  return recs.sort((a, b) => b.row.count - a.row.count);
}

/** A view/page rule covers both fields: a page.name recommendation with a view.name twin is dropped. */
function pairPlaceholders(recs: PlaceholderRec[]): PlaceholderRec[] {
  const key = (r: PlaceholderRec) => JSON.stringify({ ...r.rule, id: "", field: r.rule.field === "page.name" ? "view.name" : r.rule.field });
  const views = new Set(recs.filter((r) => r.rule.field === "view.name").map(key));
  return recs.filter((r) => r.rule.field !== "page.name" || !views.has(key(r))).sort((a, b) => b.variants - a.variants);
}

function pairViewMerges(recs: ViewMergeRec[]): ViewMergeRec[] {
  const key = (r: ViewMergeRec) => r.values.map((v) => v.value).sort().join("\u0000");
  const pageKeys = new Set(recs.filter((r) => r.field === "page.name").map(key));
  const viewKeys = new Set(recs.filter((r) => r.field === "view.name").map(key));
  return recs.flatMap((r) => (r.field === "page.name" && viewKeys.has(key(r)) ? [] : [r.field === "view.name" && pageKeys.has(key(r)) ? { ...r, page: true } : r]));
}

export function recommend(rows: readonly CleanRow[]) {
  const background = backgroundPaths(rows);
  return {
    placeholders: pairPlaceholders([...localeRecs(rows), ...placeholderRecs(rows)]),
    viewMerges: pairViewMerges(viewMergeRecs(rows)),
    merges: mergeRecs(rows, background),
    splits: splitRecs(rows, background),
    background,
  };
}

// --- accept ---------------------------------------------------------------

export const mergeRule = (rec: MergeRec, to: string): RenameRule => ({
  id: newId(),
  enabled: true,
  kind: "rename",
  from: rec.rows.map((r) => ({ type: r.type, name: r.name })),
  to,
});
export const splitRule = (rec: SplitRec): SplitRule => ({
  id: newId(),
  enabled: true,
  kind: "split",
  type: rec.row.type,
  name: rec.row.name,
  by: "view.name",
  to: "Navigate to {view.name}",
});

/** The rule(s) a same-page recommendation creates: view.name, plus page.name when paired. */
export function viewMergeRules(rec: ViewMergeRec, to: string): ViewRenameRule[] {
  const from = rec.values.map((v) => v.value).filter((v) => v !== to);
  return [{ id: newId(), enabled: true, kind: "viewRename", field: rec.field, from, to }]; // covers page.name too
}

/** The rule(s) a placeholder recommendation creates, with the name the user chose. */
export const placeholderRules = (rec: PlaceholderRec, name: string): ValueRule[] =>
  [{ ...rec.rule, id: newId(), name }]; // a view/page rule covers both fields
