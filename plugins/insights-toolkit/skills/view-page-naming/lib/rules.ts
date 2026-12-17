// Rule pipeline: placeholders -> splits -> renames. Pure; no React, no IO.
// Every rule kind maps 1:1 to an OpenPipeline matcher + DQL/DPL processor (openpipeline.ts); the JS
// here reproduces exactly that behavior. Verified against Grail: DPL parse() is anchored at the start
// and case-sensitive; LD? takes the (possibly empty) rest of the value.
import { targetsOf, type ActionRow, type Fragment, type Nav } from "./records";

export type RuleField = "user_action.name" | "view.name" | "page.name" | "url.path";
export const RULE_FIELDS: readonly RuleField[] = ["user_action.name", "view.name", "page.name", "url.path"];
export type SplitField = "view.name" | "page.name";

interface RuleBase {
  id: string;
  enabled: boolean;
}
/** Values of `field` starting with `prefix` get the section right after it replaced by `:name:`. */
export interface PlaceholderRule extends RuleBase {
  kind: "placeholder";
  field: RuleField; // view.name also covers view.source.name, page.name covers page.source.name
  prefix: string;
  name: string;
  digits?: string; // an ID inside a section, by shape ("0-0-0" = 2026-10-29): replace only that, not the whole section
  shape?: string; // the whole section, only when it has this shape ("aa" = en, fr; not common, en.html): see sectionShape
  except?: string[]; // sections left as they are: the generic page among specific ones (game.html among game names)
  capture?: string; // also keep the replaced section as event_properties.<capture> (lang -> language: en)
  tail?: boolean; // the rest of the value goes too: …/details/contact/:contact: (personal data spread over many sections)
}
/** Action (type, name) gets one name per destination: `to` with `{view.name}` / `{page.name}` filled in. */
export interface SplitRule extends RuleBase {
  kind: "split";
  type: string;
  name: string;
  by: SplitField;
  to: string;
}
/** Actions (type, name) all get the name `to`. One source = rename, several = merge. Runs after splits. */
/** Action (type, name) gets a name per url.path; paths not listed keep the name. Same stage as splits. */
export interface PathSplitRule extends RuleBase {
  kind: "pathSplit";
  type: string;
  name: string;
  names: Record<string, string>; // cleaned url.path -> new name
}
export interface RenameRule extends RuleBase {
  kind: "rename";
  from: { type: string; name: string }[];
  to: string;
}
/** view.name (or page.name) values in `from` become `to`; their source fields too. Runs after placeholders. */
export interface ViewRenameRule extends RuleBase {
  kind: "viewRename";
  field: SplitField; // "view.name" | "page.name"
  from: string[];
  to: string;
}
/** Trailing slashes off every view.name and page.name (and their sources): /offers/ -> /offers; "/" stays. Runs last. */
export interface TrimSlashRule extends RuleBase {
  kind: "trimSlash";
}
/** "/offers//" -> "/offers"; the root ("/", "//") stays "/". */
export const trimSlash = (v: string): string => (/^\/+$/.test(v) ? "/" : v.replace(/\/+$/, ""));
/** Every whole section equal to one of `values`, wherever it is (/en/, /fr/ -> /:lang:/), becomes `:name:`. */
export interface AnywhereRule extends RuleBase {
  kind: "anywhere";
  field: RuleField; // view.name / page.name: both, with their sources
  values: string[];
  name: string;
  capture?: string; // event_properties.<capture> = the value found (first of `values` present)
}
export type Rule = PlaceholderRule | AnywhereRule | ViewRenameRule | SplitRule | PathSplitRule | RenameRule | TrimSlashRule;
/** Rules that rewrite values in place (stage 0). */
export type ValueRule = PlaceholderRule | AnywhereRule;

export interface SourceName {
  name: string;
  count: number;
}
export interface CleanRow extends ActionRow {
  sources: SourceName[]; // raw user_action.name values folded into this row
}

