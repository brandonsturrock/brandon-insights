// Rules -> OpenPipeline (matcher + DQL processor with DPL patterns). Pure.
// Matcher functions: matchesValue / matchesPhrase / isNull / isNotNull / == / != / and / or / not.
import { dqlString } from "./queries";
import { delimsFor, DIGIT_SHAPE, shapeRuns, splitTarget, type AnywhereRule, toPlaceholder, type PathSplitRule, type PlaceholderRule, type RenameRule, type Rule, type RuleField, type SplitRule, type ViewRenameRule } from "./rules";

export interface OpenPipelineRule {
  matcher: string;
  processor: string;
}

/** DPL single-quoted literal. */
const dplLiteral = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

const FIELDS: Record<RuleField, string[]> = {
  "user_action.name": ["user_action.name"],
  // Both are page URLs: a view/page rule rewrites all four.
  "view.name": ["view.name", "view.source.name", "page.name", "page.source.name"],
  "page.name": ["view.name", "view.source.name", "page.name", "page.source.name"],
  "url.path": ["url.path"],
};

const scope = (frontend: string) => `characteristics.has_user_action == true and frontend.name == ${dqlString(frontend)}`;
/** View and page names are on every event (views, requests, errors, actions): their rules match them all. */
const viewScope = (frontend: string) => `frontend.name == ${dqlString(frontend)}`;
/** Captures read the field itself, never a source field (that is the previous page). */
const ownFields = (fields: readonly string[]) => fields.filter((f) => !f.includes(".source."));
/**
 * event_properties.<name> = the first non-null per-field value. fieldsAdd evaluates every assignment on the
 * incoming record, so this sees the value before the same processor rewrites it (checked in Grail);
 * no match -> null, and the property is not added.
 */
function capture(name: string | undefined, fields: readonly string[], valueOf: (f: string) => string): string[] {
  const own = ownFields(fields);
  return name ? [`event_properties.${name} = ${own.length === 1 ? valueOf(own[0]) : `coalesce(${own.map(valueOf).join(", ")})`}`] : [];
}
const scopeFor = (field: RuleField, frontend: string) => (field === "view.name" || field === "page.name" ? viewScope(frontend) : scope(frontend));

// Matching conditions can't use matchesPattern, so the matcher is a loose prefix check (matchesValue:
// case-insensitive, `*` wildcard) and the processor applies the exact DPL gate per field.
// parse() is anchored at the value's start, so only the section right after the prefix changes
// (replacePattern would match the prefix anywhere). No match -> the field is left as is.
function placeholder(rule: PlaceholderRule, frontend: string): OpenPipelineRule {
  // An ID by shape is a group, so :sec captures all of it (2026-10-29), not just its last digits.
  const section = rule.digits && DIGIT_SHAPE.test(rule.digits)
    ? `(${[...rule.digits].map((c) => (c === "0" ? "[0-9]+" : dplLiteral(c))).join(" ")})`
    : rule.shape
      ? `(${shapeRuns(rule.shape).map(([t, lit]) => (lit ? dplLiteral(t) : t)).join(" ")})`
      : `[^${delimsFor(rule.field)}]+`;
  const pattern = `${dplLiteral(rule.prefix)} ${section}`;
  // matchesPattern is a full match: a shaped section must end at a delimiter or the value's end (checked in Grail).
  const gate = dqlString(`${pattern} ${rule.shape ? `([${delimsFor(rule.field)}] LD?)?` : "LD?"}`);
  const dpl = dqlString(`${pattern}:sec LD?:rest`);
  const fields = FIELDS[rule.field];
  // matchesValue has no escape for `*`: match on the prefix up to it (a superset; the processor is exact).
  const loose = (f: string) => `matchesValue(${f}, ${dqlString(`${rule.prefix.split("*")[0]}*`)})`;
  const matcher = fields.length === 1 ? loose(fields[0]) : `(${fields.map(loose).join(" or ")})`;
  const except = rule.except?.length ? (f: string) => ` and not in(parse(${f}, ${dpl})[sec], array(${rule.except!.map(dqlString).join(", ")}))` : () => "";
  const assign = (f: string) =>
    `${f} = if(matchesPattern(${f}, ${gate})${except(f)}, ${rule.tail ? dqlString(rule.prefix + toPlaceholder(rule.name)) : `concat(${dqlString(rule.prefix + toPlaceholder(rule.name))}, coalesce(parse(${f}, ${dpl})[rest], ""))`}, else: ${f})`;
  const captured = capture(rule.capture, fields, (f) => `if(matchesPattern(${f}, ${gate})${except(f)}, parse(${f}, ${dpl})[sec])`);
  return { matcher: `${scopeFor(rule.field, frontend)} and ${matcher}`, processor: `fieldsAdd ${[...captured, ...fields.map(assign)].join(",\n  ")}` };
}

