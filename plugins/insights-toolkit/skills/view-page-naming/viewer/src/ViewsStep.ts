import { fieldStats, newId, applyPlaceholder, renameSources, type Rule, type SplitField } from "../../lib/rules";
import type { Fragment } from "../../lib/records";
import { draftView, newDraft, sections, type Draft, type Edit } from "./Sections";
import { h, local, memo } from "./dom";
import { button, code, editorBar, lines, modal, panel, ph, stat, table, tabs, textField, type Column } from "./ui";

/** One page, with its top folder (/offers/…) and that folder's place in the list. */
interface Row { value: string; events: number; folder: string; first: boolean; pages: number; total: number }
type Stat = { value: string; events: number };
/** "/offers/packages-info/" -> "/offers"; "/" and values without a leading folder are their own folder. */
const folderOf = (v: string) => /^\/[^/]+/.exec(v)?.[0] ?? v;
/** Pages of one folder next to each other, folders by their total views, pages by their views. */
function groupByFolder(stats: readonly Stat[]): Row[] {
  const groups = new Map<string, Stat[]>();
  for (const s of stats) groups.set(folderOf(s.value), [...(groups.get(folderOf(s.value)) ?? []), s]);
  return [...groups]
    .map(([folder, pages]) => ({ folder, pages: [...pages].sort((a, b) => b.events - a.events), total: pages.reduce((n, p) => n + p.events, 0) }))
    .sort((a, b) => b.total - a.total)
    .flatMap((g) => g.pages.map((p, i): Row => ({ ...p, folder: g.folder, first: i === 0, pages: g.pages.length, total: g.total })));
}

type Open = { kind: "section"; edit: Edit; draft: Draft } | { kind: "rename"; selected: string[]; to: string };
interface FieldState { text: string; selected: ReadonlySet<string>; open: Open | null }

const FIELDS = ["view.name", "page.name"] as const;
const fieldMemos = (f: SplitField) => ({
  stats: memo((fragments: readonly Fragment[], rules: readonly Rule[]) => fieldStats(fragments, rules, f)),
  grouped: memo((stats: readonly Stat[], q: string) => groupByFolder(stats.filter((s) => !q || s.value.toLowerCase().includes(q)))),
});
const memos: Record<SplitField, ReturnType<typeof fieldMemos>> = { "view.name": fieldMemos("view.name"), "page.name": fieldMemos("page.name") };

interface ViewsStepProps {
  fragments: readonly Fragment[];
  rules: readonly Rule[];
  onAdd: (rule: Rule) => void;
}

/** Every view.name and page.name after the rules. Click a section for a placeholder, or select values and give them one name. */
export function viewsStep(props: ViewsStepProps): HTMLElement {
  return panel("Views and pages", null,
    h("p", { class: "hint" }, "Click a section of a value to make it a placeholder, or select values that are the same page and give them one name."),
    tabs("views", FIELDS.map((f) => ({ id: f, title: f, content: () => fieldTable(f, props) }))));
}

