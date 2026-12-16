import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_VERSIONS, TYPING_SESSION_MS, written } from "../../src/lib/board/versions.ts";
import type { Written } from "../../src/lib/board/versions.ts";

const EMPTY: Written = { source: "", versions: [], wrote: null };

test("each write by the model or an agent keeps the art it replaces, with who wrote it and when; the first art and a write that changes nothing keep nothing", () => {
  const first = written(EMPTY, "a", "model", 1);
  assert.deepEqual(first, { source: "a", versions: [], wrote: { by: "model", at: 1 } });
  assert.equal(written(first, "a", "agent", 2), first);
  const second = written(first, "b", "agent", 2);
  assert.deepEqual(second, { source: "b", versions: [{ source: "a", by: "model", at: 1 }], wrote: { by: "agent", at: 2 } });
  assert.deepEqual(written(second, "c", "model", 3).versions, [{ source: "a", by: "model", at: 1 }, { source: "b", by: "agent", at: 2 }]);
});

test("the user's typing keeps the art once per session: a keystroke within five minutes of the last one moves only the time", () => {
  const drawn: Written = { source: "a", versions: [], wrote: { by: "agent", at: 0 } };
  const typed = written(drawn, "ab", "user", 1000);
  const more = written(typed, "abc", "user", 1000 + TYPING_SESSION_MS - 1);
  const later = written(more, "abcd", "user", 1000 + 2 * TYPING_SESSION_MS);
  assert.deepEqual(more, { source: "abc", versions: [{ source: "a", by: "agent", at: 0 }], wrote: { by: "user", at: 1000 + TYPING_SESSION_MS - 1 } });
  assert.deepEqual(later.versions, [{ source: "a", by: "agent", at: 0 }, { source: "abc", by: "user", at: 1000 + TYPING_SESSION_MS - 1 }]);
  assert.deepEqual(written(more, "x", "agent", 1001).versions.at(-1), { source: "abc", by: "user", at: 1000 + TYPING_SESSION_MS - 1 });
});

test("art saved before versions were kept is kept by no one at no time; a node keeps only its last twenty", () => {
  assert.deepEqual(written({ source: "old", versions: [], wrote: null }, "new", "user", 5).versions, [{ source: "old", by: null, at: null }]);
  let art = EMPTY;
  for (let i = 0; i <= MAX_VERSIONS + 1; i++) { art = written(art, `v${i}`, "agent", i); }
  assert.deepEqual([art.source, art.versions.length, art.versions[0].source, art.versions.at(-1)?.source], [`v${MAX_VERSIONS + 1}`, 20, "v1", `v${MAX_VERSIONS}`]);
});