/** Sections equal to one of the values, anywhere: replacePattern twice (/en/fr/), then the value's end. */
function anywhere(rule: AnywhereRule, frontend: string): OpenPipelineRule {
  const fields = FIELDS[rule.field];
  const alt = `(${rule.values.map(dplLiteral).join(" | ")})`, ph = toPlaceholder(rule.name);
  const mid = (x: string) => `replacePattern(${x}, ${dqlString(`'/' ${alt} '/'`)}, ${dqlString(`/${ph}/`)})`;
  const end = (x: string) => `replacePattern(${x}, ${dqlString(`'/' ${alt} EOS`)}, ${dqlString(`/${ph}`)})`;
  const loose = fields.flatMap((f) => rule.values.map((v) => `matchesValue(${f}, ${dqlString(`*/${v.split("*")[0]}*`)})`));
  return {
    matcher: `${scopeFor(rule.field, frontend)} and (${loose.join(" or ")})`,
    processor: `fieldsAdd ${[
      // contains / endsWith are case-sensitive, like the replacePattern literals (checked in Grail).
      ...capture(rule.capture, fields, (f) => {
        const ifs = rule.values.map((v) => `if(contains(${f}, ${dqlString(`/${v}/`)}) or endsWith(${f}, ${dqlString(`/${v}`)}), ${dqlString(v)})`);
        return ifs.length === 1 ? ifs[0] : `coalesce(${ifs.join(", ")})`;
      }),
      ...fields.map((f) => `${f} = ${end(mid(mid(f)))}`),
    ].join(",\n  ")}`,
  };
}

function split(rule: SplitRule, frontend: string): OpenPipelineRule {
  const parts = rule.to.split(splitTarget(rule.by));
  const args = parts.flatMap((p, i) => [...(p ? [dqlString(p)] : []), ...(i < parts.length - 1 ? [rule.by] : [])]);
  const value = args.length === 1 ? args[0] : `concat(${args.join(", ")})`;
  return {
    matcher: `${scope(frontend)} and user_action.type == ${dqlString(rule.type)} and user_action.name == ${dqlString(rule.name)} and isNotNull(${rule.by})`,
    processor: `fieldsAdd user_action.name = ${value}`,
  };
}

function rename(rule: RenameRule, frontend: string): OpenPipelineRule {
  const one = (s: RenameRule["from"][number]) => `user_action.type == ${dqlString(s.type)} and user_action.name == ${dqlString(s.name)}`;
  const sources = rule.from.length === 1 ? one(rule.from[0]) : `(${rule.from.map((s) => `(${one(s)})`).join(" or ")})`;
  return { matcher: `${scope(frontend)} and ${sources}`, processor: `fieldsAdd user_action.name = ${dqlString(rule.to)}` };
}

/** view.name values -> one name; view.source.name follows, as with placeholders. */
function viewRename(rule: ViewRenameRule, frontend: string): OpenPipelineRule {
  const fields = FIELDS[rule.field];
  const isOne = (f: string) => (rule.from.length === 1 ? `${f} == ${dqlString(rule.from[0])}` : `(${rule.from.map((v) => `${f} == ${dqlString(v)}`).join(" or ")})`);
  return {
    matcher: `${viewScope(frontend)} and (${fields.map(isOne).join(" or ")})`,
    processor: `fieldsAdd ${fields.map((f) => `${f} = if(${isOne(f)}, ${dqlString(rule.to)}, else: ${f})`).join(",\n  ")}`,
  };
}

/** One processor per new name (no if() chains): each name's paths are OR'd in its matcher. */
function pathSplit(rule: PathSplitRule, frontend: string): OpenPipelineRule[] {
  const byName = new Map<string, string[]>();
  for (const [path, to] of Object.entries(rule.names)) byName.set(to, [...(byName.get(to) ?? []), path]);
  const action = `user_action.type == ${dqlString(rule.type)} and user_action.name == ${dqlString(rule.name)}`;
  return [...byName].map(([to, paths]) => {
    const match = paths.map((p) => `url.path == ${dqlString(p)}`);
    return {
      matcher: `${scope(frontend)} and ${action} and ${match.length === 1 ? match[0] : `(${match.join(" or ")})`}`,
      processor: `fieldsAdd user_action.name = ${dqlString(to)}`,
    };
  });
}

/** Trailing slashes off the four view/page fields; the root stays "/" (both checked in Grail). Runs after every other rule. */
function trimSlashRule(frontend: string): OpenPipelineRule {
  const fields = FIELDS["view.name"];
  return {
    // The home page ("/") is not a trailing slash: it is left out of the match, and the processor keeps it as is.
    matcher: `${viewScope(frontend)} and (${fields.map((f) => `(endsWith(${f}, "/") and ${f} != "/")`).join(" or ")})`,
    processor: `fieldsAdd ${fields.map((f) => `${f} = if(matchesPattern(${f}, "'/'+"), "/", else: replacePattern(${f}, "'/'+ EOS", ""))`).join(",\n  ")}`,
  };
}

/** Processors, in pipeline order (STAGE): placeholders, then splits, then renames. Most rules are one processor. */
export function toOpenPipeline(rule: Rule, frontend: string): OpenPipelineRule[] {
  switch (rule.kind) {
    case "placeholder":
      return [placeholder(rule, frontend)];
    case "viewRename":
      return [viewRename(rule, frontend)];
    case "trimSlash":
      return [trimSlashRule(frontend)];
    case "anywhere":
      return [anywhere(rule, frontend)];
    case "split":
      return [split(rule, frontend)];
    case "pathSplit":
      return pathSplit(rule, frontend);
    case "rename":
      return [rename(rule, frontend)];
  }
}
