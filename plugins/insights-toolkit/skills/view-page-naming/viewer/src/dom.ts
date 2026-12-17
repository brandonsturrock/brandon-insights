// The viewer's whole framework: the Pages sandbox allows no libraries. h() builds elements, local() keeps UI state by key,
// start() renders the page and rebuilds it after every change, keeping focus, caret and scroll positions.

export type Child = Node | string | number | false | null | undefined | readonly Child[];
type Prop = string | number | boolean | null | undefined | ((e: never) => void);

function add(parent: Node, c: Child): void {
  if (c === null || c === undefined || c === false || c === "") return;
  if (Array.isArray(c)) for (const x of c as readonly Child[]) add(parent, x);
  else parent.appendChild(typeof c === "object" ? (c as Node) : document.createTextNode(String(c)));
}

/** Props: on* functions become listeners (onclick → click), class / value / checked set properties, the rest attributes. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, Prop> | null = null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (typeof v === "function") el.addEventListener(k.slice(2), v as EventListener);
    else if (k === "class") el.className = String(v);
    else if (k === "value") (el as unknown as HTMLInputElement).value = String(v);
    else if (k === "checked") (el as unknown as HTMLInputElement).checked = true;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  add(el, children);
  return el;
}

const NS = "http://www.w3.org/2000/svg";
export const ICON = { x: "M6 6l12 12M18 6 6 18", trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3", chevron: "M9 6l6 6-6 6" };
/** A 16px stroke icon in the text colour. */
export function icon(d: string): SVGSVGElement {
  const svg = document.createElementNS(NS, "svg");
  const attrs = { viewBox: "0 0 24 24", width: "16", height: "16", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" };
  for (const [k, v] of Object.entries(attrs)) svg.setAttribute(k, v);
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", d);
  svg.appendChild(path);
  return svg;
}

/** fn, recomputed only when an argument changes identity (state is replaced, never mutated). */
export function memo<A extends readonly unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  let last: A | undefined;
  let value!: R;
  return (...args: A) => {
    if (!last || args.some((a, i) => a !== last?.[i])) {
      value = fn(...args);
      last = args;
    }
    return value;
  };
}

const store = new Map<string, unknown>();
/** UI state that outlives a render (tab, sort, page, typed text), by key. Setting it re-renders. */
export function local<T>(key: string, init: () => T): [T, (next: T | ((prev: T) => T)) => void] {
  if (!store.has(key)) store.set(key, init());
  const set = (next: T | ((prev: T) => T)) => {
    store.set(key, typeof next === "function" ? (next as (prev: T) => T)(store.get(key) as T) : next);
    rerender();
  };
  return [store.get(key) as T, set];
}

let draw = (): void => undefined;
let queued = false;
let pointer = false;
let held = false;
/** Rebuild the page once, after the current event. */
export function rerender(): void {
  if (pointer) {
    held = true;
    return;
  }
  if (queued) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    draw();
  });
}
// A rebuild between pointerdown and click swaps the pressed button out and the click is lost (an input saved on blur,
// then Accept clicked): changes made while a pointer is down wait until its click has run.
document.addEventListener("pointerdown", () => { pointer = true; }, true);
const release = () =>
  setTimeout(() => {
    pointer = false;
    if (held) {
      held = false;
      rerender();
    }
  });
document.addEventListener("pointerup", release, true);
document.addEventListener("pointercancel", release, true);
window.addEventListener("blur", release);

/** Render `view` into root now and after every rerender(). Elements with data-k keep focus and caret; data-scroll, scroll. */
export function start(root: HTMLElement, view: () => Node): void {
  draw = () => {
    const active = document.activeElement;
    const k = active instanceof HTMLElement && root.contains(active) ? active.dataset.k : undefined;
    const caret = active instanceof HTMLInputElement ? [active.selectionStart, active.selectionEnd] : null;
    const scroll = new Map([...root.querySelectorAll<HTMLElement>("[data-scroll]")].map((el) => [el.dataset.scroll, [el.scrollLeft, el.scrollTop]]));
    const hadModal = root.querySelector(".modal") !== null;
    root.replaceChildren(view());
    for (const el of root.querySelectorAll<HTMLElement>("[data-scroll]")) {
      const s = scroll.get(el.dataset.scroll);
      if (s) [el.scrollLeft, el.scrollTop] = s;
    }
    const again = k ? [...root.querySelectorAll<HTMLElement>("[data-k]")].find((el) => el.dataset.k === k) : undefined;
    if (again) {
      again.focus({ preventScroll: true });
      if (caret && caret[0] !== null && again instanceof HTMLInputElement) again.setSelectionRange(caret[0], caret[1]);
    } else if (!hadModal) root.querySelector<HTMLElement>(".modal [data-autofocus]")?.focus();
  };
  draw();
}
