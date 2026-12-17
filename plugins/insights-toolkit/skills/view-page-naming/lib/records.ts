// Narrow untyped DQL records into the shapes the UI uses, and filter them.

export interface Frontend {
  name: string;
  count: number;
}

/** view.source.name → view.name, or page.source.name → page.name, as seen on one user action. */
export interface Nav {
  source: string | null;
  target: string | null;
}

/**
 * One query record: a user action narrowed to one destination (view.name + page.name) and one url.path,
 * with its own count, so a split by destination or path knows each part's count. The pipeline folds
 * these into ActionRows. `paths` holds that one url.path (empty when null).
 */
export interface Fragment {
  name: string;
  type: string;
  view: string | null;
  page: string | null;
  viewSources: (string | null)[];
  pageSources: (string | null)[];
  paths: string[];
  elements: string[];
  count: number;
}

/** One user action (name + type) with the distinct values it was seen with. */
export interface ActionRow {
  name: string;
  type: string;
  viewNavs: Nav[];
  views: string[]; // targetsOf(viewNavs)
  pageNavs: Nav[];
  pages: string[]; // targetsOf(pageNavs)
  paths: string[];
  pathCounts: Record<string, number>; // events per url.path
  elements: string[]; // ui_element.detected_name
  count: number;
}

type RawRecord = Record<string, unknown> | null | undefined;

// Grail returns long counts as strings or numbers depending on the client.
const toCount = (v: unknown): number => (typeof v === "number" ? v : Number(v) || 0);
const toText = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const toTexts = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap((x) => toText(x) ?? []) : []);

export function toFrontends(records: readonly RawRecord[]): Frontend[] {
  return records.flatMap((r) => {
    const name = toText(r?.["frontend.name"]);
    return name ? [{ name, count: toCount(r?.count) }] : [];
  });
}

const toNullableTexts = (v: unknown): (string | null)[] => [...new Set(Array.isArray(v) ? v.map(toText) : [])];
export const targetsOf = (navs: readonly Nav[]): string[] => [...new Set(navs.flatMap((t) => (t.target === null ? [] : [t.target])))];

export function toFragments(records: readonly RawRecord[]): Fragment[] {
  return records.map((r) => ({
    name: toText(r?.["user_action.name"]) ?? "",
    type: toText(r?.["user_action.type"]) ?? "",
    view: toText(r?.["view.name"]),
    page: toText(r?.["page.name"]),
    viewSources: toNullableTexts(r?.viewSources),
    pageSources: toNullableTexts(r?.pageSources),
    paths: toTexts([r?.["url.path"]]),
    elements: toTexts(r?.elements),
    count: toCount(r?.count),
  }));
}

/** The views query (views.dql): one row per view.name x page.name. Each pair is its own fragment, so
 * rows never fold together (applyRules groups by name); the user action fields stay empty. */
export function toViewFragments(records: readonly RawRecord[]): Fragment[] {
  return records.map((r) => {
    const view = toText(r?.["view.name"]), page = toText(r?.["page.name"]);
    return { name: JSON.stringify([view, page]), type: "view", view, page, viewSources: [], pageSources: [], paths: [], elements: [], count: toCount(r?.count) };
  });
}

/** Case-insensitive text match on name or any view.name / page.name / url.path / element. */
export function filterActions<T extends ActionRow>(rows: readonly T[], text: string): T[] {
  const q = text.trim().toLowerCase();
  return q ? rows.filter((r) => [r.name, ...r.views, ...r.pages, ...r.paths, ...r.elements].some((v) => v.toLowerCase().includes(q))) : [...rows];
}
