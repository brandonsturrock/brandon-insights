// UI kit for the viewer in plain DOM, styled by styles.css to look like Strato (no components in the Pages sandbox).
import { h, icon, ICON, local, type Child } from "./dom";

type Variant = "primary" | "default" | "ghost";
export function button(label: Child, onClick: () => void, o: { variant?: Variant; disabled?: boolean; title?: string; aria?: string } = {}): HTMLButtonElement {
  return h("button", { type: "button", class: `btn btn-${o.variant ?? "default"}`, disabled: o.disabled, title: o.title, "aria-label": o.aria, onclick: onClick }, label);
}
export const iconButton = (d: string, aria: string, onClick: () => void) => button(icon(d), onClick, { variant: "ghost", aria, title: aria });

let uid = 0;
/** Label above a control; every toolbar item uses it so controls line up. */
export function field(label: string, control: (id: string) => Child, grow = false): HTMLElement {
  const id = `f${++uid}`;
  return h("div", { class: grow ? "field field-grow" : "field" }, h("label", { for: id, class: "field-label" }, label), control(id));
}

/** A read-only value laid out like a field. */
export const stat = (label: string, ...value: Child[]) => h("div", { class: "field" }, h("span", { class: "field-label" }, label), h("div", { class: "stat-value" }, value));

export interface InputOpts {
  label: string;
  value: string;
  onInput?: (v: string) => void;
  placeholder?: string;
  invalid?: boolean;
  small?: boolean;
  /** Key that keeps focus and caret across re-renders (needed when typing re-renders). */
  k?: string;
  autofocus?: boolean;
  id?: string;
}
export function input(o: InputOpts): HTMLInputElement {
  return h("input", {
    type: "text",
    id: o.id,
    class: `input${o.small ? " input-sm" : ""}${o.invalid ? " invalid" : ""}`,
    value: o.value,
    placeholder: o.placeholder,
    "aria-label": o.id ? undefined : o.label,
    "data-k": o.k,
    "data-autofocus": o.autofocus,
    spellcheck: "false",
    autocomplete: "off",
    oninput: o.onInput && ((e: Event) => o.onInput?.((e.target as HTMLInputElement).value)),
  });
}
export const textField = (o: InputOpts & { grow?: boolean }) => field(o.label, (id) => input({ ...o, id }), o.grow);

export const chip = (children: Child, tone: "neutral" | "accent" | "success" | "warning" = "neutral") => h("span", { class: `chip chip-${tone}` }, children);

export const toggleSwitch = (on: boolean, aria: string, onChange: (on: boolean) => void) =>
  h("input", { type: "checkbox", role: "switch", class: "switch", "aria-label": aria, checked: on, onchange: (e: Event) => onChange((e.target as HTMLInputElement).checked) });

// --- placeholders -------------------------------------------------------------

const PH = /(:[A-Za-z][A-Za-z0-9_]*:)/;
/**
 * One colour per placeholder name, handed out in the order names first show up, so the first six differ
 * (a hash put :game: and :game_id: on the same one). Stays the same for the page's lifetime.
 */
const phColours = new Map<string, number>();
export function phClass(token: string): string {
  if (!phColours.has(token)) phColours.set(token, (phColours.size % 6) + 1);
  return `ph ph-${phColours.get(token)}`;
}

type PhValues = ReadonlyMap<string, ReadonlyMap<string, number>>;
let known: PhValues = new Map();
let inData: ReadonlySet<string> = new Set();
/** ":game:" -> raw value -> views for the accepted rules, for everything built inside `build` (a React context, by hand). */
export function phScope<T>(values: PhValues, build: () => T): T {
  const prev = known;
  known = values;
  try {
    return build();
  } finally {
    known = prev;
  }
}
/** Placeholders already in the captured view names (e.g. Dynatrace's :id:, :uuid:). */
export const setDataPh = (s: ReadonlySet<string>) => { inData = s; };

const TIP_EXAMPLES = 5;
function phTip(token: string, values: ReadonlyMap<string, number> | undefined): string | undefined {
  if (!values?.size) return undefined;
  const top = [...values].sort((a, b) => b[1] - a[1]).slice(0, TIP_EXAMPLES);
  return [`${token} · ${values.size.toLocaleString()} unique value${values.size === 1 ? "" : "s"}`, ...top.map(([v, n]) => `${v}  (${n.toLocaleString()} views)`), ...(values.size > TIP_EXAMPLES ? ["…"] : [])].join("\n");
}
/** Text with each :placeholder: coloured; hover one built by an accepted rule for its values (installTooltip). */
export function ph(text: string): Child {
  const parts = text.split(PH);
  if (parts.length === 1) return text;
  return parts.map((p, i) => {
    if (i % 2 === 0) return p;
    // Came with the data and made by no accepted rule: plain text, not one of ours.
    if (inData.has(p) && !known.get(p)?.size) return h("span", { "data-tip": `${p} · already in the captured data (Dynatrace replaced the values before Grail)` }, p);
    return h("span", { class: phClass(p), "data-tip": phTip(p, known.get(p)) }, p);
  });
}
export const code = (text: Child) => h("code", { class: "code" }, typeof text === "string" ? ph(text) : text);
/** Each line on its own row inside a cell. */
export const lines = (ls: readonly string[], asCode = false) => h("div", { class: "lines" }, ls.map((l) => (asCode ? code(l) : h("span", null, ph(l)))));

