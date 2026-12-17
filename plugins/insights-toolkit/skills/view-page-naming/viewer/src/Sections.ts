// A value's sections as buttons, and the placeholder draft for a clicked section (views step editors).
import { applyPlaceholder, delimsFor, sectionShape, similarShape, PLACEHOLDER_NAME, toPlaceholder, type PlaceholderRule, type RuleField } from "../../lib/rules";
import { defaultName, sectionRule, shapeLabel, tokenize, tokenizeWhole, type Token } from "../../lib/shape";
import { h, type Child } from "./dom";
import { code, ph, segmented, stat, textField } from "./ui";

/** A clicked section: `label` is the field as shown (e.g. view.source.name), `field` the rule field it maps to. */
export interface Edit {
  field: RuleField;
  label: string;
  value: string;
  tokens: Token[];
  index: number; // into tokens = tokenizeWhole(value)
}

/**
 * The value with each section (text between delimiters) clickable as a whole; delimiters stay plain.
 * An ID inside a section (lotto-649.html) is picked in the editor's Match options.
 */
export function sections(field: RuleField, label: string, value: string, edit: Edit | null, onSection: (edit: Edit) => void): HTMLElement {
  const tokens = tokenizeWhole(value, field);
  const here = edit?.label === label && edit.value === value;
  return h("span", { class: "sections" }, tokens.map((t, i) => {
    if (t.kind === "delim") return h("span", { class: "delim" }, t.text);
    const on = here && edit.index === i;
    return h("button", { type: "button", class: `section${on ? " selected" : ""}`, "aria-pressed": String(on), onclick: () => onSection({ field, label, value, tokens, index: i }) }, ph(t.text));
  }));
}

type Match = "exact" | "similar" | "id" | "any";
type Stat = { value: string; events: number };
type Caught = { values: number; sections: { section: string; events: number }[] };

/** The sections a rule replaces in `values`, busiest first: rule.prefix + section + rest -> section. */
function replaced(rule: PlaceholderRule, values: readonly Stat[]): { section: string; events: number }[] {
  const out = new Map<string, number>();
  const len = rule.prefix.length + toPlaceholder(rule.name).length;
  for (const { value, events } of values) {
    const after = applyPlaceholder(rule, value);
    if (after === value) continue;
    const section = value.slice(rule.prefix.length, value.length - (after.length - len));
    out.set(section, (out.get(section) ?? 0) + events);
  }
  return [...out].map(([section, n]) => ({ section, events: n })).sort((a, b) => b.events - a.events);
}

/** The placeholder being written for a clicked section; lives in the modal state while the editor is open. */
export interface Draft {
  name: string;
  capture: string;
  excluded: ReadonlySet<string>; // sections the user clicked to leave out: the rule's except
  match: Match;
  all: boolean; // the selected option lists all its sections
  fine: Token[];
  idAt: number;
  modes: Match[];
  caught: ReadonlyMap<Match, Caught>; // what each option replaces doesn't depend on the name
}

function make(edit: Edit, d: Pick<Draft, "fine" | "idAt">, m: Match, name: string): PlaceholderRule {
  const text = edit.tokens[edit.index].text;
  return m === "id" ? sectionRule(d.fine, d.idAt, name, edit.field)
    : sectionRule(edit.tokens, edit.index, name, edit.field, m === "exact" ? sectionShape(text) : m === "similar" ? similarShape(text) : undefined);
}

/**
 * Match: the whole section with the exact shape (en -> [a-z]{2}: fr, not common), a similar one
 * (extravaganza-wilds.html -> [A-Za-z0-9_-]+.[a-z]{4}), only the ID inside it (lotto-649.html -> lotto-:id:.html), or any
 * value. Each option shows the values it changes and the sections it would replace. Starts on Exact when that already
 * covers more than the clicked value, else Similar. Capture keeps the replaced section as event_properties.<capture>.
 */
export function newDraft(edit: Edit, values: readonly Stat[]): Draft {
  const text = edit.tokens[edit.index].text;
  const fine = tokenize(edit.value, edit.field);
  const idAt = fine.findIndex((t) => t.digits && t.section === edit.index);
  const modes: Match[] = ["exact", ...(similarShape(text) !== sectionShape(text) ? ["similar" as const] : []), ...(idAt >= 0 ? ["id" as const] : []), "any"];
  const caught = new Map(modes.map((m): [Match, Caught] => {
    const r = make(edit, { fine, idAt }, m, "id");
    return [m, { values: values.filter((v) => applyPlaceholder(r, v.value) !== v.value).length, sections: replaced(r, values) }];
  }));
  const hits = (m: Match) => caught.get(m)?.values ?? 0;
  return { name: defaultName(edit.tokens, edit.index), capture: "", excluded: new Set(), match: hits("exact") > 1 || !modes.includes("similar") ? "exact" : "similar", all: false, fine, idAt, modes, caught };
}

