// What build-html.mjs embeds, local persistence, and the export files.
import { toViewFragments, type Fragment } from "../../lib/records";
import { newId, normalizeRules, parseRules, STAGE, type Rule } from "../../lib/rules";
import { toOpenPipeline } from "../../lib/openpipeline";

export interface Embedded {
  environment: string;
  frontend: string;
  timeframe: { from: string; to: string };
  generatedAt: string;
  fragments: Fragment[];
  claude: ClaudeRec[];
}

/** A suggestion Claude wrote after reading the data (build-html --claude): a reason and the rules it adds. */
export interface ClaudeRec {
  id: string;
  title: string;
  why: string;
  rules: Rule[];
}

const isViewRule = (r: Rule) => r.kind === "trimSlash" || r.kind === "viewRename" || ((r.kind === "placeholder" || r.kind === "anywhere") && (r.field === "view.name" || r.field === "page.name"));

export function toClaudeRecs(raw: unknown): ClaudeRec[] {
  if (!Array.isArray(raw)) return [];
  const taken = new Set<string>();
  return raw.flatMap((r, i) => {
    if (!isObj(r)) return [];
    // Rules may leave out id / enabled; invalid ones and non-view ones (which the page can't keep) are dropped.
    const rules = parseRules(JSON.stringify(Array.isArray(r.rules) ? r.rules.filter(isObj).map((x) => ({ id: newId(), enabled: true, ...x })) : [])).filter(isViewRule);
    if (!rules.length) return [];
    const base = str(r.id) || String(i);
    const id = taken.has(`claude|${base}`) ? `claude|${base}#${i}` : `claude|${base}`;
    taken.add(id);
    return [{ id, title: str(r.title), why: str(r.why), rules }];
  });
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Read the JSON block build-html.mjs writes into the page. */
export function readEmbedded(): Embedded {
  const raw: unknown = JSON.parse(document.getElementById("uae-data")?.textContent ?? "{}");
  if (!isObj(raw) || !Array.isArray(raw.records)) throw new Error("This page has no embedded view data. Rebuild it with build-html.mjs.");
  const tf = isObj(raw.timeframe) ? raw.timeframe : {};
  return {
    environment: str(raw.environment),
    frontend: str(raw.frontend),
    timeframe: { from: str(tf.from), to: str(tf.to) },
    generatedAt: str(raw.generatedAt),
    fragments: toViewFragments(raw.records.filter(isObj)),
    claude: toClaudeRecs(raw.claude),
  };
}

// --- local storage (file:// pages share one origin, so keys carry environment + frontend) -----------

const key = (kind: string, d: Pick<Embedded, "environment" | "frontend">) => `uae:${kind}:${d.environment}|${d.frontend}`;

function read(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function write(k: string, v: string): boolean {
  try {
    localStorage.setItem(k, v);
    return true;
  } catch {
    return false;
  }
}

// Saved state carries the build (generatedAt) it was made on. State from another build of the page (older
// data, or before a rebuild) is never applied by itself: the page offers to restore it.
function readSaved(k: string): { build: string; value: unknown; earlier: { build: string; value: unknown } | null } | null {
  try {
    const v: unknown = JSON.parse(read(k) ?? "null");
    if (Array.isArray(v)) return { build: "", value: v, earlier: null }; // before builds were recorded
    if (!isObj(v) || typeof v.build !== "string") return null;
    const e = v.earlier;
    return { build: v.build, value: v.value, earlier: isObj(e) && typeof e.build === "string" ? { build: e.build, value: e.value } : null };
  } catch {
    return null;
  }
}

export interface Earlier {
  rules: Rule[];
  build: string;
}

const parse = (v: unknown) => normalizeRules(parseRules(JSON.stringify(v ?? []))).filter(isViewRule);

/** Rules saved on this build, and (not applied) view rules saved on an earlier one, with that build's date.
 *  Earlier rules stay stored alongside until the user restores or discards them. */
export function loadRules(d: Embedded): { rules: Rule[]; earlier: Earlier | null } {
  const saved = readSaved(key("rules", d));
  if (!saved) return { rules: [], earlier: null };
  const prev: Earlier | null = saved.earlier ? { rules: parse(saved.earlier.value), build: saved.earlier.build } : null;
  if (saved.build === d.generatedAt) return { rules: parse(saved.value), earlier: prev?.rules.length ? prev : null };
  const cur: Earlier = { rules: parse(saved.value), build: saved.build };
  return { rules: [], earlier: cur.rules.length ? cur : prev?.rules.length ? prev : null };
}
export const saveRules = (d: Embedded, rules: readonly Rule[], earlier: Earlier | null = null) =>
  write(key("rules", d), JSON.stringify({ build: d.generatedAt, value: rules, ...(earlier ? { earlier: { build: earlier.build, value: earlier.rules } } : {}) }));

export function loadDismissed(d: Embedded): Set<string> {
  const saved = readSaved(key("dismissed", d));
  const v = saved?.build === d.generatedAt ? saved.value : [];
  return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
}
export const saveDismissed = (d: Embedded, ids: ReadonlySet<string>) => write(key("dismissed", d), JSON.stringify({ build: d.generatedAt, value: [...ids] }));

// --- export ---------------------------------------------------------------

const ordered = (rules: readonly Rule[]) => rules.filter((r) => r.enabled).sort((a, b) => STAGE[a.kind] - STAGE[b.kind]);
// Copied, not downloaded: the Pages sandbox blocks downloads but allows clipboard writes from a click.
const copy = (text: string) => navigator.clipboard.writeText(text);

/** Rules + their OpenPipeline processors, for Claude (or anyone) to read back. */
export function exportJson(d: Embedded, rules: readonly Rule[]) {
  const body = {
    environment: d.environment,
    frontend: d.frontend,
    timeframe: d.timeframe,
    exportedAt: new Date().toISOString(),
    rules,
    openPipeline: ordered(rules).flatMap((r) => toOpenPipeline(r, d.frontend).map((op) => ({ ruleId: r.id, kind: r.kind, ...op }))),
  };
  return copy(JSON.stringify(body, null, 2));
}

export function exportMarkdown(d: Embedded, rules: readonly Rule[]) {
  const ops = ordered(rules).flatMap((r) => toOpenPipeline(r, d.frontend).map((op) => ({ kind: r.kind, ...op })));
  const lines = [
    `# ${d.frontend}: OpenPipeline view and page name processors`,
    "",
    `Environment ${d.environment}. Add them to the user events pipeline in this order (placeholders, then renames).`,
    "",
  ];
  ops.forEach((op, i) => {
    lines.push(`## ${i + 1}. ${op.kind}`, "", "**Matching condition**", "", "```", op.matcher, "```", "", "**Processor definition**", "", "```", op.processor, "```", "");
  });
  return copy(lines.join("\n"));
}
