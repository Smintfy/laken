import { test } from "node:test";
import assert from "node:assert/strict";
import { storedProjects } from "../../src/lib/board/storage-idb.ts";

test("stored projects come from each meta record and its key: a key that is no id is skipped, and a title that does not fit falls back", () => {
  assert.deepEqual(storedProjects([
    { key: "a", meta: { title: "Game A", edges: [], viewport: null } },
    { key: "b", meta: { title: 7 } },
    { key: "", meta: { title: "No id" } },
    { key: 3, meta: { title: "A number" } },
  ]), [{ id: "a", title: "Game A" }, { id: "b", title: "Untitled" }]);
});
