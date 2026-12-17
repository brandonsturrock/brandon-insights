// Value sections: split a value into sections between delimiters and turn one section into a
// placeholder rule on the field being edited. Pure.
import type { ActionRow } from "./records";
import { applyValueRule, delimsFor, newId, shapeRuns, toPlaceholder, type ValueRule, type PlaceholderRule, type RuleField } from "./rules";

/**
 * seg: a clickable section. digits: an ID inside a section: digit groups joined by _ or - with at least
 * one group of 3+ digits (Seln_1039448_6398358, 2026-10-29, message-1338393325). Its rule replaces only
 * that ID, by its shape. text: the rest of such a section (Seln_, .html), shown but not clickable.
 */
export interface Token {
  kind: "delim" | "seg" | "text";
  text: string;
  digits?: boolean;
  section?: number; // pieces of a section split around an ID: that section's index in tokenizeWhole()
}

const DIGITS = /^\d+$/;

/** Split a section around its IDs. A section without one (credit-card-order-service, lotto-6-49) stays whole. */
function splitSection(text: string): Token[] {
  const pieces = text.split(/([_.-])/); // odd indexes are separators; "." only ends an ID (2026-10-29.html)
  if (pieces.length === 1) return [{ kind: "seg", text }];
  const out: Token[] = [];
  let buf = "";
  let found = false;
  for (let i = 0; i < pieces.length; i += 2) {
    // longest run of digit pieces joined by _ or -
    let j = i;
    while (DIGITS.test(pieces[j]) && j + 2 < pieces.length && /[_-]/.test(pieces[j + 1]) && DIGITS.test(pieces[j + 2])) j += 2;
    const run = pieces.slice(i, j + 1);
    if (DIGITS.test(pieces[i]) && run.some((p, k) => k % 2 === 0 && p.length >= 3)) {
      if (buf) out.push({ kind: "text", text: buf });
      buf = "";
      out.push({ kind: "seg", text: run.join(""), digits: true });
      found = true;
    } else buf += run.join("");
    if (j + 1 < pieces.length) buf += pieces[j + 1];
    i = j;
  }
  if (!found) return [{ kind: "seg", text }];
  if (buf) out.push({ kind: "text", text: buf });
  return out;
}

/** The shape of an ID, separators kept: 2026-10-29 -> "0-0-0", 1039448_6398358 -> "0_0". */
export const idShape = (id: string): string => id.replace(/[0-9]+/g, "0");

/** Sections between delimiters, never split: what clicking a section as a whole works on. */
export function tokenizeWhole(value: string, field?: RuleField): Token[] {
  const delims = delimsFor(field);
  return value
    .split(new RegExp(`([${delims}])`))
    .filter(Boolean)
    .map((text): Token => ({ kind: text.length === 1 && delims.includes(text) ? "delim" : "seg", text }));
}

/** Sections, with IDs inside a section as their own pieces (each piece knows its whole section). */
export function tokenize(value: string, field?: RuleField): Token[] {
  return tokenizeWhole(value, field).flatMap((t, w): Token[] => {
    if (t.kind === "delim") return [t];
    const pieces = splitSection(t.text);
    return pieces.length === 1 ? pieces : pieces.map((p) => ({ ...p, section: w }));
  });
}

const isPlaceholderText = (s: string) => /^:[A-Za-z][A-Za-z0-9_]*:$/.test(s);

export const fieldValues = (row: ActionRow, field: RuleField): readonly string[] =>
  field === "user_action.name" ? [row.name] : field === "view.name" ? row.views : field === "page.name" ? row.pages : row.paths;

/**
 * Suggested name from the nearest word before it: orders -> order_id, Seln -> seln_id,
 * game.jsp;jsessionid -> jsessionid. Placeholders already in the value are skipped.
 */
export function defaultName(tokens: readonly Token[], index: number): string {
  for (let i = index - 1; i >= 0; i--) {
    const t = tokens[i];
    if (t.kind === "delim" || isPlaceholderText(t.text)) continue;
    const word = /[A-Za-z][A-Za-z0-9]*(?=[^A-Za-z0-9]*$)/.exec(t.text.replace(/:[A-Za-z][A-Za-z0-9_]*:/g, ""))?.[0];
    if (!word) continue;
    const base = word.toLowerCase().replace(/([^su])s$/, "$1"); // keeps status/address
    return /id$/.test(base) ? base : `${base}_id`;
  }
  return "id";
}

/**
 * Placeholder for section `index` of a value of `field`: the value's own text before that section is
 * the prefix. It only depends on the field being edited: every value of that field starting the same
 * way gets that position replaced, whatever action it belongs to.
 */
export function sectionRule(tokens: readonly Token[], index: number, name: string, field: RuleField, shape?: string): PlaceholderRule {
  const prefix = tokens.slice(0, index).map((t) => t.text).join("");
  const t = tokens[index];
  const how = t.digits ? { digits: idShape(t.text) } : shape ? { shape } : {};
  return { id: newId(), enabled: true, kind: "placeholder", field, prefix, name, ...how };
}

/** "aa" -> "[a-z]{2}": a shape as its DPL character classes, for labels. */
export const shapeLabel = (shape: string): string => shapeRuns(shape).map(([t]) => t).join("");

/** What a value rule's values become, for display: /content/alc/:game: or …/:lang:/… */
export const ruleLabel = (rule: ValueRule, name = rule.name): string =>
  rule.kind === "anywhere" ? `…/${toPlaceholder(name)}/…` : `${rule.prefix}${toPlaceholder(name)}`;

/** Rows whose `rule.field` values the rule would change. */
export const ruleHits = (rows: readonly ActionRow[], rule: ValueRule): number =>
  rows.filter((r) => fieldValues(r, rule.field).some((v) => applyValueRule(rule, v) !== v)).length;

const NOISE_SECTION = /^(?:v\d+|api|:[A-Za-z][A-Za-z0-9_]*:|\d+|.*-service)$/i;

/** A readable name from a url.path: its last two meaningful sections, e.g. /broker-service/v1/trade/long/buy -> "Long buy". */
export function pathLabel(path: string): string {
  const words = tokenize(path).flatMap((t) => (t.kind === "seg" && !NOISE_SECTION.test(t.text) ? [t.text.replace(/[-_]+/g, " ")] : []));
  const label = words.slice(-2).join(" ");
  return label ? label[0].toUpperCase() + label.slice(1) : path;
}

/**
 * Loose key for "maybe the same page written differently": case, %-encoding, trailing junk (%20, ".", "-"),
 * file extensions (doubled too) and index pages. Two names with one key are merge *candidates*: /About can be
 * a 404, so Claude judges each group.
 */
export function mergeKey(v: string): string {
  let s = v;
  try {
    s = decodeURIComponent(s);
  } catch {
    // malformed %-escape: compare as written
  }
  s = s.toLowerCase().replace(/[\s._-]+$/, "").replace(/(\.(?:html?|php|aspx?|jsp))+$/, "").replace(/\/index$/, "").replace(/\/+$/, "");
  return s || "/";
}