/** One fixed tooltip for every [data-tip] (fixed, so table overflow can't clip it). */
export function installTooltip(): void {
  const tip = h("div", { class: "tooltip", role: "tooltip", hidden: true });
  document.body.appendChild(tip);
  document.addEventListener("mouseover", (e) => {
    const el = e.target instanceof Element ? e.target.closest("[data-tip]") : null;
    const text = el?.getAttribute("data-tip");
    if (!el || !text) {
      tip.hidden = true;
      return;
    }
    const r = el.getBoundingClientRect();
    tip.textContent = text;
    tip.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 380))}px`;
    tip.style.top = `${r.bottom + 6}px`;
    tip.hidden = false;
  });
  window.addEventListener("scroll", () => { tip.hidden = true; }, true);
}

// --- layout -------------------------------------------------------------------

export function segmented<T extends string>(label: string, value: T, options: { value: T; label: string }[], onChange: (v: T) => void): HTMLElement {
  return h("div", { class: "field" },
    h("span", { class: "field-label" }, label),
    h("div", { class: "seg-btns", role: "group", "aria-label": label },
      options.map((o) => h("button", { type: "button", "aria-pressed": String(o.value === value), onclick: () => onChange(o.value) }, o.label))));
}

export interface TabDef {
  id: string;
  title: string;
  content: () => Child; // built only when selected
}
export function tabs(key: string, defs: TabDef[]): HTMLElement {
  const [selected, setSelected] = local(`tabs:${key}`, () => 0);
  const at = Math.min(selected, Math.max(0, defs.length - 1));
  return h("div", { class: "tabs" },
    h("div", { class: "tab-list", role: "tablist" },
      defs.map((t, i) => h("button", { type: "button", role: "tab", class: "tab", "aria-selected": String(i === at), "data-k": `tab:${key}:${t.id}`, onclick: () => setSelected(i) }, t.title))),
    defs[at] && h("div", { class: "tab-body", role: "tabpanel" }, defs[at].content()));
}

export const panel = (title: string, aside: Child, ...children: Child[]) =>
  h("section", { class: "panel" }, h("div", { class: "panel-head" }, h("h2", null, title), aside ? h("div", { class: "row-actions" }, aside) : null), children);

/** One aligned row of fields and a note (in a modal, the modal's footer holds the actions). */
export const editorBar = (note: Child, ...children: Child[]) => h("div", { class: "editor" }, h("div", { class: "row" }, children), note ? h("p", { class: "note" }, note) : null);

let closeModal: (() => void) | null = null;
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && document.querySelector(".modal")) closeModal?.();
});
export function modal(o: { title: string; onClose: () => void; footer?: Child; size?: "medium" | "large" }, ...children: Child[]): HTMLElement {
  closeModal = o.onClose;
  return h("div", { class: "modal-backdrop", onpointerdown: (e: PointerEvent) => { if (e.target === e.currentTarget) o.onClose(); } },
    h("div", { class: `modal modal-${o.size ?? "large"}`, role: "dialog", "aria-modal": "true", "aria-label": o.title },
      h("div", { class: "modal-head" }, h("h3", null, o.title), iconButton(ICON.x, "Close", o.onClose)),
      h("div", { class: "modal-body", "data-scroll": "modal" }, children),
      o.footer ? h("div", { class: "modal-foot" }, o.footer) : null));
}

// --- table --------------------------------------------------------------------

export interface Column<T> {
  id: string;
  header: string;
  cell: (row: T) => Child;
  sort?: (row: T) => number | string;
  align?: "right";
  width?: string; // "120px", "34%", or none (takes the rest)
}

interface TableOpts<T> {
  /** Keeps this table's sort, page and expanded rows across re-renders. */
  key: string;
  columns: Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  selection?: { selected: ReadonlySet<string>; onChange: (next: Set<string>) => void };
  /** Actions shown above the table while rows are selected. */
  selectedActions?: (keys: string[]) => Child;
  expand?: (row: T) => Child;
  pageSize?: number;
  empty?: string;
}

const toggled = (s: ReadonlySet<string>, k: string) => {
  const next = new Set(s);
  if (!next.delete(k)) next.add(k);
  return next;
};

export function table<T>(o: TableOpts<T>): HTMLElement {
  const [st, set] = local(`table:${o.key}`, () => ({ sort: null as { id: string; desc: boolean } | null, page: 0, open: new Set<string>() }));
  const sort = st.sort;
  const by = sort ? o.columns.find((c) => c.id === sort.id)?.sort : undefined;
  const rows = sort && by
    ? [...o.rows].sort((a, b) => {
      const x = by(a), y = by(b);
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      return sort.desc ? -c : c;
    })
    : o.rows;
  // Stays on its page when the rows change (a rule was added); only the user turns pages.
  const size = o.pageSize && rows.length > o.pageSize ? o.pageSize : Math.max(1, rows.length);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.min(st.page, pages - 1);
  const shown = rows.slice(page * size, (page + 1) * size);
  const sel = o.selection;
  const keys = sel ? o.rows.map(o.rowKey).filter((k) => sel.selected.has(k)) : [];
  const span = o.columns.length + (sel ? 1 : 0) + (o.expand ? 1 : 0);
  // Fixed-layout columns: below this width the ones without a px width would get none (they scroll instead).
  const minWidth = o.columns.reduce((w, c) => w + (c.width?.endsWith("px") ? parseInt(c.width, 10) : 200), (span - o.columns.length) * 44);

  let all: HTMLInputElement | null = null;
  if (sel) {
    const onPage = shown.map(o.rowKey);
    const picked = onPage.filter((k) => sel.selected.has(k)).length;
    all = h("input", { type: "checkbox", "aria-label": "Select the rows on this page", checked: picked > 0 && picked === onPage.length,
      onchange: (e: Event) => sel.onChange((e.target as HTMLInputElement).checked ? new Set([...sel.selected, ...onPage]) : new Set([...sel.selected].filter((k) => !onPage.includes(k)))) });
    all.indeterminate = picked > 0 && picked < onPage.length;
  }
  const head = h("tr", null,
    sel && h("th", { class: "col-icon" }, all),
    o.expand && h("th", { class: "col-icon" }),
    o.columns.map((c) => {
      const dir = sort?.id === c.id ? (sort.desc ? "descending" : "ascending") : undefined;
      const label = c.sort
        ? h("button", { type: "button", class: "th-sort", onclick: () => set({ ...st, sort: { id: c.id, desc: sort?.id === c.id ? !sort.desc : c.align === "right" } }) },
          c.header, h("span", { class: "sort-mark", "aria-hidden": "true" }, dir === "ascending" ? " ▲" : dir === "descending" ? " ▼" : ""))
        : c.header;
      return h("th", { class: c.align === "right" ? "num" : undefined, "aria-sort": dir }, label);
    }));
  const body = shown.flatMap((r) => {
    const k = o.rowKey(r);
    const open = st.open.has(k);
    const tr = h("tr", { class: sel?.selected.has(k) ? "selected" : undefined },
      sel && h("td", { class: "col-icon" }, h("input", { type: "checkbox", "aria-label": "Select row", checked: sel.selected.has(k), onchange: () => sel.onChange(toggled(sel.selected, k)) })),
      o.expand && h("td", { class: "col-icon" },
        h("button", { type: "button", class: `expander${open ? " open" : ""}`, "aria-expanded": String(open), "aria-label": open ? "Collapse row" : "Expand row", onclick: () => set({ ...st, open: toggled(st.open, k) }) }, icon(ICON.chevron))),
      o.columns.map((c) => h("td", { class: c.align === "right" ? "num" : undefined }, c.cell(r))));
    return open && o.expand ? [tr, h("tr", { class: "expanded" }, h("td", { colspan: span }, o.expand(r)))] : [tr];
  });

  return h("div", { class: "table" },
    sel && keys.length > 0 && o.selectedActions
      ? h("div", { class: "selection-bar" }, h("span", null, `${keys.length.toLocaleString()} selected`), o.selectedActions(keys), button("Clear", () => sel.onChange(new Set()), { variant: "ghost" }))
      : null,
    h("div", { class: "table-wrap", "data-scroll": `table:${o.key}` },
      h("table", { class: "tbl", style: `min-width: ${minWidth}px` },
        h("colgroup", null, sel && h("col", { class: "col-icon" }), o.expand && h("col", { class: "col-icon" }), o.columns.map((c) => h("col", { style: c.width ? `width: ${c.width}` : undefined }))),
        h("thead", null, head),
        h("tbody", null, body.length ? body : h("tr", null, h("td", { colspan: span, class: "empty" }, o.empty ?? "Nothing to show"))))),
    pages > 1
      ? h("div", { class: "pager" },
        button("‹ Previous", () => set({ ...st, page: page - 1 }), { variant: "ghost", disabled: page === 0 }),
        h("span", { class: "muted" }, `${(page * size + 1).toLocaleString()}–${Math.min(rows.length, (page + 1) * size).toLocaleString()} of ${rows.length.toLocaleString()}`),
        button("Next ›", () => set({ ...st, page: page + 1 }), { variant: "ghost", disabled: page >= pages - 1 }))
      : null);
}
