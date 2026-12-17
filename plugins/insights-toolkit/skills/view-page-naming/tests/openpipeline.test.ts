import test from "node:test";
import assert from "node:assert/strict";
import { toOpenPipeline } from "../lib/openpipeline.ts";
import { applyPlaceholder } from "../lib/rules.ts";

const SCOPE = 'characteristics.has_user_action == true and frontend.name == "Astro"';
const VIEWS = 'frontend.name == "Astro"'; // view/page rules match every event, not only user actions

test("url.path placeholder: loose matchesValue matcher, exact matchesPattern gate + anchored parse in the processor", () => {
  const op = toOpenPipeline({ id: "p", enabled: true, kind: "placeholder", field: "url.path", prefix: "/orders/", name: "order_id" }, "Astro");
  assert.deepEqual(op, [{
    matcher: `${SCOPE} and matchesValue(url.path, "/orders/*")`,
    processor:
      `fieldsAdd url.path = if(matchesPattern(url.path, "'/orders/' [^/ ?&=#]+ LD?"), ` +
      `concat("/orders/:order_id:", coalesce(parse(url.path, "'/orders/' [^/ ?&=#]+:sec LD?:rest")[rest], "")), else: url.path)`,
  }]);
});

test("view.name placeholder also rewrites view.source.name; quotes are escaped for DPL and DQL", () => {
  const [op] = toOpenPipeline({ id: "p", enabled: true, kind: "placeholder", field: "view.name", prefix: "it's/", name: "x" }, "Astro");
  assert.equal(op.matcher, `${VIEWS} and (${["view.name", "view.source.name", "page.name", "page.source.name"].map((f) => `matchesValue(${f}, "it's/*")`).join(" or ")})`);
  assert.match(op.processor, /matchesPattern\(view\.name, "'it\\\\'s\/' /);
  assert.match(op.processor, /^fieldsAdd view\.name = if\(.*\),\n {2}view\.source\.name = if\(/);
});

test("split: matcher pins type + name + destination present, processor builds the name with concat", () => {
  const op = toOpenPipeline({ id: "s", enabled: true, kind: "split", type: "soft_navigation", name: "click on  on /", by: "view.name", to: "Navigate to {view.name}" }, "Astro");
  assert.deepEqual(op, [{
    matcher: `${SCOPE} and user_action.type == "soft_navigation" and user_action.name == "click on  on /" and isNotNull(view.name)`,
    processor: 'fieldsAdd user_action.name = concat("Navigate to ", view.name)',
  }]);
});

test("rename/merge: matcher ORs each (type, name) source, processor sets the fixed name", () => {
  const op = toOpenPipeline({ id: "r", enabled: true, kind: "rename", from: [{ type: "soft_navigation", name: "a" }, { type: "soft_navigation", name: 'b "q"' }], to: "Logout" }, "Astro");
  assert.deepEqual(op, [{
    matcher: `${SCOPE} and ((user_action.type == "soft_navigation" and user_action.name == "a") or (user_action.type == "soft_navigation" and user_action.name == "b \\"q\\""))`,
    processor: 'fieldsAdd user_action.name = "Logout"',
  }]);
});

test("path split: one processor per new name, its paths OR'd", () => {
  const ops = toOpenPipeline({
    id: "p", enabled: true, kind: "pathSplit", type: "same_view", name: "click on submitButton on /instruments/:id:",
    names: { "/trade/long/buy": "Long buy", "/trade/buy": "Buy", "/trade/buy/v2": "Buy" },
  }, "Astro");
  const action = 'user_action.type == "same_view" and user_action.name == "click on submitButton on /instruments/:id:"';
  assert.deepEqual(ops, [
    { matcher: `${SCOPE} and ${action} and url.path == "/trade/long/buy"`, processor: 'fieldsAdd user_action.name = "Long buy"' },
    { matcher: `${SCOPE} and ${action} and (url.path == "/trade/buy" or url.path == "/trade/buy/v2")`, processor: 'fieldsAdd user_action.name = "Buy"' },
  ]);
});

test("an ID placeholder spells out its shape in the gate and captures it as one group in parse()", () => {
  const [op] = toOpenPipeline({ id: "d", enabled: true, kind: "placeholder", field: "view.name", prefix: "/releases/", name: "release_id", digits: "0-0-0" }, "Astro");
  assert.match(op.processor, /matchesPattern\(view\.name, "'\/releases\/' \(\[0-9\]\+ '-' \[0-9\]\+ '-' \[0-9\]\+\) LD\?"\)/);
  assert.match(op.processor, /parse\(view\.name, "'\/releases\/' \(\[0-9\]\+ '-' \[0-9\]\+ '-' \[0-9\]\+\):sec LD\?:rest"\)\[rest\]/);
});

test("a shaped section must be the whole section: en, not common or en.html", () => {
  const [op] = toOpenPipeline({ id: "s", enabled: true, kind: "placeholder", field: "url.path", prefix: "/content/alc/", name: "lang", shape: "aa" }, "Astro");
  assert.match(op.processor, /matchesPattern\(url\.path, "'\/content\/alc\/' \(\[a-z\]\{2\}\) \(\[\/ \?&=#\] LD\?\)\?"\)/);
});

test("except: the generic page keeps its name (in() checked in Grail)", () => {
  const [op] = toOpenPipeline({ id: "e", enabled: true, kind: "placeholder", field: "url.path", prefix: "/v/", name: "game", shape: "w.aaaa", except: ["game.html"] }, "Astro");
  assert.ok(op.processor.includes(`[sec], array("game.html")), concat("/v/:game:"`), op.processor);
  assert.ok(op.processor.includes(") and not in(parse(url.path, "), op.processor);
});

test("anywhere: replacePattern twice for /en/fr/, then the end of the value", () => {
  const [op] = toOpenPipeline({ id: "a", enabled: true, kind: "anywhere", field: "url.path", values: ["en", "fr"], name: "lang" }, "Astro");
  assert.equal(op.matcher, `${SCOPE} and (matchesValue(url.path, "*/en*") or matchesValue(url.path, "*/fr*"))`);
  const mid = (x: string) => `replacePattern(${x}, "'/' ('en' | 'fr') '/'", "/:lang:/")`;
  assert.equal(op.processor, `fieldsAdd url.path = replacePattern(${mid(mid("url.path"))}, "'/' ('en' | 'fr') EOS", "/:lang:")`);
});

test("view rename: matcher ORs the old names on view/page names and their sources, processor rewrites all four", () => {
  const [op] = toOpenPipeline({ id: "v", enabled: true, kind: "viewRename", field: "view.name", from: ["/a+", "/A"], to: "/a" }, "Astro");
  const fields = ["view.name", "view.source.name", "page.name", "page.source.name"];
  const isOld = (f: string) => `(${f} == "/a+" or ${f} == "/A")`;
  assert.equal(op.matcher, `${VIEWS} and (${fields.map(isOld).join(" or ")})`);
  assert.equal(op.processor, `fieldsAdd ${fields.map((f) => `${f} = if(${isOld(f)}, "/a", else: ${f})`).join(",\n  ")}`);
});

test("capture: event_properties.<name> from view.name / page.name (not sources), in the same fieldsAdd as the rewrite", () => {
  const [a] = toOpenPipeline({ id: "l", enabled: true, kind: "anywhere", field: "view.name", values: ["en", "fr"], name: "lang", capture: "language" }, "Astro");
  const one = (f: string, v: string) => `if(contains(${f}, "/${v}/") or endsWith(${f}, "/${v}"), "${v}")`;
  assert.ok(a.processor.startsWith(`fieldsAdd event_properties.language = coalesce(coalesce(${one("view.name", "en")}, ${one("view.name", "fr")}), coalesce(${one("page.name", "en")}, ${one("page.name", "fr")})),\n  view.name = `));
  const [p] = toOpenPipeline({ id: "p", enabled: true, kind: "placeholder", field: "url.path", prefix: "/orders/", name: "order_id", capture: "order" }, "Astro");
  assert.match(p.processor, /^fieldsAdd event_properties\.order = if\(matchesPattern\(url\.path, "'\/orders\/' \[\^\/ \?&=#\]\+ LD\?"\), parse\(url\.path, "'\/orders\/' \[\^\/ \?&=#\]\+:sec LD\?:rest"\)\[sec\]\),\n {2}url\.path = /);
  assert.doesNotMatch(toOpenPipeline({ id: "q", enabled: true, kind: "placeholder", field: "url.path", prefix: "/o/", name: "o" }, "Astro")[0].processor, /event_properties/);
});

test("tail placeholder: the rest of the value is dropped, in the processor and the preview", () => {
  const rule = { id: "t", enabled: true, kind: "placeholder" as const, field: "view.name" as const, prefix: "/c/details/", name: "contact", tail: true };
  const [op] = toOpenPipeline(rule, "Astro");
  assert.match(op.processor, /^fieldsAdd view\.name = if\(matchesPattern\(view\.name, "'\/c\/details\/' \[\^\/ \]\+ LD\?"\), "\/c\/details\/:contact:", else: view\.name\)/);
  assert.equal(applyPlaceholder(rule, "/c/details/[bean[id=1, email=x]]/wicket:1"), "/c/details/:contact:");
});

test("trimSlash: one processor over the four view/page fields, root kept (as checked in Grail)", () => {
  const [op] = toOpenPipeline({ id: "t", enabled: true, kind: "trimSlash" }, "Astro");
  assert.match(op.matcher, /\(endsWith\(view\.name, "\/"\) and view\.name != "\/"\) or \(endsWith\(view\.source\.name, "\/"\) and view\.source\.name != "\/"\)/);
  assert.match(op.processor, /view\.name = if\(matchesPattern\(view\.name, "'\/'\+"\), "\/", else: replacePattern\(view\.name, "'\/'\+ EOS", ""\)\)/);
});