/** Rule id. crypto.randomUUID needs a secure context, which a file:// page may not be in every browser. */
export const newId = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `r${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;

export const PLACEHOLDER_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
export const toPlaceholder = (name: string): string => `:${name}:`;

/** Section delimiters. DPL `[^/ ?&=#]+` = JS `[^/ ?&=#]+` (same class, checked in Grail). */
export const DELIMS = "/ ?&=#";
/** view.name / page.name hold no query or fragment (those are in view.url.query / view.url.full): there ? & = # are plain text. */
export const NAME_DELIMS = "/ ";
export const delimsFor = (field?: RuleField): string => (field === "view.name" || field === "page.name" ? NAME_DELIMS : DELIMS);
const sectionRe = (field?: RuleField) => new RegExp(`^[^${delimsFor(field)}]+`);
const SECTION = /^[^/ ?&=#]+/;
export const DIGIT_SHAPE = /^0(?:[_-]0)*$/;
/** "0-0-0" -> /^[0-9]+-[0-9]+-[0-9]+/ (DPL: [0-9]+ '-' [0-9]+ '-' [0-9]+, see openpipeline.ts). */
const shapeRegex = (shape: string) => new RegExp(`^${[...shape].map((c) => (c === "0" ? "[0-9]+" : c)).join("")}`);

/**
 * A section's shape: a = lowercase letter, A = uppercase (same count), 0 = a run of digits (any length),
 * anything else as is. "en" -> "aa" (fr, not common), "3369.html" -> "0.aaaa" (12.html too).
 */
export const sectionShape = (text: string): string => text.replace(/[a-z]/g, "a").replace(/[A-Z]/g, "A").replace(/[0-9]+/g, "0");
/**
 * Looser: word characters of any length (w), keeping the extension's shape. "extravaganza-wilds.html" ->
 * "w.aaaa" (robin-hood-riches.html too), "en" -> "w" (also common).
 */
export function similarShape(text: string): string {
  const dot = text.indexOf(".");
  const [stem, ext] = dot > 0 ? [text.slice(0, dot), text.slice(dot)] : [text, ""];
  return stem.replace(/[A-Za-z0-9_-]+/g, "w") + sectionShape(ext);
}
/** Shape -> pattern pieces, the same text in JS and DPL except literals: "0.aaaa" -> [["[0-9]+"], [".", literal], ["[a-z]{4}"]]. */
export const shapeRuns = (shape: string): [string, boolean][] =>
  (shape.match(/w+|a+|A+|0+|[^aA0w]+/g) ?? []).map((run) =>
    run[0] === "w" ? ["[A-Za-z0-9_-]+", false]
    : run[0] === "0" ? ["[0-9]+", false]
    : run[0] === "a" ? [`[a-z]{${run.length}}`, false]
    : run[0] === "A" ? [`[A-Z]{${run.length}}`, false]
    : [run, true]);
/** "aa" -> /^[a-z]{2}(?=[/ ?&=#]|$)/: the whole section, up to a delimiter of the field or the end. */
const wholeShapeRegex = (shape: string, field?: RuleField) =>
  new RegExp(`^${shapeRuns(shape).map(([t, lit]) => (lit ? t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : t)).join("")}(?=[${delimsFor(field)}]|$)`);

/** One placeholder applied to one value, as OpenPipeline's parse(field, "'<prefix>' [^…]+:sec LD?:rest") would. */
export function applyPlaceholder(rule: PlaceholderRule, value: string): string {
  if (!value.startsWith(rule.prefix)) return value;
  const rest = value.slice(rule.prefix.length);
  const section = (rule.digits ? shapeRegex(rule.digits) : rule.shape ? wholeShapeRegex(rule.shape, rule.field) : sectionRe(rule.field)).exec(rest)?.[0];
  if (!section || rule.except?.includes(section)) return value;
  return rule.prefix + toPlaceholder(rule.name) + (rule.tail ? "" : rest.slice(section.length));
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * As OpenPipeline's replacePattern(f, "'/' ('en' | 'fr') '/'", "/:lang:/") twice (so /en/fr/ gets both),
 * then "'/' (…) EOS" for a value ending in one (checked in Grail).
 */
export function applyAnywhere(rule: AnywhereRule, value: string): string {
  const alt = rule.values.map(escapeRe).join("|"), ph = toPlaceholder(rule.name);
  const mid = new RegExp(`/(?:${alt})/`, "g");
  return value.replace(mid, `/${ph}/`).replace(mid, `/${ph}/`).replace(new RegExp(`/(?:${alt})$`), `/${ph}`);
}
export const applyValueRule = (rule: ValueRule, value: string): string => (rule.kind === "anywhere" ? applyAnywhere(rule, value) : applyPlaceholder(rule, value));

function substitute(f: Fragment, rule: ValueRule): Fragment {
  const one = (v: string) => applyValueRule(rule, v);
  const sub = (v: string | null) => (v === null ? v : one(v));
  switch (rule.field) {
    case "user_action.name":
      return { ...f, name: one(f.name) };
    case "view.name":
    case "page.name": // both are page URLs: one rule covers views, pages and their sources
      return { ...f, view: sub(f.view), viewSources: f.viewSources.map(sub), page: sub(f.page), pageSources: f.pageSources.map(sub) };
    case "url.path":
      return { ...f, paths: f.paths.map(one) };
  }
}

export const splitTarget = (by: SplitField) => `{${by}}`;
export const renderSplit = (rule: Pick<SplitRule, "to" | "by">, value: string) => rule.to.split(splitTarget(rule.by)).join(value);

function split(f: Fragment, rule: SplitRule): Fragment {
  const value = rule.by === "view.name" ? f.view : f.page;
  return f.type === rule.type && f.name === rule.name && value !== null ? { ...f, name: renderSplit(rule, value) } : f;
}

function pathSplit(f: Fragment, rule: PathSplitRule): Fragment {
  const to = f.type === rule.type && f.name === rule.name && f.paths.length === 1 ? rule.names[f.paths[0]] : undefined;
  return to ? { ...f, name: to } : f;
}

const union = <T>(a: readonly T[], b: readonly T[]) => [...new Set([...a, ...b])];
const navKey = (t: Nav) => JSON.stringify([t.source, t.target]);
const unionNavs = (a: readonly Nav[], b: readonly Nav[]) => [...new Map([...a, ...b].map((t) => [navKey(t), t])).values()];
const navsOf = (sources: readonly (string | null)[], target: string | null): Nav[] =>
  (sources.length ? sources : [null]).map((source) => ({ source, target }));

function rename(f: Fragment, rule: RenameRule): Fragment {
  return rule.from.some((s) => s.type === f.type && s.name === f.name) ? { ...f, name: rule.to } : f;
}

function viewRename(f: Fragment, rule: ViewRenameRule): Fragment {
  const to = (v: string | null) => (v !== null && rule.from.includes(v) ? rule.to : v);
  return { ...f, view: to(f.view), viewSources: f.viewSources.map(to), page: to(f.page), pageSources: f.pageSources.map(to) };
}

/** Run one fragment through the enabled rules, stage by stage (STAGE). */
function transform(f: Fragment, rules: readonly Rule[]): Fragment {
  const on = rules.filter((r) => r.enabled);
  const placed0 = on.reduce((acc, r) => (r.kind === "placeholder" || r.kind === "anywhere" ? substitute(acc, r) : acc), f);
  const placed = on.reduce((acc, r) => (r.kind === "viewRename" ? viewRename(acc, r) : acc), placed0);
  const split_ = on.reduce((acc, r) => (r.kind === "split" ? split(acc, r) : r.kind === "pathSplit" ? pathSplit(acc, r) : acc), placed);
  const renamed = on.reduce((acc, r) => (r.kind === "rename" ? rename(acc, r) : acc), split_);
  if (!on.some((r) => r.kind === "trimSlash")) return renamed;
  const t = (x: string | null) => (x === null ? x : trimSlash(x));
  return { ...renamed, view: t(renamed.view), viewSources: renamed.viewSources.map(t), page: t(renamed.page), pageSources: renamed.pageSources.map(t) };
}

/**
 * What each placeholder stands for: ":game:" -> raw value -> views, from view.name before and after each
 * enabled placeholder rule (in order). Sections line up one to one (a rule replaces a section or part of
 * one), so the value is the before-section minus the text both share around the placeholder.
 */
export function placeholderValues(fragments: readonly Fragment[], rules: readonly Rule[]): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  const on = rules.filter((r): r is ValueRule => r.enabled && (r.kind === "placeholder" || r.kind === "anywhere"));
  const split = (v: string, r: ValueRule) => v.split(new RegExp(`([${delimsFor(r.field)}])`));
  for (const f of fragments) {
    let v = f.view;
    if (v === null) continue;
    for (const r of on) {
      const next = applyValueRule(r, v);
      const ph = toPlaceholder(r.name);
      const [a, b] = [split(v, r), split(next, r)];
      // A tail rule drops the rest: its value is everything after the prefix, shown only when it is captured (else it may be personal data).
      if (next !== v && r.kind === "placeholder" && r.tail) {
        if (r.capture) {
          const m = out.get(ph) ?? new Map<string, number>();
          const value = v.slice(v.indexOf(r.prefix) + r.prefix.length);
          m.set(value, (m.get(value) ?? 0) + f.count);
          out.set(ph, m);
        }
      } else if (next !== v && a.length === b.length) {
        a.forEach((x, i) => {
          const y = b[i], at = y.indexOf(ph);
          if (x === y || at < 0) return;
          let s = 0, e = 0;
          while (s < at && x[s] === y[s]) s++;
          while (e < y.length - at - ph.length && e < x.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
          const m = out.get(ph) ?? new Map<string, number>();
          const value = x.slice(s, x.length - e);
          m.set(value, (m.get(value) ?? 0) + f.count);
          out.set(ph, m);
        });
      }
      v = next;
    }
  }
  return out;
}

// --- removing a placeholder that later rules were written with ------------------

const TOKEN = /:[A-Za-z][A-Za-z0-9_]*:/g;
/** The placeholders a rule refers to (written on top of the rules that make them). */
function ruleTokens(rule: Rule): string[] {
  const text = rule.kind === "placeholder" ? rule.prefix : rule.kind === "viewRename" ? rule.from.join("\n") : "";
  return [...new Set(text.match(TOKEN) ?? [])];
}
/** `rule` with `token` written out as each value it stood for: one rule per value (a rename: one `from` per value). */
function expandToken(rule: Rule, token: string, values: readonly string[]): Rule[] {
  const sub = (s: string, v: string) => s.split(token).join(v);
  const each = <T extends Rule>(r: T, text: string, set: (v: string) => T) => (text.includes(token) ? values.map((v, i) => ({ ...set(v), id: i ? newId() : r.id })) : [r]);
  switch (rule.kind) {
    case "placeholder":
      return each(rule, rule.prefix, (v) => ({ ...rule, prefix: sub(rule.prefix, v) }));
    case "viewRename": {
      if (!rule.to.includes(token)) return [{ ...rule, from: [...new Set(rule.from.flatMap((f) => (f.includes(token) ? values.map((v) => sub(f, v)) : [f])))] }];
      if (!rule.from.some((f) => f.includes(token))) return [rule];
      return values.map((v, i) => ({
        ...rule,
        id: i ? newId() : rule.id,
        to: sub(rule.to, v),
        from: [...new Set(rule.from.flatMap((f) => (f.includes(token) ? [sub(f, v)] : i === 0 ? [f] : [])))],
      }));
    }
    default:
      return [rule];
  }
}
/** Placeholders the value rules make (":lang:"), on or off: a rule switched off still owns its placeholder. */
export const madeTokens = (rules: readonly Rule[]): Set<string> =>
  new Set(rules.flatMap((r) => ((r.kind === "placeholder" || r.kind === "anywhere") ? [toPlaceholder(r.name)] : [])));
/** At most this many values are written out; a placeholder that stood for more stays (the rule then matches nothing). */
export const MAX_EXPAND = 50;
/**
 * Rules as they read once the rules making some placeholders are gone (deleted or dismissed): each such
 * placeholder they refer to is written out as the values it stood for (`gone`: token -> values), so
 * …/:lang:/casino/ becomes …/en/casino/ and …/fr/casino/. Placeholders still made by a rule (`made`) stay.
 */
export function resolveTokens(rules: readonly Rule[], made: ReadonlySet<string>, gone: ReadonlyMap<string, readonly string[]>): Rule[] {
  return rules.flatMap((r) =>
    ruleTokens(r)
      .filter((t) => !made.has(t) && (gone.get(t)?.length ?? 0) > 0 && (gone.get(t)?.length ?? 0) <= MAX_EXPAND)
      .reduce<Rule[]>((acc, t) => acc.flatMap((x) => expandToken(x, t, gone.get(t) ?? [])), [r]));
}

/** Fragments after the rules, before folding into rows. */
export const cleanFragments = (fragments: readonly Fragment[], rules: readonly Rule[]): Fragment[] => fragments.map((f) => transform(f, rules));

/** What `rules` do on top of `fragments`: per field, the distinct names they change and the names those become; and the views of those fragments. */
export interface NameChanges { from: Set<string>; into: Set<string> }
export interface Changes { view: NameChanges; page: NameChanges; views: number }
export function viewChanges(fragments: readonly Fragment[], rules: readonly Rule[]): Changes {
  const on = rules.map((r) => ({ ...r, enabled: true }));
  const c: Changes = { view: { from: new Set(), into: new Set() }, page: { from: new Set(), into: new Set() }, views: 0 };
  for (const f of fragments) {
    const out = transform(f, on);
    let changed = false;
    for (const key of ["view", "page"] as const) {
      if (out[key] === f[key]) continue;
      changed = true;
      c[key].from.add(f[key] ?? "");
      c[key].into.add(out[key] ?? "");
    }
    if (changed) c.views += f.count;
  }
  return c;
}

/** Pipeline stage order: what the app applies, and the OpenPipeline processor order. */
export const STAGE: Record<Rule["kind"], number> = { anywhere: 0, placeholder: 0, viewRename: 1, split: 2, pathSplit: 2, rename: 3, trimSlash: 4 };

export interface ValueStat {
  value: string;
  events: number;
  actions: number; // distinct (type, name) seen with it, after all rules
}

/** Distinct view.name / page.name values after the rules, with their events and actions. */
export function fieldStats(fragments: readonly Fragment[], rules: readonly Rule[], field: SplitField): ValueStat[] {
  const stats = new Map<string, { events: number; actions: Set<string> }>();
  for (const out of fragments.map((raw) => transform(raw, rules))) {
    const v = field === "view.name" ? out.view : out.page;
    if (v === null) continue;
    const s = stats.get(v) ?? { events: 0, actions: new Set<string>() };
    s.events += out.count;
    s.actions.add(`${out.type}\u0000${out.name}`);
    stats.set(v, s);
  }
  return [...stats].map(([value, s]) => ({ value, events: s.events, actions: s.actions.size })).sort((a, b) => b.events - a.events);
}

/**
 * Names a new viewRename must list so the names shown in the table (`selected`, after every rule) become `to`:
 * each as it reads right before the rename runs, after placeholders and earlier renames but before trimSlash,
 * which runs last (/Offers/ shown as /Offers).
 */
export function renameSources(fragments: readonly Fragment[], rules: readonly Rule[], field: SplitField, selected: readonly string[], to: string): string[] {
  const before = rules.filter((r) => r.kind !== "trimSlash");
  const key = field === "view.name" ? "view" : "page";
  const out: string[] = [];
  for (const f of fragments) {
    const shown = transform(f, rules)[key];
    if (shown === null || !selected.includes(shown)) continue;
    const raw = transform(f, before)[key];
    if (raw !== null && raw !== to) out.push(raw);
  }
  return [...new Set(out)].sort();
}

/** Apply enabled rules to the query fragments, then fold them into one row per (type, name). */
/** view.name and page.name rules cover both fields (see substitute). */
const pageish = (f: RuleField) => (f === "page.name" ? "view.name" : f);
const sameField = (a: RuleField, b: RuleField) => pageish(a) === pageish(b);

// Not a delimiter of any field and never in a name.
const MORE = "\u0000";
/** `rule` as it reads once placeholder `p` has run first: the values it refers to pass through `p`. */
function through(rule: Rule, p: ValueRule): Rule {
  const sub = (v: string) => applyValueRule(p, v);
  const same = (a: readonly string[], b: readonly string[]) => a.every((v, i) => v === b[i]);
  switch (rule.kind) {
    case "anywhere":
    case "trimSlash":
      return rule;
    case "placeholder": {
      if (!sameField(rule.field, p.field)) return rule;
      // Mid-section prefix (/docs/en for /docs/en123): run p over it with a stand-in for the rest of that section, so p never sees it as ended.
      const mid = rule.prefix !== "" && !delimsFor(rule.field).includes(rule.prefix[rule.prefix.length - 1]);
      const out = mid ? sub(rule.prefix + MORE) : sub(rule.prefix);
      const prefix = mid && out.endsWith(MORE) ? out.slice(0, -MORE.length) : out;
      return prefix === rule.prefix ? rule : { ...rule, prefix };
    }
    case "viewRename": {
      if (!sameField(rule.field, p.field)) return rule;
      const from = [...new Set(rule.from.map(sub))], to = sub(rule.to);
      return to === rule.to && same(from, rule.from) ? rule : { ...rule, from, to };
    }
    case "split":
      return p.field === "user_action.name" && sub(rule.name) !== rule.name ? { ...rule, name: sub(rule.name) } : rule;
    case "rename": {
      if (p.field !== "user_action.name") return rule;
      const from = rule.from.map((s) => ({ ...s, name: sub(s.name) }));
      return same(from.map((s) => s.name), rule.from.map((s) => s.name)) ? rule : { ...rule, from };
    }
    case "pathSplit": {
      const name = p.field === "user_action.name" ? sub(rule.name) : rule.name;
      const names: Record<string, string> = {};
      for (const [path, to] of Object.entries(rule.names)) names[p.field === "url.path" ? sub(path) : path] ??= to;
      return name === rule.name && same(Object.keys(names), Object.keys(rule.names)) ? rule : { ...rule, name, names };
    }
  }
}

const dedupeKey = (r: Rule): string | null =>
  r.kind === "placeholder" ? JSON.stringify([r.kind, pageish(r.field), r.prefix, r.digits, r.shape, r.except, r.tail])
  : r.kind === "anywhere" ? JSON.stringify([r.kind, pageish(r.field), [...r.values].sort()])
  : r.kind === "viewRename" ? JSON.stringify([r.kind, [...r.from].sort(), r.to])
  : r.kind === "trimSlash" ? r.kind
  : null;

/** First of each set of identical rules, switched on if any of them is: accepting a rule that is there but off turns it back on. */
function dedupe(rules: readonly Rule[]): Rule[] {
  const out: Rule[] = [];
  const at = new Map<string, number>();
  for (const r of rules) {
    const key = dedupeKey(r);
    const i = key === null ? undefined : at.get(key);
    if (i === undefined) {
      if (key !== null) at.set(key, out.length);
      out.push(r);
    } else if (r.enabled && !out[i].enabled) out[i] = { ...out[i], enabled: true };
  }
  return out;
}

/**
 * Add a rule. A placeholder also covers the rules before it: their prefixes / names / values are rewritten
 * through it, it moves ahead of the placeholders it rewrote (theirs now contain its :name:), and
 * placeholders that became identical collapse (…/en/casino/ and …/fr/casino/ -> …/:lang:/casino/).
 */
export function addRule(rules: readonly Rule[], added: Rule): Rule[] {
  if (added.kind !== "placeholder" && added.kind !== "anywhere") return dedupe([...rules, added]);
  const out = rules.map((r) => through(r, added));
  // Ahead of placeholders it rewrote, and of those already written with its :name: (accepted before it).
  const first = out.findIndex((r, i) => r.kind === "placeholder" && (r !== rules[i] || (sameField(r.field, added.field) && r.prefix.includes(toPlaceholder(added.name)))));
  out.splice(first < 0 ? out.length : first, 0, added);
  return dedupe(out);
}

/** Rules as if added one by one: older saved lists get the same rewriting. */
export const normalizeRules = (rules: readonly Rule[]): Rule[] => rules.reduce<Rule[]>(addRule, []);

export function applyRules(fragments: readonly Fragment[], rules: readonly Rule[]): CleanRow[] {
  const groups = new Map<string, CleanRow>();
  for (const raw of fragments) {
    const out = transform(raw, rules);
    const key = JSON.stringify([out.type, out.name]);
    const g = groups.get(key) ?? { name: out.name, type: out.type, viewNavs: [], views: [], pageNavs: [], pages: [], paths: [], pathCounts: {}, elements: [], count: 0, sources: [] };
    for (const p of out.paths) g.pathCounts[p] = (g.pathCounts[p] ?? 0) + out.count;
    g.viewNavs = unionNavs(g.viewNavs, navsOf(out.viewSources, out.view));
    g.pageNavs = unionNavs(g.pageNavs, navsOf(out.pageSources, out.page));
    g.paths = union(g.paths, out.paths);
    g.elements = union(g.elements, out.elements);
    g.count += out.count;
    const source = g.sources.find((s) => s.name === raw.name);
    if (source) source.count += out.count;
    else g.sources.push({ name: raw.name, count: out.count });
    groups.set(key, g);
  }
  const result = [...groups.values()];
  for (const g of result) {
    g.sources.sort((a, b) => b.count - a.count);
    g.views = targetsOf(g.viewNavs);
    g.pages = targetsOf(g.pageNavs);
  }
  return result.sort((a, b) => b.count - a.count);
}


// --- persistence boundary -------------------------------------------------

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isStr = (v: unknown): v is string => typeof v === "string";
const isField = (v: unknown): v is RuleField => RULE_FIELDS.some((f) => f === v);

const validCapture = (v: unknown) => v === undefined || (isStr(v) && PLACEHOLDER_NAME.test(v));

function isRule(v: unknown): v is Rule {
  if (!isObj(v) || !isStr(v.id) || typeof v.enabled !== "boolean") return false;
  switch (v.kind) {
    case "anywhere":
      return isField(v.field) && Array.isArray(v.values) && v.values.length > 0 && v.values.every(isStr) && isStr(v.name) && PLACEHOLDER_NAME.test(v.name) && validCapture(v.capture);
    case "placeholder":
      return validCapture(v.capture) && (v.tail === undefined || typeof v.tail === "boolean") && isField(v.field) && isStr(v.prefix) && isStr(v.name) && PLACEHOLDER_NAME.test(v.name) && (v.digits === undefined || (isStr(v.digits) && DIGIT_SHAPE.test(v.digits))) && (v.shape === undefined || (isStr(v.shape) && SECTION.test(v.shape))) && (v.except === undefined || (Array.isArray(v.except) && v.except.every(isStr)));
    case "split":
      return isStr(v.type) && isStr(v.name) && (v.by === "view.name" || v.by === "page.name") && isStr(v.to);
    case "viewRename":
      return (v.field === "view.name" || v.field === "page.name") && Array.isArray(v.from) && v.from.every(isStr) && isStr(v.to);
    case "trimSlash":
      return true;
    case "pathSplit":
      return isStr(v.type) && isStr(v.name) && isObj(v.names) && Object.values(v.names).every(isStr);
    case "rename":
      return Array.isArray(v.from) && v.from.every((f) => isObj(f) && isStr(f.type) && isStr(f.name)) && isStr(v.to);
    default:
      return false;
  }
}

/** Parse stored rules JSON; malformed entries (including the pre-DPL regex rules) are dropped, never thrown. */
export function parseRules(json: string): Rule[] {
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? v.filter(isRule) : [];
  } catch {
    return [];
  }
}

/** App-state key per frontend: readable slug plus a hash so different names never collide. */
export function rulesStorageKey(frontend: string): string {
  let h = 5381;
  for (const ch of frontend) h = ((h * 33) ^ (ch.codePointAt(0) ?? 0)) >>> 0;
  const slug = frontend.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  return `rules-${slug}-${h.toString(16)}`;
}
