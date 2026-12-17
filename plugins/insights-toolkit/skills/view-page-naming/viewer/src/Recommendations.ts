import { applyValueRule, cleanFragments, newId, trimSlash, PLACEHOLDER_NAME, viewChanges, type CleanRow, type Rule } from "../../lib/rules";
import type { Fragment } from "../../lib/records";
import type { ClaudeRec } from "./data";
import { captureInput, effect, ruleResult } from "./RulesTable";
import { fieldValues, ruleLabel } from "../../lib/shape";
import { placeholderRules, type PlaceholderRec, type TrimRec } from "../../lib/recommend";
import { h, ICON, local, memo } from "./dom";
import { button, chip, code, iconButton, input, lines, panel, table, tabs, type Column } from "./ui";

/** One open recommendation: Claude's, or a built-in one. */
export type Item = { id: string; claude: ClaudeRec } | { id: string; ph: PlaceholderRec } | { id: string; trim: TrimRec };

/** The open (not accepted or dismissed) recommendations, a tab per kind, no two changing the same views. */
export interface OpenRecs {
  placeholders: Item[];
  merges: Item[];
  open: number;
}

/** Claude's suggestions use the tab of their strongest rule. */
export const claudeTab = (r: ClaudeRec): keyof Omit<OpenRecs, "open"> =>
  r.rules.some((x) => x.kind === "viewRename") ? "merges" : "placeholders";

/** The rules an item adds as is (built-ins with their suggested names). */
export function itemRules(item: Item, name?: string): Rule[] {
  if ("claude" in item) return item.claude.rules;
  if ("ph" in item) return placeholderRules(item.ph, name ?? item.ph.rule.name);
  return [{ id: newId(), enabled: true, kind: "trimSlash" }];
}

/** Claude's rules applied in order to one value. */
export const applyRecRules = (rules: readonly Rule[], v: string): string =>
  rules.reduce((acc, r) => (r.kind === "placeholder" || r.kind === "anywhere" ? applyValueRule(r, acc) : r.kind === "viewRename" && r.from.includes(acc) ? r.to : acc), v);

interface RecommendationsProps {
  recs: OpenRecs;
  rows: readonly CleanRow[]; // cleaned, for the details of each recommendation
  fragments: readonly Fragment[]; // cleaned, with URL parameters, for split details and effects
  onAccept: (rules: Rule[]) => void;
  onDismiss: (id: string) => void;
  onDismissAll: () => void;
}

const n = (x: number) => x.toLocaleString();

// What each one does to the cleaned views: names it changes -> names they become, and their views.
const effectsM = memo((recs: OpenRecs, fragments: readonly Fragment[]) => {
  const m = new Map<string, ReturnType<typeof viewChanges>>();
  // Claude's suggestions build on each other (:genre: before :genre:/:rating:): each is counted on top of the open ones above it.
  let base = fragments;
  for (const item of [...recs.placeholders, ...recs.merges]) {
    m.set(item.id, viewChanges("claude" in item ? base : fragments, itemRules(item)));
    if ("claude" in item) base = cleanFragments(base, item.claude.rules);
  }
  return m;
});

