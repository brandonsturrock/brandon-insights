import { cleanFragments, PLACEHOLDER_NAME, STAGE, toPlaceholder, viewChanges, type Changes, type Rule } from "../../lib/rules";
import type { Fragment } from "../../lib/records";
import { toOpenPipeline } from "../../lib/openpipeline";
import { h, ICON, memo, type Child } from "./dom";
import { chip, iconButton, input, lines, panel, table, toggleSwitch, type Column } from "./ui";

const KIND: Record<Rule["kind"], { label: string; tone: "accent" | "success" | "warning" }> = {
  anywhere: { label: "Placeholder", tone: "accent" },
  placeholder: { label: "Placeholder", tone: "accent" },
  viewRename: { label: "Rename / merge", tone: "success" },
  trimSlash: { label: "Trailing slash", tone: "success" },
  split: { label: "Split", tone: "warning" },
  pathSplit: { label: "Split by path", tone: "warning" },
  rename: { label: "Rename", tone: "success" },
};

const fieldLabel = (f: string) => (f === "view.name" || f === "page.name" ? "view.name + page.name" : f);

export function ruleTarget(rule: Rule): string[] {
  switch (rule.kind) {
    case "anywhere":
      return [`${fieldLabel(rule.field)}, anywhere`];
    case "placeholder":
      return [fieldLabel(rule.field)];
    case "viewRename":
      return [`${fieldLabel(rule.field)}:`, ...rule.from];
    case "trimSlash":
      return ["view.name + page.name, every value"];
    case "split":
    case "pathSplit":
      return [rule.name];
    case "rename":
      return rule.from.map((s) => s.name);
  }
}

const captured = (name?: string) => (name ? [`+ event_properties.${name}`] : []);

export function ruleResult(rule: Rule): string[] {
  switch (rule.kind) {
    case "anywhere":
      return [`${rule.values.map((v) => `/${v}/`).join(" ")} → /${toPlaceholder(rule.name)}/`, ...captured(rule.capture)];
    case "placeholder":
      return [`${rule.prefix}${toPlaceholder(rule.name)}${rule.tail ? "  (rest of the value dropped)" : ""}`, ...(rule.except?.length ? [`except ${rule.except.join(", ")}`] : []), ...captured(rule.capture)];
    case "trimSlash":
      return ["/offers/ → /offers", "(the root / stays)"];
    case "pathSplit":
      return Object.entries(rule.names).map(([path, to]) => `${path} → ${to}`);
    case "split":
    case "rename":
    case "viewRename":
      return [rule.to];
  }
}

/** Distinct view and page names a rule changes -> the names they become, and the views involved. */
export function effect(c?: Changes): HTMLElement {
  if (!c || (!c.view.from.size && !c.page.from.size)) return h("span", { class: "muted" }, "no change");
  const line = (label: string, x: Changes["view"]) => (x.from.size ? h("div", null, `${label} ${x.from.size.toLocaleString()} → ${x.into.size.toLocaleString()}`) : null);
  return h("span", { title: "Distinct view.name and page.name values it changes → the names they become; and the view events (page loads and route changes) carrying those names" },
    line("view.name", c.view), line("page.name", c.page), h("span", { class: "muted" }, `${c.views.toLocaleString()} view events affected`));
}

/** event_properties.<name>, saved on blur / Enter when valid; empty removes it. Typing doesn't re-render. */
export function captureInput(value: string, onSave: (capture: string | undefined) => void, k: string): HTMLElement {
  const ok = (t: string) => t === "" || PLACEHOLDER_NAME.test(t);
  const el = input({ small: true, label: "Event property name", placeholder: "none", value, k });
  const save = () => {
    const t = el.value.trim();
    if (ok(t) && t !== value) onSave(t || undefined);
  };
  el.addEventListener("input", () => el.classList.toggle("invalid", !ok(el.value.trim())));
  el.addEventListener("blur", save);
  el.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
  return h("label", { class: "capture" }, h("span", { class: "muted" }, "event_properties."), el);
}

/** The app's stage order (placeholders, renames, splits) is the OpenPipeline processor order too. */
const pipelineOrder = (rules: readonly Rule[]) => [...rules].sort((a, b) => STAGE[a.kind] - STAGE[b.kind]);

// Each enabled rule on top of the ones before it: names it changes -> names they become.
const effectsM = memo((rules: readonly Rule[], fragments: readonly Fragment[]) => {
  const m = new Map<string, Changes>();
  let cur = fragments;
  for (const r of pipelineOrder(rules)) {
    if (!r.enabled) continue;
    m.set(r.id, viewChanges(cur, [r]));
    cur = cleanFragments(cur, [r]);
  }
  return m;
});

interface RulesTableProps {
  frontend: string;
  rules: readonly Rule[];
  fragments: readonly Fragment[]; // raw, for what each rule changes
  onChange: (rules: Rule[]) => void;
  actions?: Child;
}

export function rulesTable({ frontend, rules, fragments, onChange, actions }: RulesTableProps): HTMLElement {
  const ordered = pipelineOrder(rules);
  const effects = effectsM(rules, fragments);
  const set = (id: string, enabled: boolean) => onChange(rules.map((r) => (r.id === id ? { ...r, enabled } : r)));
  const columns: Column<Rule>[] = [
    { id: "order", header: "#", cell: (r) => ordered.indexOf(r) + 1, align: "right", width: "48px" },
    { id: "kind", header: "Kind", cell: (r) => chip(KIND[r.kind].label, KIND[r.kind].tone), width: "130px" },
    { id: "target", header: "Applies to", cell: (r) => lines(ruleTarget(r)) },
    { id: "result", header: "Result", cell: (r) => lines(ruleResult(r), true) },
    { id: "effect", header: "Names changed", align: "right", width: "220px", cell: (r) => (r.enabled ? effect(effects.get(r.id)) : h("span", { class: "muted" }, "off")) },
    {
      id: "capture",
      header: "Capture as event property",
      width: "230px",
      cell: (r) => (r.kind === "placeholder" || r.kind === "anywhere" ? captureInput(r.capture ?? "", (capture) => onChange(rules.map((x) => (x.id === r.id ? { ...x, capture } : x))), `rule-cap:${r.id}`) : null),
    },
    { id: "on", header: "On", width: "60px", cell: (r) => toggleSwitch(r.enabled, "Enabled", (on) => set(r.id, on)) },
    { id: "delete", header: "", width: "56px", cell: (r) => iconButton(ICON.trash, "Delete rule", () => onChange(rules.filter((x) => x.id !== r.id))) },
  ];

  return panel(`Rules (${rules.length})`, actions,
    h("p", { class: "hint" }, "In OpenPipeline processor order. Expand a rule for its matching condition and processor."),
    table({
      key: "rules",
      columns,
      rows: ordered,
      rowKey: (r) => r.id,
      empty: "No rules yet. Accept a recommendation, or click a section of a view below.",
      expand: (r) => h("div", { class: "processors expanded-body" },
        toOpenPipeline(r, frontend).map((op, i, all) => h("div", null,
          h("div", { class: "field-label" }, all.length > 1 ? `Processor ${i + 1} of ${all.length}: matching condition` : "Matching condition"),
          h("pre", { class: "snippet" }, op.matcher),
          h("div", { class: "field-label" }, "Processor definition"),
          h("pre", { class: "snippet" }, op.processor)))),
    }));
}
