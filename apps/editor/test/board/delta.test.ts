import assert from "node:assert/strict";
import { test } from "node:test";
import { applyDelta, diffDocs, lightDoc, lighten } from "../../src/lib/board/delta.ts";
import { EMPTY_BOARD, FIRST_PAGE, toPageId, toSlotName } from "../../src/lib/board/doc.ts";
import type { BoardDoc } from "../../src/lib/board/doc.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import { session } from "./sessions.ts";
import { art, id, say, sound, take } from "./support.ts";

test("a board's delta applied to it gives the next board, and applied twice gives the same", () => {
  for (let seed = 1; seed <= 40; seed++) {
    const docs = session(seed, 120);
    for (let i = 1; i < docs.length; i++) {
      const [a, b] = [docs[i - 1], docs[i]];
      const delta = diffDocs(a, b);
      if (delta === null) {
        assert.deepEqual(a, b, `seed ${seed} step ${i}: no delta between different boards`);
        continue;
      }
      const once = applyDelta(a, delta);
      assert.deepEqual(once, b, `seed ${seed} step ${i}`);
      assert.deepEqual(applyDelta(once, delta), b, `seed ${seed} step ${i}: twice`);
    }
  }
});

test("a tab's board, sent each delta lightened, stays the board the host holds, lightened", () => {
  for (let seed = 1; seed <= 40; seed++) {
    const docs = session(seed, 120);
    let tab = lightDoc(docs[0]);
    for (let i = 1; i < docs.length; i++) {
      const delta = diffDocs(docs[i - 1], docs[i]);
      const light = delta && lighten(delta);
      if (light) { tab = applyDelta(tab, light); }
      assert.deepEqual(tab, lightDoc(docs[i]), `seed ${seed} step ${i}`);
    }
  }
});

test("a move sends only the position, and a model's step sends the turn's digest, never the turn", () => {
  const doc = reduce(EMPTY_BOARD, { type: "node/add", node: art("a", { source: "big art" }) });
  const moved = reduce(doc, { type: "node/move", id: id("a"), position: { x: 5, y: 6 } });
  assert.deepEqual(lighten(diffDocs(doc, moved) ?? assert.fail("no delta")), { added: [], patched: [{ id: id("a"), kind: "art", position: { x: 5, y: 6 } }], removed: [], slots: [], unslot: [] });

  const turn = [say("user", "draw a cat", "u1"), say("assistant", "Here is the cat.", "a1")];
  const stepped = reduce(doc, { type: "art/patch", id: id("a"), patch: { turn, versions: [{ source: "old", by: "user", at: 1 }] } });
  assert.deepEqual(lighten(diffDocs(doc, stepped) ?? assert.fail("no delta"))?.patched, [{ id: id("a"), kind: "art", data: { digest: { messages: 2, model: "Claude Opus 5.5", reply: "Here is the cat.", prompt: "draw a cat" } } }]);

  const versioned = reduce(doc, { type: "art/patch", id: id("a"), patch: { versions: [{ source: "old", by: "user", at: 1 }] } });
  assert.equal(lighten(diffDocs(doc, versioned) ?? assert.fail("no delta")), null);
});

const sent = (before: BoardDoc, after: BoardDoc) => lighten(diffDocs(before, after) ?? assert.fail("no delta"));

test("a tab is sent a page that was added or renamed with all the pages, a node's new page without its art, and a component's mark alone", () => {
  const ui = { id: toPageId("ui"), title: "UI" };
  const doc = reduce(EMPTY_BOARD, { type: "node/add", node: art("a", { source: "big art" }) });
  const paged = reduce(doc, { type: "page/add", page: ui });
  assert.deepEqual(sent(doc, paged), { pages: [FIRST_PAGE, ui], added: [], patched: [], removed: [], slots: [], unslot: [] });
  const moved = reduce(paged, { type: "node/page", page: ui.id, nodes: [{ id: id("a"), position: { x: 0, y: 0 } }] });
  assert.deepEqual(sent(paged, moved), { added: [], patched: [{ id: id("a"), kind: "art", page: "ui" }], removed: [], slots: [], unslot: [] });
  const marked = reduce(moved, { type: "art/component", id: id("a"), component: true });
  assert.deepEqual(sent(moved, marked)?.patched, [{ id: id("a"), kind: "art", data: { component: true } }]);
  assert.deepEqual(lightDoc(marked).nodes[id("a")], { id: id("a"), kind: "art", page: "ui", position: { x: 0, y: 0 }, data: { title: "a", source: "big art", component: true, unseen: false, preview: null, built: null, lastRun: null, wrote: null, colors: null, digest: { messages: 0, model: "Claude Opus 5.5", reply: null, prompt: null } } });
});

test("a tab is sent a sound's slot, and the copy a deleted sound keeps, with the take's id and facts and never its WAV", () => {
  const beep = take("t1");
  const doc = reduce(reduce(EMPTY_BOARD, { type: "node/add", node: sound("coin", { take: beep }) }), { type: "slot/fill", name: toSlotName("coin"), node: id("coin") });
  const gone = reduce(doc, { type: "node/remove", id: id("coin") });
  const kept = { kind: "sound", node: id("coin"), kept: { title: "coin", take: { id: "t1", facts: beep.facts } } };
  assert.deepEqual(sent(doc, gone)?.slots, [{ name: "coin", kind: "sound", fill: kept }]);
  assert.deepEqual(lightDoc(gone).slots, [{ name: "coin", kind: "sound", fill: kept }]);
});
