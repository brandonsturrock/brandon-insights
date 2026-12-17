import test from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error plain .mjs script without types
import { buildHtml, readRecords } from "../scripts/build-html.mjs";

test("dtctl result-file output: records come from the JSONL file with hoisted constant columns merged back", () => {
  const envelope = JSON.stringify({ ok: true, result: { kind: "result-file", path: "/x.jsonl", constant: { pageSources: [null] } } });
  const recs = readRecords(envelope, () => '{"count":"2","user_action.name":"a"}\n{"count":"1","user_action.name":"b","pageSources":["/"]}\n');
  assert.deepEqual(recs, [{ pageSources: [null], count: "2", "user_action.name": "a" }, { pageSources: ["/"], count: "1", "user_action.name": "b" }]);
  assert.deepEqual(readRecords(JSON.stringify({ result: { records: [{ a: 1 }] } })), [{ a: 1 }]);
  assert.deepEqual(readRecords('{"a":1}\n{"a":2}'), [{ a: 1 }, { a: 2 }]);
});

test("one-record JSONL is one record", () => {
  assert.deepEqual(readRecords('{"view.name":"/a","count":1}\n'), [{ "view.name": "/a", count: 1 }]);
  assert.throws(() => readRecords('{"ok":false,"error":"x"}'));
});

test("embedded data and bundle cannot close their <script> early", () => {
  const html: string = buildHtml(
    { records: [{ "user_action.name": "x</script><script>alert(1)</script>" }], frontend: "F<b>", environment: "e", from: "f", to: "t", generatedAt: "g" },
    'var s = "</script>";',
    "",
  );
  assert.equal(html.match(/<\/script>/g)?.length, 2); // only the two real closing tags
  assert.match(html, /<title>F&lt;b&gt; · view names<\/title>/);
  const data: unknown = JSON.parse(/<script id="uae-data" type="application\/json">(.*?)<\/script>/s.exec(html)?.[1] ?? "");
  assert.deepEqual((data as { records: unknown[] }).records, [{ "user_action.name": "x</script><script>alert(1)</script>" }]);
});