const LABEL: Record<Match, string> = { exact: "Exact shape", similar: "Similar", id: "ID only", any: "Any value" };

export function draftView(edit: Edit, d: Draft, set: (patch: Partial<Draft>) => void): { ok: boolean; rule: PlaceholderRule; fields: Child; note?: string } {
  const named = PLACEHOLDER_NAME.test(d.name);
  const ok = named && (d.capture === "" || PLACEHOLDER_NAME.test(d.capture));
  const text = edit.tokens[edit.index].text;
  const rule: PlaceholderRule = {
    ...make(edit, d, d.match, named ? d.name : "id"),
    ...(d.capture && PLACEHOLDER_NAME.test(d.capture) ? { capture: d.capture } : {}),
    ...(d.excluded.size ? { except: [...d.excluded].sort() } : {}),
  };
  const [tokens, at] = d.match === "id" ? [d.fine, d.idAt] : [edit.tokens, edit.index];
  const result = tokens.map((t, i) => (i === at ? toPlaceholder(named ? d.name : "…") : t.text)).join("");
  const pattern = d.match === "id" ? d.fine[d.idAt].text : d.match === "any" ? `[^${delimsFor(edit.field)}]+` : shapeLabel(d.match === "exact" ? sectionShape(text) : similarShape(text));
  const fields = [
    textField({ label: "Name", value: d.name, onInput: (name) => set({ name }), k: "draft-name", autofocus: true, invalid: !named }),
    segmented("Match", d.match, d.modes.map((m) => ({ value: m, label: `${LABEL[m]} · ${(d.caught.get(m)?.values ?? 0).toLocaleString()}` })), (match) => set({ match })),
    stat("Section pattern", code(pattern)),
    stat("Result", code(result)),
    textField({ label: "Capture as event_properties. (optional)", value: d.capture, onInput: (capture) => set({ capture }), placeholder: "none (e.g. language)", k: "draft-capture" }),
    matchExamples(d, set),
  ];
  return { ok, rule, fields, note: ok ? undefined : "Name and capture: letters, digits and _, starting with a letter." };
}

const SHOWN = 10;
const SHOWN_ALL = 500;

/**
 * Per match option, the sections it would replace (busiest first): what Similar or Any adds over Exact.
 * On the selected option, click a section to leave it out of the rule (except); "more" lists them all.
 */
function matchExamples(d: Draft, set: (patch: Partial<Draft>) => void): HTMLElement {
  const toggle = (section: string) => set({ excluded: d.excluded.has(section) ? new Set([...d.excluded].filter((x) => x !== section)) : new Set([...d.excluded, section]) });
  return h("div", { class: "match-examples" },
    h("p", { class: "note" }, h("code", { class: "added" }, "Yellow"), ` = caught only by that option, not by the stricter ones above it. Click a value of the selected option to leave it out of the rule${d.excluded.size ? ` · ${d.excluded.size.toLocaleString()} left out` : ""}.`),
    d.modes.map((m) => {
      const found = d.caught.get(m)?.sections ?? [];
      const on = m === d.match;
      const shown = on && d.all ? SHOWN_ALL : SHOWN;
      const before = new Set(d.modes.slice(0, d.modes.indexOf(m)).filter((x) => x !== "id").flatMap((x) => d.caught.get(x)?.sections.map((s) => s.section) ?? []));
      return h("div", { role: "button", tabindex: "0", class: `match-row${on ? " on" : ""}`, onclick: () => set({ match: m }), onkeydown: (e: KeyboardEvent) => { if (e.key === "Enter") set({ match: m }); } },
        h("span", { class: "match-label" }, LABEL[m], " ", h("span", { class: "muted" }, `· ${found.length.toLocaleString()} sections`)),
        h("span", { class: "match-sections" },
          found.slice(0, shown).map((s) => {
            const out = on && d.excluded.has(s.section);
            const cls = [m !== "id" && before.size && !before.has(s.section) ? "added" : "", out ? "excluded" : "", on ? "pickable" : ""].filter(Boolean).join(" ");
            return h("code", { class: cls || undefined, title: `${s.events.toLocaleString()} views${on ? (out ? " · click to include again" : " · click to leave out") : ""}`,
              onclick: on ? (e: MouseEvent) => { e.stopPropagation(); toggle(s.section); } : undefined }, s.section);
          }),
          found.length > shown && (on
            ? h("button", { type: "button", class: "link-button", onclick: (e: MouseEvent) => { e.stopPropagation(); set({ all: true }); } }, `+ ${(found.length - shown).toLocaleString()} more`)
            : h("span", { class: "muted" }, `+ ${(found.length - shown).toLocaleString()} more`))));
    }));
}
