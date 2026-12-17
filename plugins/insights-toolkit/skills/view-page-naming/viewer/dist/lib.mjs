// lib/records.ts
var toCount = (v) => typeof v === "number" ? v : Number(v) || 0;
var toText = (v) => typeof v === "string" && v !== "" ? v : null;
var targetsOf = (navs) => [...new Set(navs.flatMap((t) => t.target === null ? [] : [t.target]))];
function toViewFragments(records) {
  return records.map((r) => {
    const view = toText(r?.["view.name"]), page = toText(r?.["page.name"]);
    return { name: JSON.stringify([view, page]), type: "view", view, page, viewSources: [], pageSources: [], paths: [], elements: [], count: toCount(r?.count) };
  });
}

// lib/rules.ts
var RULE_FIELDS = ["user_action.name", "view.name", "page.name", "url.path"];
var trimSlash = (v) => /^\/+$/.test(v) ? "/" : v.replace(/\/+$/, "");
var newId = () => typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `r${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
var PLACEHOLDER_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
var toPlaceholder = (name) => `:${name}:`;
var DELIMS = "/ ?&=#";
var NAME_DELIMS = "/ ";
var delimsFor = (field) => field === "view.name" || field === "page.name" ? NAME_DELIMS : DELIMS;
var sectionRe = (field) => new RegExp(`^[^${delimsFor(field)}]+`);
var SECTION = /^[^/ ?&=#]+/;
var DIGIT_SHAPE = /^0(?:[_-]0)*$/;
var shapeRegex = (shape) => new RegExp(`^${[...shape].map((c) => c === "0" ? "[0-9]+" : c).join("")}`);
var sectionShape = (text) => text.replace(/[a-z]/g, "a").replace(/[A-Z]/g, "A").replace(/[0-9]+/g, "0");
function similarShape(text) {
  const dot = text.indexOf(".");
  const [stem, ext] = dot > 0 ? [text.slice(0, dot), text.slice(dot)] : [text, ""];
  return stem.replace(/[A-Za-z0-9_-]+/g, "w") + sectionShape(ext);
}
var shapeRuns = (shape) => (shape.match(/w+|a+|A+|0+|[^aA0w]+/g) ?? []).map((run) => run[0] === "w" ? ["[A-Za-z0-9_-]+", false] : run[0] === "0" ? ["[0-9]+", false] : run[0] === "a" ? [`[a-z]{${run.length}}`, false] : run[0] === "A" ? [`[A-Z]{${run.length}}`, false] : [run, true]);
var wholeShapeRegex = (shape, field) => new RegExp(`^${shapeRuns(shape).map(([t, lit]) => lit ? t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : t).join("")}(?=[${delimsFor(field)}]|$)`);
function applyPlaceholder(rule, value) {
  if (!value.startsWith(rule.prefix)) return value;
  const rest = value.slice(rule.prefix.length);
  const section = (rule.digits ? shapeRegex(rule.digits) : rule.shape ? wholeShapeRegex(rule.shape, rule.field) : sectionRe(rule.field)).exec(rest)?.[0];
  if (!section || rule.except?.includes(section)) return value;
  return rule.prefix + toPlaceholder(rule.name) + (rule.tail ? "" : rest.slice(section.length));
}
var escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function applyAnywhere(rule, value) {
  const alt = rule.values.map(escapeRe).join("|"), ph = toPlaceholder(rule.name);
  const mid = new RegExp(`/(?:${alt})/`, "g");
  return value.replace(mid, `/${ph}/`).replace(mid, `/${ph}/`).replace(new RegExp(`/(?:${alt})$`), `/${ph}`);
}
var applyValueRule = (rule, value) => rule.kind === "anywhere" ? applyAnywhere(rule, value) : applyPlaceholder(rule, value);
function substitute(f, rule) {
  const one = (v) => applyValueRule(rule, v);
  const sub = (v) => v === null ? v : one(v);
  switch (rule.field) {
    case "user_action.name":
      return { ...f, name: one(f.name) };
    case "view.name":
    case "page.name":
      return { ...f, view: sub(f.view), viewSources: f.viewSources.map(sub), page: sub(f.page), pageSources: f.pageSources.map(sub) };
    case "url.path":
      return { ...f, paths: f.paths.map(one) };
  }
}
var splitTarget = (by) => `{${by}}`;
var renderSplit = (rule, value) => rule.to.split(splitTarget(rule.by)).join(value);
function split(f, rule) {
  const value = rule.by === "view.name" ? f.view : f.page;
  return f.type === rule.type && f.name === rule.name && value !== null ? { ...f, name: renderSplit(rule, value) } : f;
}
function pathSplit(f, rule) {
  const to = f.type === rule.type && f.name === rule.name && f.paths.length === 1 ? rule.names[f.paths[0]] : void 0;
  return to ? { ...f, name: to } : f;
}
var union = (a, b) => [.../* @__PURE__ */ new Set([...a, ...b])];
var navKey = (t) => JSON.stringify([t.source, t.target]);
var unionNavs = (a, b) => [...new Map([...a, ...b].map((t) => [navKey(t), t])).values()];
var navsOf = (sources, target) => (sources.length ? sources : [null]).map((source) => ({ source, target }));
function rename(f, rule) {
  return rule.from.some((s) => s.type === f.type && s.name === f.name) ? { ...f, name: rule.to } : f;
}
function viewRename(f, rule) {
  const to = (v) => v !== null && rule.from.includes(v) ? rule.to : v;
  return { ...f, view: to(f.view), viewSources: f.viewSources.map(to), page: to(f.page), pageSources: f.pageSources.map(to) };
}
function transform(f, rules) {
  const on = rules.filter((r) => r.enabled);
  const placed0 = on.reduce((acc, r) => r.kind === "placeholder" || r.kind === "anywhere" ? substitute(acc, r) : acc, f);
  const placed = on.reduce((acc, r) => r.kind === "viewRename" ? viewRename(acc, r) : acc, placed0);
  const split_ = on.reduce((acc, r) => r.kind === "split" ? split(acc, r) : r.kind === "pathSplit" ? pathSplit(acc, r) : acc, placed);
  const renamed = on.reduce((acc, r) => r.kind === "rename" ? rename(acc, r) : acc, split_);
  if (!on.some((r) => r.kind === "trimSlash")) return renamed;
  const t = (x) => x === null ? x : trimSlash(x);
  return { ...renamed, view: t(renamed.view), viewSources: renamed.viewSources.map(t), page: t(renamed.page), pageSources: renamed.pageSources.map(t) };
}
var cleanFragments = (fragments, rules) => fragments.map((f) => transform(f, rules));
function fieldStats(fragments, rules, field) {
  const stats = /* @__PURE__ */ new Map();
  for (const out of fragments.map((raw) => transform(raw, rules))) {
    const v = field === "view.name" ? out.view : out.page;
    if (v === null) continue;
    const s = stats.get(v) ?? { events: 0, actions: /* @__PURE__ */ new Set() };
    s.events += out.count;
    s.actions.add(`${out.type}\0${out.name}`);
    stats.set(v, s);
  }
  return [...stats].map(([value, s]) => ({ value, events: s.events, actions: s.actions.size })).sort((a, b) => b.events - a.events);
}
var pageish = (f) => f === "page.name" ? "view.name" : f;
var sameField = (a, b) => pageish(a) === pageish(b);
var MORE = "\0";
function through(rule, p) {
  const sub = (v) => applyValueRule(p, v);
  const same = (a, b) => a.every((v, i) => v === b[i]);
  switch (rule.kind) {
    case "anywhere":
    case "trimSlash":
      return rule;
    case "placeholder": {
      if (!sameField(rule.field, p.field)) return rule;
      const mid = rule.prefix !== "" && !delimsFor(rule.field).includes(rule.prefix[rule.prefix.length - 1]);
      const out = mid ? sub(rule.prefix + MORE) : sub(rule.prefix);
      const prefix = mid && out.endsWith(MORE) ? out.slice(0, -MORE.length) : out;
      return prefix === rule.prefix ? rule : { ...rule, prefix };
    }
    case "viewRename": {
      if (!sameField(rule.field, p.field)) return rule;
      const from = [...new Set(rule.from.map(sub))], to = sub(rule.to);
      return to === rule.to && same(from, rule.from) ? rule : { ...rule, from, to };
    }
    case "split":
      return p.field === "user_action.name" && sub(rule.name) !== rule.name ? { ...rule, name: sub(rule.name) } : rule;
    case "rename": {
      if (p.field !== "user_action.name") return rule;
      const from = rule.from.map((s) => ({ ...s, name: sub(s.name) }));
      return same(from.map((s) => s.name), rule.from.map((s) => s.name)) ? rule : { ...rule, from };
    }
    case "pathSplit": {
      const name = p.field === "user_action.name" ? sub(rule.name) : rule.name;
      const names2 = {};
      for (const [path, to] of Object.entries(rule.names)) names2[p.field === "url.path" ? sub(path) : path] ??= to;
      return name === rule.name && same(Object.keys(names2), Object.keys(rule.names)) ? rule : { ...rule, name, names: names2 };
    }
  }
}
var dedupeKey = (r) => r.kind === "placeholder" ? JSON.stringify([r.kind, pageish(r.field), r.prefix, r.digits, r.shape, r.except, r.tail]) : r.kind === "anywhere" ? JSON.stringify([r.kind, pageish(r.field), [...r.values].sort()]) : r.kind === "viewRename" ? JSON.stringify([r.kind, [...r.from].sort(), r.to]) : r.kind === "trimSlash" ? r.kind : null;
function dedupe(rules) {
  const out = [];
  const at = /* @__PURE__ */ new Map();
  for (const r of rules) {
    const key = dedupeKey(r);
    const i = key === null ? void 0 : at.get(key);
    if (i === void 0) {
      if (key !== null) at.set(key, out.length);
      out.push(r);
    } else if (r.enabled && !out[i].enabled) out[i] = { ...out[i], enabled: true };
  }
  return out;
}
function addRule(rules, added) {
  if (added.kind !== "placeholder" && added.kind !== "anywhere") return dedupe([...rules, added]);
  const out = rules.map((r) => through(r, added));
  const first = out.findIndex((r, i) => r.kind === "placeholder" && (r !== rules[i] || sameField(r.field, added.field) && r.prefix.includes(toPlaceholder(added.name))));
  out.splice(first < 0 ? out.length : first, 0, added);
  return dedupe(out);
}
var normalizeRules = (rules) => rules.reduce(addRule, []);
function applyRules(fragments, rules) {
  const groups = /* @__PURE__ */ new Map();
  for (const raw of fragments) {
    const out = transform(raw, rules);
    const key = JSON.stringify([out.type, out.name]);
    const g = groups.get(key) ?? { name: out.name, type: out.type, viewNavs: [], views: [], pageNavs: [], pages: [], paths: [], pathCounts: {}, elements: [], count: 0, sources: [] };
    for (const p of out.paths) g.pathCounts[p] = (g.pathCounts[p] ?? 0) + out.count;
    g.viewNavs = unionNavs(g.viewNavs, navsOf(out.viewSources, out.view));
    g.pageNavs = unionNavs(g.pageNavs, navsOf(out.pageSources, out.page));
    g.paths = union(g.paths, out.paths);
    g.elements = union(g.elements, out.elements);
    g.count += out.count;
    const source = g.sources.find((s) => s.name === raw.name);
    if (source) source.count += out.count;
    else g.sources.push({ name: raw.name, count: out.count });
    groups.set(key, g);
  }
  const result = [...groups.values()];
  for (const g of result) {
    g.sources.sort((a, b) => b.count - a.count);
    g.views = targetsOf(g.viewNavs);
    g.pages = targetsOf(g.pageNavs);
  }
  return result.sort((a, b) => b.count - a.count);
}
var isObj = (v) => typeof v === "object" && v !== null;
var isStr = (v) => typeof v === "string";
var isField = (v) => RULE_FIELDS.some((f) => f === v);
var validCapture = (v) => v === void 0 || isStr(v) && PLACEHOLDER_NAME.test(v);
function isRule(v) {
  if (!isObj(v) || !isStr(v.id) || typeof v.enabled !== "boolean") return false;
  switch (v.kind) {
    case "anywhere":
      return isField(v.field) && Array.isArray(v.values) && v.values.length > 0 && v.values.every(isStr) && isStr(v.name) && PLACEHOLDER_NAME.test(v.name) && validCapture(v.capture);
    case "placeholder":
      return validCapture(v.capture) && (v.tail === void 0 || typeof v.tail === "boolean") && isField(v.field) && isStr(v.prefix) && isStr(v.name) && PLACEHOLDER_NAME.test(v.name) && (v.digits === void 0 || isStr(v.digits) && DIGIT_SHAPE.test(v.digits)) && (v.shape === void 0 || isStr(v.shape) && SECTION.test(v.shape)) && (v.except === void 0 || Array.isArray(v.except) && v.except.every(isStr));
    case "split":
      return isStr(v.type) && isStr(v.name) && (v.by === "view.name" || v.by === "page.name") && isStr(v.to);
    case "viewRename":
      return (v.field === "view.name" || v.field === "page.name") && Array.isArray(v.from) && v.from.every(isStr) && isStr(v.to);
    case "trimSlash":
      return true;
    case "pathSplit":
      return isStr(v.type) && isStr(v.name) && isObj(v.names) && Object.values(v.names).every(isStr);
    case "rename":
      return Array.isArray(v.from) && v.from.every((f) => isObj(f) && isStr(f.type) && isStr(f.name)) && isStr(v.to);
    default:
      return false;
  }
}
function parseRules(json) {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.filter(isRule) : [];
  } catch {
    return [];
  }
}

// lib/shape.ts
var DIGITS = /^\d+$/;
function splitSection(text) {
  const pieces = text.split(/([_.-])/);
  if (pieces.length === 1) return [{ kind: "seg", text }];
  const out = [];
  let buf = "";
  let found = false;
  for (let i = 0; i < pieces.length; i += 2) {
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
var idShape = (id) => id.replace(/[0-9]+/g, "0");
function tokenizeWhole(value, field) {
  const delims = delimsFor(field);
  return value.split(new RegExp(`([${delims}])`)).filter(Boolean).map((text) => ({ kind: text.length === 1 && delims.includes(text) ? "delim" : "seg", text }));
}
function tokenize(value, field) {
  return tokenizeWhole(value, field).flatMap((t, w) => {
    if (t.kind === "delim") return [t];
    const pieces = splitSection(t.text);
    return pieces.length === 1 ? pieces : pieces.map((p) => ({ ...p, section: w }));
  });
}
var isPlaceholderText = (s) => /^:[A-Za-z][A-Za-z0-9_]*:$/.test(s);
var fieldValues = (row, field) => field === "user_action.name" ? [row.name] : field === "view.name" ? row.views : field === "page.name" ? row.pages : row.paths;
function defaultName(tokens, index) {
  for (let i = index - 1; i >= 0; i--) {
    const t = tokens[i];
    if (t.kind === "delim" || isPlaceholderText(t.text)) continue;
    const word = /[A-Za-z][A-Za-z0-9]*(?=[^A-Za-z0-9]*$)/.exec(t.text.replace(/:[A-Za-z][A-Za-z0-9_]*:/g, ""))?.[0];
    if (!word) continue;
    const base = word.toLowerCase().replace(/([^su])s$/, "$1");
    return /id$/.test(base) ? base : `${base}_id`;
  }
  return "id";
}
function sectionRule(tokens, index, name, field, shape) {
  const prefix = tokens.slice(0, index).map((t2) => t2.text).join("");
  const t = tokens[index];
  const how = t.digits ? { digits: idShape(t.text) } : shape ? { shape } : {};
  return { id: newId(), enabled: true, kind: "placeholder", field, prefix, name, ...how };
}
var ruleLabel = (rule, name = rule.name) => rule.kind === "anywhere" ? `\u2026/${toPlaceholder(name)}/\u2026` : `${rule.prefix}${toPlaceholder(name)}`;
var ruleHits = (rows, rule) => rows.filter((r) => fieldValues(r, rule.field).some((v) => applyValueRule(rule, v) !== v)).length;
function mergeKey(v) {
  let s = v;
  try {
    s = decodeURIComponent(s);
  } catch {
  }
  s = s.toLowerCase().replace(/[\s._-]+$/, "").replace(/(\.(?:html?|php|aspx?|jsp))+$/, "").replace(/\/index$/, "").replace(/\/+$/, "");
  return s || "/";
}

// lib/recommend.ts
var ID = /^(?:\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{8,}|(?=[^\d]*\d)[A-Za-z0-9_-]{6,})$/i;
var MIN_VARIANTS = 3;
var ID_SHARE = 0.8;
var ID_EVENT_SHARE = 0.9;
var isPlaceholder = (s) => /^:[A-Za-z][A-Za-z0-9_]*:$/.test(s);
var idLike = (t) => t.digits ? /\d{3,}/.test(t.text) : ID.test(t.text);
function maskSection(prefix, v, field) {
  if (!v.startsWith(prefix)) return v;
  const rest = v.slice(prefix.length);
  const section = new RegExp(`^[^${delimsFor(field)}]*`).exec(rest)?.[0] ?? "";
  return prefix + section.replace(/[0-9]+(?:[_-][0-9]+)*/g, (id) => /\d{3,}/.test(id) ? "#" : id) + rest.slice(section.length);
}
function allValues(rows, field) {
  const out = /* @__PURE__ */ new Map();
  const add = (v, n2) => out.set(v, (out.get(v) ?? 0) + n2);
  for (const r of rows) {
    if (field === "url.path") for (const [p, n2] of Object.entries(r.pathCounts)) add(p, n2);
    else for (const v of fieldValues(r, field)) add(v, r.count);
    const navs = field === "view.name" ? r.viewNavs : field === "page.name" ? r.pageNavs : [];
    for (const n2 of navs) if (n2.source) add(n2.source, 0);
  }
  return out;
}
function placeholderRecs(rows, fields = ["url.path", "view.name", "page.name", "user_action.name"]) {
  const recs = [];
  for (const field of fields) {
    const values = allValues(rows, field);
    const at = /* @__PURE__ */ new Map();
    const held = /* @__PURE__ */ new Map();
    for (const [v, events] of values) {
      const tokens = tokenize(v, field);
      let prefix = "";
      tokens.forEach((t, i) => {
        if (t.kind === "seg" && isPlaceholder(t.text) && !held.has(prefix)) held.set(prefix, t.text.slice(1, -1));
        if (t.kind === "seg" && !isPlaceholder(t.text)) {
          const key = `${prefix}\0${t.digits ? `d${idShape(t.text)}` : "s"}`;
          const slot = at.get(key) ?? { sections: /* @__PURE__ */ new Set(), events: 0, idEvents: 0, tokens, index: i };
          slot.sections.add(t.text);
          slot.events += events;
          if (idLike(t)) slot.idEvents += events;
          at.set(key, slot);
        }
        prefix += t.text;
      });
    }
    for (const [key, { sections, events, idEvents, tokens, index }] of at) {
      const list = [...sections];
      const digits = key.includes("\0d");
      if (list.length < MIN_VARIANTS || list.filter((text) => idLike({ text, digits })).length / list.length < ID_SHARE) continue;
      if (events > 0 && idEvents / events < ID_EVENT_SHARE) continue;
      if (tokens.slice(0, index).some((t) => t.kind === "seg" && !isPlaceholder(t.text) && idLike(t))) continue;
      const prefix = tokens.slice(0, index).map((t) => t.text).join("");
      const rule = sectionRule(tokens, index, !digits && held.get(prefix) || defaultName(tokens, index), field);
      recs.push({
        id: `placeholder|${field}|${key}`,
        kind: "placeholder",
        rule,
        examples: list.slice(0, 4),
        variants: list.length,
        before: values.size,
        after: new Set([...values.keys()].map((v) => applyPlaceholder(rule, v))).size,
        ...digits ? { afterAll: new Set([...values.keys()].map((v) => maskSection(rule.prefix, v, field))).size } : {},
        actions: ruleHits(rows, rule)
      });
    }
  }
  return recs.sort((a, b) => b.variants - a.variants);
}
var LANG = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
var REGION = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
var isLang = (c) => /^[a-z]{2}$/.test(c) && LANG.of(c) !== void 0;
var isRegion = (c) => /^[A-Za-z]{2}$/.test(c) && ![void 0, "Unknown Region"].includes(REGION.of(c.toUpperCase()));
function codeKind(s) {
  const loc = /^([a-z]{2})[-_]([A-Za-z]{2})$/.exec(s);
  if (loc) return isLang(loc[1]) && isRegion(loc[2]) ? "locale" : null;
  return isLang(s) ? "lang" : isRegion(s) ? "country" : null;
}
function localeRecs(rows, fields = ["url.path", "view.name"]) {
  const recs = [];
  for (const field of fields) {
    const values = allValues(rows, field === "view.name" ? "view.name" : field);
    if (field === "view.name") for (const [v, n2] of allValues(rows, "page.name")) values.set(v, (values.get(v) ?? 0) + n2);
    const at = /* @__PURE__ */ new Map();
    for (const v of values.keys()) {
      let prefix = "";
      for (const t of tokenizeWhole(v, field)) {
        const kind = t.kind === "seg" && prefix.endsWith("/") ? codeKind(t.text) : null;
        if (kind) at.set(`${kind}\0${prefix}`, (at.get(`${kind}\0${prefix}`) ?? /* @__PURE__ */ new Set()).add(t.text));
        prefix += t.text;
      }
    }
    const codes = /* @__PURE__ */ new Map();
    for (const [key, set] of at) {
      const kind = key.split("\0")[0];
      if (set.size >= 2) for (const c of set) codes.set(kind, (codes.get(kind) ?? /* @__PURE__ */ new Set()).add(c));
    }
    for (const [kind, set] of codes) {
      const rule = { id: newId(), enabled: true, kind: "anywhere", field, values: [...set].sort(), name: kind };
      const after = new Set([...values.keys()].map((v) => applyAnywhere(rule, v))).size;
      if (after === values.size) continue;
      recs.push({
        id: `anywhere|${field}|${kind}`,
        kind: "placeholder",
        rule,
        examples: rule.values.slice(0, 4),
        variants: rule.values.length,
        before: values.size,
        after,
        actions: ruleHits(rows, rule)
      });
    }
  }
  return recs;
}
function recommendViews(rows, fragments) {
  return {
    placeholders: pairPlaceholders([...localeRecs(rows, ["view.name"]), ...placeholderRecs(rows, ["view.name", "page.name"])]),
    // Trailing slashes: one rule for all names (best practice: no trailing "/"), not a merge per pair.
    trim: trimRec(fragments)
  };
}
function trimRec(fragments) {
  const seen = /* @__PURE__ */ new Map();
  for (const f of fragments) for (const v of [f.view, f.page]) if (v !== null && v.length > 1 && v.endsWith("/")) seen.set(v, (seen.get(v) ?? 0) + f.count);
  if (!seen.size) return null;
  return { id: "trimSlash", kind: "trimSlash", names: seen.size, examples: [...seen].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([v]) => v) };
}
function pairPlaceholders(recs) {
  const key = (r) => JSON.stringify({ ...r.rule, id: "", field: r.rule.field === "page.name" ? "view.name" : r.rule.field });
  const views = new Set(recs.filter((r) => r.rule.field === "view.name").map(key));
  return recs.filter((r) => r.rule.field !== "page.name" || !views.has(key(r))).sort((a, b) => b.variants - a.variants);
}

// viewer/src/data.ts
var isViewRule = (r) => r.kind === "trimSlash" || r.kind === "viewRename" || (r.kind === "placeholder" || r.kind === "anywhere") && (r.field === "view.name" || r.field === "page.name");
function toClaudeRecs(raw) {
  if (!Array.isArray(raw)) return [];
  const taken = /* @__PURE__ */ new Set();
  return raw.flatMap((r, i) => {
    if (!isObj2(r)) return [];
    const rules = parseRules(JSON.stringify(Array.isArray(r.rules) ? r.rules.filter(isObj2).map((x) => ({ id: newId(), enabled: true, ...x })) : [])).filter(isViewRule);
    if (!rules.length) return [];
    const base = str(r.id) || String(i);
    const id = taken.has(`claude|${base}`) ? `claude|${base}#${i}` : `claude|${base}`;
    taken.add(id);
    return [{ id, title: str(r.title), why: str(r.why), rules }];
  });
}
var isObj2 = (v) => typeof v === "object" && v !== null;
var str = (v) => typeof v === "string" ? v : "";