export function recommendations({ recs, rows, fragments, onAccept, onDismiss, onDismissAll }: RecommendationsProps): HTMLElement {
  const [names, setNames] = local<Record<string, string>>("rec:names", () => ({}));
  const nameOf = (id: string, fallback: string) => names[id] ?? fallback;
  // Capture edits before accepting: id -> property name ("" = none); unset = as suggested. Read on Accept, so saved without a re-render.
  const [captures] = local<Record<string, string>>("rec:captures", () => ({}));
  const valueRule = (item: Item) => ("claude" in item ? item.claude.rules.find((r) => r.kind === "placeholder" || r.kind === "anywhere") : "ph" in item ? item.ph.rule : undefined);
  const captureOf = (item: Item) => { const r = valueRule(item); return captures[item.id] ?? (r && "capture" in r ? (r.capture ?? "") : ""); };
  const withCapture = (item: Item, rules: Rule[]): Rule[] => {
    if (!(item.id in captures)) return rules;
    const capture = captures[item.id] || undefined;
    return rules.map((r) => (r.kind === "placeholder" || r.kind === "anywhere" ? { ...r, capture } : r));
  };
  const effects = effectsM(recs, fragments);

  const accept = (item: Item) => {
    if ("claude" in item) {
      onAccept(withCapture(item, item.claude.rules.map((x) => ({ ...x, id: newId() }))));
      onDismiss(item.id);
    } else if ("ph" in item) onAccept(withCapture(item, itemRules(item, nameOf(item.id, item.ph.rule.name))));
    else onAccept(itemRules(item));
  };
  const valid = (item: Item) => ("ph" in item ? PLACEHOLDER_NAME.test(nameOf(item.id, item.ph.rule.name)) : true);

  const columns: Column<Item>[] = [
    {
      id: "what",
      header: "Suggestion",
      cell: (item) => {
        if ("claude" in item) return h("strong", null, item.claude.title);
        if ("ph" in item) {
          const name = nameOf(item.id, item.ph.rule.name);
          return h("span", { class: "row-title" }, code(ruleLabel(item.ph.rule, PLACEHOLDER_NAME.test(name) ? name : "…")), chip("Built-in"));
        }
        return h("span", { class: "row-title" }, h("strong", null, "Remove trailing slashes from every view and page name"), chip("Built-in"));
      },
    },
    {
      id: "change",
      header: "Rules",
      width: "30%",
      cell: (item) => {
        if ("claude" in item) return lines(item.claude.rules.flatMap((r) => ruleResult({ ...r, capture: undefined } as Rule)), true);
        if ("ph" in item) {
          const v = nameOf(item.id, item.ph.rule.name);
          return h("label", { class: "stack-xs" }, h("span", { class: "muted" }, "Placeholder name"),
            input({ small: true, label: "Placeholder name", value: v, invalid: !PLACEHOLDER_NAME.test(v), k: `rec-name:${item.id}`, onInput: (x) => setNames((p) => ({ ...p, [item.id]: x })) }));
        }
        return lines(item.trim.examples.slice(0, 3).map((v) => `${v} → ${trimSlash(v)}`), true);
      },
    },
    {
      id: "capture",
      header: "Event property",
      width: "230px",
      cell: (item) => (valueRule(item) ? captureInput(captureOf(item), (c) => { captures[item.id] = c ?? ""; }, `rec-cap:${item.id}`) : null),
    },
    {
      id: "effect",
      header: "Names changed",
      align: "right",
      width: "220px",
      sort: (item) => { const e = effects.get(item.id); return e ? e.view.from.size - e.view.into.size : 0; },
      cell: (item) => effect(effects.get(item.id)),
    },
    {
      id: "act",
      header: "",
      width: "150px",
      cell: (item) => h("div", { class: "cell-actions" },
        button("Accept", () => accept(item), { variant: "primary", disabled: !valid(item) }),
        iconButton(ICON.x, "Dismiss recommendation", () => onDismiss(item.id))),
    },
  ];
  const why = (item: Item): string => {
    if ("claude" in item) return item.claude.why;
    if ("ph" in item) {
      const r = item.ph;
      const ex = r.examples.map((e) => (e.length > 14 ? `${e.slice(0, 12)}…` : e)).join(", ");
      return `Built-in: ${r.rule.kind === "anywhere" ? "language or country codes" : "IDs at this position"}${r.rule.field === "page.name" ? " (page.name)" : ""}, e.g. ${ex}${r.variants > r.examples.length ? " …" : ""}.`;
    }
    return `Built-in: ${n(item.trim.names)} view and page names end in "/". Best practice is no trailing slash, and /offers and /offers/ are the same page, so this one rule takes it off every name (the root "/" stays). It runs after every other rule.`;
  };
  const detail = (item: Item) => h("div", { class: "stack-sm expanded-body" },
    h("p", { class: "muted" }, why(item)),
    "claude" in item ? claudeDetail(item.claude, rows)
    : "ph" in item ? placeholderDetail(item.ph, rows)
    : h("div", { class: "detail-grid" }, lines(item.trim.examples.map((v) => `${v} → ${trimSlash(v)}`), true)));
  const list = (key: string, items: Item[]) => table({ key: `recs:${key}`, columns, rows: items, rowKey: (r) => r.id, expand: detail, empty: "None" });

  return panel("Recommendations", recs.open > 0 ? button("Dismiss all", onDismissAll) : null,
    h("p", { class: "hint" }, recs.open
      ? `${recs.open} to review. Expand a row for what it changes, then accept or dismiss it. Next opens once all are done.`
      : "All reviewed. Continue with Next."),
    recs.open > 0 && tabs("recs", [
      ...(recs.placeholders.length ? [{ id: "p", title: `Placeholders (${recs.placeholders.length})`, content: () => list("p", recs.placeholders) }] : []),
      ...(recs.merges.length ? [{ id: "m", title: `Merge (${recs.merges.length})`, content: () => list("m", recs.merges) }] : []),
    ]));
}

