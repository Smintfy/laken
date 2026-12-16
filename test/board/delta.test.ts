import assert from "node:assert/strict";
import { test } from "node:test";
import { applyDelta, diffDocs, lightDoc, lighten } from "../../src/lib/board/delta.ts";
import { EMPTY_BOARD, toEdgeId, toSlotName } from "../../src/lib/board/doc.ts";
import type { BoardDoc, NodeId } from "../../src/lib/board/doc.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import type { BoardAction } from "../../src/lib/board/reduce.ts";
import { art, baseEdge, id, say, style, talk } from "./support.ts";

/** A small seeded generator, so a failing sequence can be run again. */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d_2b_79_f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A random action on `doc`, which may not fit it: reduce throws for those, and they are skipped. */
function anyAction(doc: BoardDoc, next: () => number, n: number): BoardAction {
  const pick = <T>(items: ReadonlyArray<T>): T => items[Math.floor(next() * items.length)];
  const ids = Object.values(doc.nodes).map((node) => node.id);
  const arts = ids.filter((nid) => doc.nodes[nid].kind === "art");
  const some = (): NodeId => (ids.length > 0 ? pick(ids) : id("none"));
  const someArt = (): NodeId => (arts.length > 0 ? pick(arts) : id("none"));
  const name = toSlotName(pick(["hero", "Hero", "tiles", "door"]));
  switch (pick(["add", "add", "child", "style", "move", "title", "source", "turn", "versions", "preview", "text", "remove", "edge", "unedge", "rename", "folder", "slot", "fill", "clear", "unslot", "reslot"])) {
    case "add": return { type: "node/add", node: art(`a${n}`) };
    case "child": {
      const parent = someArt();
      return { type: "node/add", node: art(`c${n}`), edges: [baseEdge(parent, `c${n}`)] };
    }
    case "style": return { type: "node/add", node: style(`s${n}`) };
    case "move": return { type: "node/move", id: some(), position: { x: Math.round(next() * 900), y: Math.round(next() * 900) } };
    case "title": return { type: "art/patch", id: someArt(), patch: { title: `t${n}` } };
    case "source": return { type: "art/patch", id: someArt(), patch: { source: `art ${n}`, wrote: { by: "model", at: n } } };
    case "turn": return { type: "art/patch", id: someArt(), patch: { turn: [...talk(`x${n}`), say("assistant", `reply ${n}`, `r${n}`)] } };
    case "versions": return { type: "art/patch", id: someArt(), patch: { versions: [{ source: `old ${n}`, by: "user", at: n }] } };
    case "preview": return { type: "art/patch", id: someArt(), patch: { preview: { asset: "a", w: 1, h: 1, png: new Uint8Array([n % 256]) }, built: { assets: 1, errors: 0 } } };
    case "text": {
      const styles = ids.filter((nid) => doc.nodes[nid].kind === "style");
      return { type: "style/patch", id: styles.length > 0 ? pick(styles) : id("none"), patch: { text: `look ${n}` } };
    }
    case "remove": return { type: "node/remove", id: some() };
    case "edge": return { type: "edge/add", edge: { id: toEdgeId(`e${n}`), from: { node: someArt(), port: "art" }, to: { node: someArt(), port: "uses" } } };
    case "unedge": return { type: "edge/remove", id: doc.edges.length > 0 ? pick(doc.edges).id : toEdgeId("none") };
    case "rename": return { type: "board/rename", title: `board ${n}` };
    case "folder": return { type: "export/folder", folder: pick(["", "assets", "assets/sprites"]) };
    case "slot": return { type: "slot/add", name };
    case "fill": return { type: "slot/fill", name, node: someArt(), asset: "a" };
    case "clear": return { type: "slot/clear", name };
    case "unslot": return { type: "slot/remove", name };
    default: return { type: "slot/rename", name, to: toSlotName(`${name}2`) };
  }
}

/** The documents a random session goes through, with jumps back to earlier ones as undo makes. */
function session(seed: number, steps: number): Array<BoardDoc> {
  const next = random(seed);
  const docs: Array<BoardDoc> = [EMPTY_BOARD];
  let doc = EMPTY_BOARD;
  for (let n = 0; n < steps; n++) {
    if (docs.length > 3 && next() < 0.08) {
      doc = docs[Math.floor(next() * docs.length)];
      docs.push(doc);
      continue;
    }
    try {
      doc = reduce(doc, anyAction(doc, next, n));
    } catch {
      continue;
    }
    docs.push(doc);
  }
  return docs;
}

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
  assert.deepEqual(lighten(diffDocs(doc, stepped) ?? assert.fail("no delta"))?.patched, [{ id: id("a"), kind: "art", data: { digest: { messages: 2, model: "Claude Opus 5.5", reply: "Here is the cat." } } }]);

  const versioned = reduce(doc, { type: "art/patch", id: id("a"), patch: { versions: [{ source: "old", by: "user", at: 1 }] } });
  assert.equal(lighten(diffDocs(doc, versioned) ?? assert.fail("no delta")), null);
});
