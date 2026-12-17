import { addRule, applyRules, cleanFragments, madeTokens, placeholderValues, resolveTokens, toPlaceholder, viewChanges, type Rule } from "../../lib/rules";
import { recommendViews } from "../../lib/recommend";
import type { Fragment } from "../../lib/records";
import { exportJson, exportMarkdown, loadDismissed, loadRules, saveDismissed, saveRules, type Embedded } from "./data";
import { claudeTab, itemRules, recommendations, type Item, type OpenRecs } from "./Recommendations";
import { rulesTable } from "./RulesTable";
import { viewsStep } from "./ViewsStep";
import { h, memo, rerender } from "./dom";
import { button, phScope, setDataPh } from "./ui";

const host = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");
const day = (iso: string) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "?");
const STEPS = ["Views & pages", "Rules & export"] as const;
const NONE = new Map<string, Map<string, number>>();

/** The page: returns its view, called on every render. Rules & export unlocks once every recommendation is reviewed. */
export function app(data: Embedded): () => Node {
  const initial = loadRules(data);
  const s = {
    rules: initial.rules,
    earlier: initial.earlier,
    saved: true,
    copied: "",
    dismissed: loadDismissed(data) as ReadonlySet<string>,
    step: 0,
    done: false, // once all are reviewed the export stays unlocked: later rules can surface new recommendations
  };
  setDataPh(new Set(data.fragments.flatMap((f) => f.view?.match(/:[A-Za-z][A-Za-z0-9_]*:/g) ?? [])));

  const setRules = (next: Rule[], keep = s.earlier) => {
    s.rules = next;
    s.saved = saveRules(data, next, keep);
    rerender();
  };
  const add = (added: Rule | Rule[]) => setRules((Array.isArray(added) ? added : [added]).reduce(addRule, s.rules));
  /** What a value rule's placeholder stood for: its values (anywhere), else the sections it replaces on top of `before`;
   *  rules before it count as on: a rule switched off still defines its placeholder. */
  const valuesOf = (r: Rule, before: readonly Rule[]): [string, string[]][] =>
    r.kind === "anywhere" ? [[toPlaceholder(r.name), r.values]]
    : r.kind === "placeholder" ? [[toPlaceholder(r.name), [...(placeholderValues(data.fragments, [...before.map((x) => ({ ...x, enabled: true })), { ...r, enabled: true }]).get(toPlaceholder(r.name))?.keys() ?? [])]]]
    : [];
  // Deleting a rule writes its placeholder out in the rules still using it (…/:lang:/casino/ -> …/en/…, …/fr/…).
  const changeRules = (next: Rule[]) => {
    const removed = s.rules.filter((r) => !next.some((x) => x.id === r.id));
    const gone = new Map(removed.flatMap((r) => valuesOf(r, s.rules.filter((x) => x.id !== r.id))));
    setRules(gone.size ? resolveTokens(next, madeTokens(next), gone) : next);
  };
  const dismiss = (ids: readonly string[]) => {
    s.dismissed = new Set([...s.dismissed, ...ids]);
    saveDismissed(data, s.dismissed);
    rerender();
  };
  const copyOut = (p: Promise<void>, what: string) =>
    void p.then(() => { s.copied = `${what} copied to the clipboard.`; rerender(); }, () => { s.copied = `Could not copy ${what}.`; rerender(); });
  const go = (step: number) => { s.step = step; rerender(); };

  const cleanM = memo((rules: readonly Rule[]) => cleanFragments(data.fragments, rules));
  const cleanedM = memo((fragments: readonly Fragment[]) => applyRules(fragments, []));
  const phValuesM = memo((rules: readonly Rule[]) => placeholderValues(data.fragments, rules));
  // Recommendations come from the cleaned views, so accepted ones disappear by themselves.
  const allM = memo(recommendViews);
  // Claude's suggestions are written on top of each other (:lang: first). One dismissed and not accepted
  // (its placeholder made by no rule): the later ones get its placeholder written out as its values,
  // read on top of the accepted rules and the pending suggestions (genre written with :lang: while lang is pending).
  const claudeM = memo((dismissed: ReadonlySet<string>, rules: readonly Rule[]) => {
    const pending = data.claude.filter((r) => !dismissed.has(r.id));
    const pendingRules = pending.flatMap((r) => r.rules);
    const made = new Set([...madeTokens(rules), ...madeTokens(pendingRules)]);
    const gone = new Map(data.claude.filter((r) => dismissed.has(r.id)).flatMap((r) => r.rules.flatMap((x) => (made.has(`:${"name" in x ? x.name : ""}:`) ? [] : valuesOf(x, [...rules, ...pendingRules])))));
    return gone.size ? pending.map((r) => ({ ...r, rules: resolveTokens(r.rules, made, gone) })) : pending;
  });
  const recsM = memo((all: ReturnType<typeof recommendViews>, dismissed: ReadonlySet<string>, claude: Embedded["claude"], fragments: readonly Fragment[]): OpenRecs => {
    const keep = <T extends { id: string }>(l: T[]) => l.filter((r) => !dismissed.has(r.id));
    // A built-in touching a view a pending Claude suggestion already changes is a duplicate: Claude's goes first.
    const keys = (rules: Rule[]) => { const c = viewChanges(fragments, rules); return [...[...c.view.from].map((v) => `v ${v}`), ...[...c.page.from].map((v) => `p ${v}`)]; };
    const taken = new Set(keys(claude.flatMap((r) => r.rules)));
    const fresh = (item: Item) => !keys(itemRules(item)).some((k) => taken.has(k));
    const out: OpenRecs = { placeholders: [], merges: [], open: 0 };
    for (const c of claude) out[claudeTab(c)].push({ id: c.id, claude: c });
    out.placeholders.push(...keep(all.placeholders).map((ph): Item => ({ id: ph.id, ph })).filter(fresh));
    if (all.trim && !dismissed.has(all.trim.id)) out.merges.push({ id: all.trim.id, trim: all.trim });
    out.open = out.placeholders.length + out.merges.length;
    return out;
  });

  return () => {
    const fragments = cleanM(s.rules);
    const cleaned = cleanedM(fragments);
    const all = allM(cleaned, fragments);
    const recs = recsM(all, s.dismissed, claudeM(s.dismissed, s.rules), fragments);
    if (recs.open === 0) s.done = true;
    const ids = [...recs.placeholders, ...recs.merges].map((x) => x.id);
    const badge = [recs.open, s.rules.length];
    const earlier = s.earlier;

    return phScope(phValuesM(s.rules), () => h("div", { class: "page" },
      h("header", { class: "page-head" },
        h("div", null,
          h("h1", null, data.frontend),
          h("p", { class: "muted" }, `${host(data.environment)} · ${day(data.timeframe.from)} – ${day(data.timeframe.to)} · data from ${day(data.generatedAt)}`)),
        h("div", { class: "row-actions" }, s.step === 1
          ? button("← Back", () => go(0))
          : button(`Next: ${STEPS[1]} →`, () => go(1), { variant: "primary", disabled: !s.done, title: s.done ? undefined : "Accept or dismiss every recommendation first" }))),
      h("nav", { class: "stepper", "aria-label": "Steps" }, STEPS.map((label, i) =>
        h("button", { type: "button", class: `step${i === s.step ? " on" : ""}${i < s.step ? " done" : ""}`, disabled: i === 1 && !s.done, "aria-current": i === s.step ? "step" : undefined, onclick: () => go(i) },
          h("span", { class: "step-n" }, i < s.step ? "✓" : String(i + 1)), label, badge[i] > 0 && h("span", { class: "step-badge" }, String(badge[i]))))),
      earlier && h("div", { class: "banner", role: "status" },
        h("span", null, `${earlier.rules.length} rule${earlier.rules.length === 1 ? "" : "s"} saved in this browser from ${earlier.build ? `the page built ${day(earlier.build)}` : "an earlier version of this page"}. Not applied.`),
        button("Restore", () => { s.earlier = null; setRules(earlier.rules.reduce(addRule, s.rules), null); }, { variant: "primary" }),
        button("Discard", () => { s.earlier = null; setRules(s.rules, null); })),
      s.step === 0 && [
        // Pending suggestions aren't built yet: no values to show for their placeholders.
        phScope(NONE, () => recommendations({ recs, rows: cleaned, fragments, onAccept: add, onDismiss: (id) => dismiss([id]), onDismissAll: () => dismiss(ids) })),
        s.rules.length > 0 && rulesTable({ frontend: data.frontend, rules: s.rules, fragments: data.fragments, onChange: changeRules }),
        viewsStep({ fragments: data.fragments, rules: s.rules, onAdd: add }),
      ],
      s.step === 1 && rulesTable({
        frontend: data.frontend,
        rules: s.rules,
        fragments: data.fragments,
        onChange: changeRules,
        actions: [
          !s.saved && h("span", { class: "warn" }, "Rules are not saved here: copy them out before you leave the page."),
          s.copied && h("span", { class: "muted" }, s.copied),
          button("Copy OpenPipeline (.md)", () => copyOut(exportMarkdown(data, s.rules), "OpenPipeline processors (markdown)"), { disabled: !s.rules.length }),
          button("Copy rules (.json)", () => copyOut(exportJson(data, s.rules), "Rules (JSON)"), { variant: "primary", disabled: !s.rules.length }),
        ],
      })));
  };
}