// viewer/src/node.ts
var isObj3 = (v) => typeof v === "object" && v !== null;
var n = (x) => x.toLocaleString("en-US");
var distinct = (frags, rules) => fieldStats(frags, rules, "view.name").length;
var names = (frags, rules) => fieldStats(frags, rules, "view.name").map((s) => s.value).sort().join("\n");
function checkSuggestions(records, claude) {
  const frags = toViewFragments(records);
  const raw = Array.isArray(claude) ? claude : [];
  const lines = [];
  let rules = [];
  let before = distinct(frags, rules);
  let shown = names(frags, rules);
  lines.push(`distinct view.name: ${n(before)}`);
  const seen = /* @__PURE__ */ new Set();
  for (const [i, r] of raw.entries()) {
    if (!isObj3(r)) {
      lines.push(`  \u2717 #${i}: not an object, dropped`);
      continue;
    }
    const id = typeof r.id === "string" && r.id ? r.id : null;
    const label = id ?? `#${i}`;
    const dup = id !== null && seen.has(id);
    if (id) seen.add(id);
    const rec = toClaudeRecs([r])[0];
    const total = Array.isArray(r.rules) ? r.rules.length : 0;
    if (!rec) {
      lines.push(`  \u2717 ${label}: no valid view rules (${total} given), dropped`);
      continue;
    }
    const into = /* @__PURE__ */ new Map();
    for (const f of cleanFragments(frags, rules)) {
      const out = cleanFragments([f], rec.rules)[0]?.view ?? null;
      if (f.view !== null && out !== null && out !== f.view) into.set(out, (into.get(out) ?? 0) + 1);
    }
    rules = normalizeRules([...rules, ...rec.rules]);
    const after = distinct(frags, rules);
    const now = names(frags, rules);
    const same = now === shown;
    const bad = total - rec.rules.length;
    const many = total > 1;
    lines.push(`  ${same || many || id === null || dup ? "\u2717" : "\u2713"} ${label}: ${n(before)} \u2192 ${n(after)}${same ? " (changes nothing)" : ""}${many ? ` (${total} rules: write one suggestion per rule)` : ""}${id === null ? " (needs a string id)" : ""}${dup ? " (duplicate id: ids must be unique)" : ""}${bad ? `, ${bad} invalid or non-view rule(s) dropped` : ""}`);
    if (into.size > 1) {
      const list = [...into].sort((a, b) => b[1] - a[1]);
      lines.push(`      becomes ${n(list.length)} names: ${list.slice(0, 6).map(([v, c]) => `${v} (${n(c)})`).join(" | ")}${list.length > 6 ? " | \u2026" : ""}`);
    }
    before = after;
    shown = now;
  }
  return lines;
}
var PLACEHOLDER = /^:[A-Za-z][A-Za-z0-9_]*:$/;
function idLike2(section) {
  const s = section.replace(/\.[a-z]{2,5}$/i, "");
  return /^\d+$/.test(s) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) || /^[0-9a-f]{8,}$/i.test(s) || /^[A-Za-z0-9_-]{5,}$/.test(s) && (s.match(/\d/g)?.length ?? 0) >= 2 && /[A-Za-z]/.test(s);
}
var pct = (a, b) => `${Math.round(100 * a / Math.max(1, b))}%`;
function slots(views) {
  const m = /* @__PURE__ */ new Map();
  for (const { value, events } of views) {
    const toks = tokenizeWhole(value, "view.name");
    let prefix = "";
    toks.forEach((t, i) => {
      if (t.kind === "seg") {
        const rest = toks.slice(i + 1).map((x) => x.text).join("");
        const k = `${prefix}\0${rest}`;
        const slot = m.get(k) ?? { prefix, rest, fillers: /* @__PURE__ */ new Map(), already: /* @__PURE__ */ new Set() };
        if (PLACEHOLDER.test(t.text)) slot.already.add(t.text);
        else slot.fillers.set(t.text, (slot.fillers.get(t.text) ?? 0) + events);
        m.set(k, slot);
      }
      prefix += t.text;
    });
  }
  return [...m.values()];
}
function parallelTrees(views) {
  const tree = /* @__PURE__ */ new Map();
  for (const { value } of views) {
    const toks = tokenizeWhole(value, "view.name");
    let prefix = "";
    toks.forEach((t, i) => {
      if (t.kind === "seg" && prefix.endsWith("/") && !PLACEHOLDER.test(t.text)) {
        const rest = toks.slice(i + 1).map((x) => x.text).join("");
        const kids = tree.get(prefix) ?? /* @__PURE__ */ new Map();
        kids.set(t.text, (kids.get(t.text) ?? /* @__PURE__ */ new Set()).add(rest));
        tree.set(prefix, kids);
      }
      prefix += t.text;
    });
  }
  const out = [];
  for (const [prefix, kids] of tree) {
    const big = [...kids].filter(([, s]) => s.size >= 3).sort((a, b) => b[1].size - a[1].size);
    const used = /* @__PURE__ */ new Set();
    for (const [lead, set] of big) {
      if (used.has(lead)) continue;
      const group = big.filter(([c, s]) => !used.has(c) && [...s].filter((x) => set.has(x)).length / Math.min(s.size, set.size) >= 0.5);
      if (group.length < 2) continue;
      group.forEach(([c]) => used.add(c));
      const shared = [...set].filter((x) => group.every(([, s]) => s.has(x))).length;
      out.push({ prefix, group: group.map(([c, s]) => [c, s.size]), shared });
    }
  }
  return out.sort((a, b) => b.shared - a.shared);
}
function digest(records, claude, top = 40) {
  const frags = toViewFragments(records);
  const rules = normalizeRules(toClaudeRecs(claude).flatMap((r) => r.rules));
  const views = fieldStats(frags, rules, "view.name");
  const pages = fieldStats(frags, rules, "page.name");
  const out = [
    `view.name: ${n(distinct(frags, []))} distinct raw, ${n(views.length)} after ${rules.length} suggested rules; page.name: ${n(pages.length)}; views: ${n(views.reduce((s, v) => s + v.events, 0))}`,
    `page.name differs from view.name on ${n(frags.filter((f) => f.page !== null && f.view !== f.page).length)} of ${n(frags.length)} view x page pairs`,
    "",
    "SLOTS: prefix * rest, filled by 3+ values (values, views, id-like share, seen-once share, top shapes, busiest values):"
  ];
  for (const s of slots(views).filter((x) => x.fillers.size >= 3).sort((a, b) => b.fillers.size - a.fillers.size).slice(0, top)) {
    const f = [...s.fillers].sort((a, b) => b[1] - a[1]);
    const shapes = /* @__PURE__ */ new Map();
    for (const [v] of f) shapes.set(similarShape(v), (shapes.get(similarShape(v)) ?? 0) + 1);
    const topShapes = [...shapes].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([sh, c]) => `${sh}\xD7${c}`).join(" ");
    out.push(`${String(f.length).padStart(6)}  ${s.prefix}*${s.rest}   ${n(f.reduce((a, [, c]) => a + c, 0))} views \xB7 id-like ${pct(f.filter(([v]) => idLike2(v)).length, f.length)} \xB7 once ${pct(f.filter(([, c]) => c === 1).length, f.length)} \xB7 ${topShapes}`);
    out.push(`        ${f.slice(0, 10).map(([v, c]) => `${v} (${n(c)})`).join(" | ")}`);
    if (s.already.size) out.push(`        already in the data here: ${[...s.already].join(", ")} (a placeholder here takes that name)`);
  }
  out.push("", "PARALLEL TREES: sibling folders with mostly the same sub-paths (variant segment candidates):");
  for (const t of parallelTrees(views).slice(0, 20))
    out.push(`  ${t.prefix}{${t.group.map(([c, k]) => `${c} ${n(k)}`).join(", ")}}  ${n(t.shared)} sub-paths in all of them`);
  out.push("", "MERGE CANDIDATES: names that differ only by case, %-encoding, extension, index page or trailing characters (views):");
  const loose = /* @__PURE__ */ new Map();
  for (const v of views) loose.set(mergeKey(v.value), [...loose.get(mergeKey(v.value)) ?? [], v]);
  [...loose.values()].filter((g) => new Set(g.map((v) => trimSlash(v.value))).size > 1).sort((a, b) => b.reduce((s, v) => s + v.events, 0) - a.reduce((s, v) => s + v.events, 0)).slice(0, top).forEach((g) => out.push(`  ${g.map((v) => `${v.value} (${n(v.events)})`).join(" | ")}`));
  out.push("", "FOLDERS with 2+ distinct next sections (children, views: busiest first):");
  const folders = /* @__PURE__ */ new Map();
  for (const { value, events } of views) {
    let prefix = "";
    for (const t of tokenizeWhole(value, "view.name")) {
      if (t.kind === "seg" && prefix.endsWith("/")) {
        const m = folders.get(prefix) ?? /* @__PURE__ */ new Map();
        m.set(t.text, (m.get(t.text) ?? 0) + events);
        folders.set(prefix, m);
      }
      prefix += t.text;
    }
  }
  [...folders].filter(([, m]) => m.size >= 2).sort((a, b) => b[1].size - a[1].size).slice(0, top).forEach(([prefix, m]) => {
    const kids = [...m].sort((a, b) => b[1] - a[1]);
    out.push(`${String(m.size).padStart(5)} ${prefix} :: ${kids.slice(0, 12).map(([k, c]) => `${k} (${n(c)})`).join(" | ")}`);
  });
  out.push("", `TOP ${top} views:`);
  for (const v of views.slice(0, top)) out.push(`${n(v.events).padStart(9)}  ${v.value}`);
  const fragsAfter = cleanFragments(frags, rules);
  const rec = recommendViews(applyRules(fragsAfter, []), fragsAfter);
  out.push("", `BUILT-IN placeholder recommendations still open (the page shows these too): ${rec.placeholders.length}`);
  for (const p of rec.placeholders.slice(0, 20)) out.push(`  ${ruleLabel(p.rule)}  (${p.variants} variants, ${n(p.before)} \u2192 ${n(p.after)})`);
  return out.join("\n");
}
export {
  checkSuggestions,
  digest
};