function fieldTable(field: SplitField, { fragments, rules, onAdd }: ViewsStepProps): HTMLElement {
  const [st, set] = local<FieldState>(`views:${field}`, () => ({ text: "", selected: new Set(), open: null }));
  const patch = (p: Partial<FieldState>) => set((s) => ({ ...s, ...p }));
  const stats = memos[field].stats(fragments, rules);
  const values = stats.map((s) => s.value);
  // Visually grouped: a folder's pages together, the folder named (with its total) on its first row.
  const grouped = memos[field].grouped(stats, st.text.trim().toLowerCase());
  const edit = st.open?.kind === "section" ? st.open.edit : null;
  const close = () => patch({ open: null });

  const columns: Column<Row>[] = [
    {
      id: "folder",
      header: "Folder",
      width: "230px",
      cell: (r) => (r.first ? h("div", { class: "stack-xs" }, h("strong", null, ph(r.folder)), r.pages > 1 && h("span", { class: "muted" }, `${r.pages.toLocaleString()} names · ${r.total.toLocaleString()} views`)) : null),
    },
    { id: "value", header: field, cell: (r) => sections(field, field, r.value, edit, (e) => patch({ open: { kind: "section", edit: e, draft: newDraft(e, stats) } })), sort: (r) => r.value },
    { id: "views", header: "Views", cell: (r) => r.events.toLocaleString(), sort: (r) => r.events, align: "right", width: "110px" },
  ];

  const open = st.open;
  return h("div", { class: "stack" },
    h("div", { class: "row toolbar" },
      textField({ label: "Filter", value: st.text, onInput: (text) => patch({ text }), placeholder: `${field} contains`, grow: true, k: `filter:${field}` }),
      stat(`Distinct ${field}`, stats.length.toLocaleString())),
    open?.kind === "section" && sectionEditor(open.edit, open.draft, values, (d) => patch({ open: { ...open, draft: { ...open.draft, ...d } } }), (r) => { onAdd(r); close(); }, close),
    open?.kind === "rename" && renameModal(field, fragments, rules, open, stats, (to) => patch({ open: { ...open, to } }), (r) => { onAdd(r); patch({ open: null, selected: new Set() }); }, close),
    table({
      key: `views:${field}`,
      columns,
      rows: grouped,
      rowKey: (r) => r.value,
      selection: { selected: st.selected, onChange: (selected) => patch({ selected }) },
      selectedActions: (keys) => {
        const top = stats.find((s) => keys.includes(s.value))?.value ?? keys[0];
        return button(keys.length > 1 ? `Give ${keys.length} one name…` : "Rename…", () => patch({ open: { kind: "rename", selected: keys, to: top } }), { variant: "primary" });
      },
      pageSize: 50,
      empty: `No ${field} values match`,
    }));
}

function sectionEditor(edit: Edit, d: Draft, values: readonly string[], setDraft: (p: Partial<Draft>) => void, onSave: (r: Rule) => void, onCancel: () => void): HTMLElement {
  const { ok, rule, fields, note } = draftView(edit, d, setDraft);
  const after = new Set(values.map((v) => applyPlaceholder(rule, v))).size;
  const hit = values.filter((v) => applyPlaceholder(rule, v) !== v).length;
  return modal({ title: `Placeholder for “${edit.tokens[edit.index].text}” in ${edit.field}`, onClose: onCancel,
    footer: [button("Cancel", onCancel), button("Save placeholder", () => onSave(rule), { variant: "primary", disabled: !ok })] },
  h("div", { class: "stack-sm" },
    code(edit.value),
    editorBar(note, fields, stat(`Distinct ${edit.field}`, `${values.length.toLocaleString()} → ${after.toLocaleString()}`), stat("Values changed", hit.toLocaleString()))));
}

function renameModal(field: SplitField, fragments: readonly Fragment[], rules: readonly Rule[], o: { selected: string[]; to: string }, stats: readonly Stat[], setTo: (to: string) => void, onSave: (r: Rule) => void, onCancel: () => void): HTMLElement {
  const { selected } = o;
  const to = o.to.trim();
  const events = stats.filter((s) => selected.includes(s.value)).reduce((n, s) => n + s.events, 0);
  const from = selected.filter((v) => v !== to);
  const save = () => {
    const src = renameSources(fragments, rules, field, selected, to);
    if (src.length) onSave({ id: newId(), enabled: true, kind: "viewRename", field, from: src, to });
  };
  return modal({ title: selected.length > 1 ? `Give ${selected.length} ${field} values one name` : `Rename this ${field}`, onClose: onCancel, size: "medium",
    footer: [button("Cancel", onCancel), button(selected.length > 1 ? `Merge ${selected.length}` : "Rename", save, { variant: "primary", disabled: !to || !from.length })] },
  h("div", { class: "stack-sm" },
    lines(selected.slice(0, 8), true),
    selected.length > 8 && h("p", { class: "note" }, `…and ${selected.length - 8} more`),
    editorBar("view.name, page.name and their source fields are renamed together.",
      textField({ label: "Name", value: o.to, onInput: setTo, grow: true, k: "rename-to", autofocus: true }),
      stat("Views", events.toLocaleString()))));
}
