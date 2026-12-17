import test from "node:test";
import assert from "node:assert/strict";
import { loadRules, saveRules, toClaudeRecs, type Embedded } from "../viewer/src/data.ts";
import { checkSuggestions } from "../viewer/src/node.ts";
import type { Rule } from "../lib/rules.ts";

const store = new Map<string, string>();
Object.assign(globalThis, { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } });

const d: Embedded = { environment: "e", frontend: "f", timeframe: { from: "", to: "" }, generatedAt: "B", fragments: [], claude: [] };
const ph = (prefix: string): Rule => ({ id: prefix, enabled: true, kind: "placeholder", field: "view.name", prefix, name: "id" });

test("rules saved before Restore/Discard keep the earlier build's rules", () => {
  saveRules(d, [ph("/a/")], { build: "A", rules: [ph("/b/"), ph("/c/")] });
  const now = loadRules(d);
  assert.equal(now.rules.length, 1);
  assert.equal(now.earlier?.build, "A");
  assert.equal(now.earlier?.rules.length, 2);
  const next = loadRules({ ...d, generatedAt: "C" });
  assert.deepEqual(next.rules, []);
  assert.equal(next.earlier?.build, "B");
  assert.equal(next.earlier?.rules.length, 1);
});

test("Claude suggestions: non-view rules dropped, ids unique", () => {
  const p = (prefix: string) => ({ kind: "placeholder", field: "view.name", prefix, name: "id" });
  const recs = toClaudeRecs([
    { id: "a", rules: [p("/a/")] },
    { id: "a", rules: [p("/b/")] },
    { rules: [p("/c/")] },
    { id: "r", rules: [{ kind: "rename", from: [{ type: "t", name: "n" }], to: "x" }] },
  ]);
  assert.deepEqual(recs.map((r) => r.id), ["claude|a", "claude|a#1", "claude|2"]);
});

test("the checker checks a suggestion without an id instead of dropping it", () => {
  const records = [{ "view.name": "/p/1", "page.name": "/p/1", count: 1 }, { "view.name": "/p/2", "page.name": "/p/2", count: 1 }];
  const lines = checkSuggestions(records, [{ rules: [{ kind: "placeholder", field: "view.name", prefix: "/p/", name: "id" }] }]);
  assert.ok(lines.some((l) => /✗ #0: 2 → 1 .*needs a string id/.test(l)), lines.join("\n"));
  assert.ok(!lines.some((l) => l.includes("dropped")));
});