// --- details (expanded rows) ----------------------------------------------

const MAX = 8;
const more = (count: number) => (count > MAX ? h("p", { class: "note" }, `…and ${(count - MAX).toLocaleString()} more`) : null);

/** Value → after, one row each. */
const beforeAfter = (values: readonly string[], after: (v: string) => string) =>
  h("table", { class: "mini" }, h("tbody", null, values.slice(0, MAX).map((v) => h("tr", null, h("td", null, code(v)), h("td", { class: "arrow" }, "→"), h("td", null, code(after(v)))))));

/** What the changed values become, one row per resulting name: a rule meant to make one name shows its leftovers here. */
function results(changed: readonly string[], after: (v: string) => string): HTMLElement | null {
  const by = new Map<string, { names: number; example: string }>();
  for (const v of changed) {
    const k = after(v);
    const e = by.get(k) ?? { names: 0, example: v };
    e.names++;
    by.set(k, e);
  }
  if (by.size < 2) return null;
  const list = [...by].sort((a, b) => b[1].names - a[1].names);
  return h("div", null,
    h("div", { class: "field-label" }, `Becomes ${list.length.toLocaleString()} names`),
    h("table", { class: "mini" }, h("tbody", null, list.slice(0, MAX).map(([k, e]) => h("tr", null,
      h("td", null, code(k)),
      h("td", { class: "num" }, `${e.names.toLocaleString()} name${e.names === 1 ? "" : "s"}`),
      h("td", { class: "muted" }, e.names === 1 ? ["from ", code(e.example)] : null))))),
    more(list.length));
}

/** The values Claude's rules change, before -> after (all of the suggestion's rules, in order). */
function claudeDetail(rec: ClaudeRec, rows: readonly CleanRow[]): HTMLElement {
  const fields = [...new Set(rec.rules.flatMap((r) => ("field" in r ? [r.field] : [])))];
  const values = [...new Set(rows.flatMap((r) => fields.flatMap((f) => fieldValues(r, f))))];
  const after = (v: string) => applyRecRules(rec.rules, v);
  const changed = values.filter((v) => after(v) !== v).sort();
  const kept = values.filter((v) => after(v) === v && rec.rules.some((r) => r.kind === "placeholder" && r.except?.length && v.startsWith(r.prefix)));
  return h("div", { class: "detail-grid" },
    results(changed, after),
    h("div", null, h("div", { class: "field-label" }, `Values (${changed.length.toLocaleString()}) → after`), beforeAfter(changed, after), more(changed.length)),
    kept.length > 0 && h("div", null, h("div", { class: "field-label" }, `Kept as is (${kept.length.toLocaleString()})`), lines(kept.slice(0, MAX), true)));
}

function placeholderDetail(rec: PlaceholderRec, rows: readonly CleanRow[]): HTMLElement {
  const after = (v: string) => applyValueRule(rec.rule, v);
  const values = [...new Set(rows.flatMap((r) => fieldValues(r, rec.rule.field)).filter((v) => after(v) !== v))];
  return h("div", { class: "detail-grid" },
    results(values, after),
    h("div", null, h("div", { class: "field-label" }, `Values (${values.length.toLocaleString()}) → after`), beforeAfter(values, after), more(values.length)));
}
