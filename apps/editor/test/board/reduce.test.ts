import { test } from "node:test";
import assert from "node:assert/strict";
import { FIRST_PAGE, FIRST_PAGE_ID, toEdgeId, toPageId, toSlotName } from "../../src/lib/board/doc.ts";
import type { BoardDoc } from "../../src/lib/board/doc.ts";
import { baseOf } from "../../src/lib/board/graph.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import { thread } from "../../src/lib/board/thread.ts";
import { art, artData, baseEdge, board, componentEdge, id, say, sound, style, styleEdge, styled, take, talk, usesEdge } from "./support.ts";

const doc = board([art("root")], [art("a"), "root"], [art("a1"), "a"], [art("b"), "root"], [art("solo")]);

test("rename, move and patch change what they name, and return the same board when nothing changes", () => {
  assert.equal(reduce(doc, { type: "board/rename", title: "Mine" }).title, "Mine");
  assert.equal(reduce(doc, { type: "board/rename", title: "Untitled" }), doc);

  const moved = reduce(doc, { type: "node/move", id: id("a"), position: { x: 5, y: 6 } });
  assert.deepEqual(moved.nodes[id("a")].position, { x: 5, y: 6 });
  assert.equal(moved.nodes[id("b")], doc.nodes[id("b")]);
  assert.equal(moved.edges, doc.edges);
  assert.equal(reduce(doc, { type: "node/move", id: id("a"), position: { x: 0, y: 0 } }), doc);

  const patched = reduce(doc, { type: "art/patch", id: id("a"), patch: { source: "x", unseen: true } });
  assert.deepEqual(patched.nodes[id("a")], art("a", { source: "x", unseen: true }));
  assert.equal(reduce(doc, { type: "art/patch", id: id("a"), patch: { source: "", unseen: false } }), doc);
});

test("moving or patching a node that is gone does nothing, because async work can outlive its node", () => {
  assert.equal(reduce(doc, { type: "node/move", id: id("gone"), position: { x: 1, y: 1 } }), doc);
  assert.equal(reduce(doc, { type: "art/patch", id: id("gone"), patch: { source: "x" } }), doc);
  assert.equal(reduce(doc, { type: "node/remove", id: id("gone") }), doc);
  assert.equal(reduce(doc, { type: "edge/remove", id: toEdgeId("nope") }), doc);
});

test("style/patch changes a style, and returns the same board for an art node, a missing one, or equal values", () => {
  const doc = styled({ text: "16x16" });
  const patched = reduce(doc, { type: "style/patch", id: id("look"), patch: { title: "Kairosoft", text: "32x32, no outline" } });
  assert.deepEqual(patched.nodes[id("look")], style("look", { title: "Kairosoft", text: "32x32, no outline" }));
  assert.equal(reduce(doc, { type: "style/patch", id: id("look"), patch: { title: "look", text: "16x16" } }), doc);
  assert.equal(reduce(doc, { type: "style/patch", id: id("chef"), patch: { text: "x" } }), doc);
  assert.equal(reduce(doc, { type: "style/patch", id: id("gone"), patch: { text: "x" } }), doc);
  assert.equal(reduce(doc, { type: "art/patch", id: id("look"), patch: { source: "x" } }), doc);
});

test("art/component marks an art node or takes the mark away, and returns the same board for a style, a missing node, or no change", () => {
  const marked = reduce(doc, { type: "art/component", id: id("a"), component: true });
  assert.deepEqual([marked.nodes[id("a")], marked.nodes[id("b")] === doc.nodes[id("b")], marked.edges === doc.edges], [art("a", { component: true }), true, true]);
  assert.deepEqual(reduce(marked, { type: "art/component", id: id("a"), component: false }).nodes[id("a")], art("a"));
  assert.equal(reduce(marked, { type: "art/component", id: id("a"), component: true }), marked);
  assert.equal(reduce(doc, { type: "art/component", id: id("gone"), component: true }), doc);
  const drawn = styled();
  assert.equal(reduce(drawn, { type: "art/component", id: id("look"), component: true }), drawn);
});

test("removing a component keeps each new piece made from it with its art and only its own conversation; only the edge from it goes", () => {
  const hero = art("hero", { source: "h", turn: talk("hero"), component: true });
  const knight = art("knight", { source: "k", turn: talk("knight") });
  const doc = reduce(board([hero]), { type: "node/add", node: knight, edges: [componentEdge("hero", "knight")] });
  assert.deepEqual([baseOf(doc, id("knight")), thread(doc, id("knight"))], [null, talk("knight")]);
  const gone = reduce(doc, { type: "node/remove", id: id("hero") });
  assert.deepEqual([gone.nodes[id("knight")], gone.edges, thread(gone, id("knight"))], [knight, [], talk("knight")]);
});

test("removing a style keeps the art drawn in it, which loses only the edge from it and keeps its thread", () => {
  let doc = reduce(styled(), { type: "art/patch", id: id("chef"), patch: { turn: talk("chef") } });
  doc = reduce(doc, { type: "node/add", node: art("knight", { turn: talk("knight") }), edges: [styleEdge("look", "knight")] });
  doc = reduce(doc, { type: "node/add", node: art("taller", { turn: talk("taller") }), edges: [baseEdge("chef", "taller")] });
  const next = reduce(doc, { type: "node/remove", id: id("look") });
  assert.deepEqual([Object.keys(next.nodes), next.edges], [["chef", "knight", "taller"], [baseEdge("chef", "taller")]]);
  assert.deepEqual(["chef", "knight", "taller"].map((n) => thread(next, id(n))), [talk("chef"), talk("knight"), talk("chef", "taller")]);
});

test("node/add wires the new node's inputs together with the node", () => {
  const next = reduce(doc, { type: "node/add", node: art("a2"), edges: [baseEdge("a", "a2"), usesEdge("b", "a2"), usesEdge("solo", "a2")] });
  assert.deepEqual(next.edges.slice(-3), [baseEdge("a", "a2"), usesEdge("b", "a2"), usesEdge("solo", "a2")]);
  assert.deepEqual(next.nodes[id("a2")], art("a2"));
  assert.equal(reduce(doc, { type: "node/add", node: art("a2") }).edges, doc.edges);
  assert.throws(() => reduce(doc, { type: "node/add", node: art("a2"), edges: [baseEdge("a", "a2"), baseEdge("a", "b")] }), /must lead into the node it is added with/);
});

test("an input that takes one edge refuses a second; `uses` takes one from each node", () => {
  const looks = reduce(reduce(doc, { type: "node/add", node: style("s1") }), { type: "node/add", node: style("s2") });
  assert.throws(() => reduce(looks, { type: "node/add", node: art("c"), edges: [styleEdge("s1", "c"), styleEdge("s2", "c")] }), /edge s2~>c leads into 'style', which is already connected/);
  const used = reduce(doc, { type: "node/add", node: art("c"), edges: [usesEdge("a", "c")] });
  assert.deepEqual(reduce(used, { type: "edge/add", edge: usesEdge("b", "c") }).edges.slice(-2), [usesEdge("a", "c"), usesEdge("b", "c")]);
  assert.throws(() => reduce(used, { type: "edge/add", edge: { ...usesEdge("a", "c"), id: toEdgeId("again") } }), /edge again leads into 'uses', which is already connected/);
});

test("removing a node whose art another was made with keeps that node and drops the edge between them", () => {
  const next = reduce(reduce(doc, { type: "node/add", node: art("room"), edges: [baseEdge("b", "room"), usesEdge("solo", "room")] }), { type: "node/remove", id: id("solo") });
  assert.deepEqual([Object.keys(next.nodes), next.edges.slice(-1)], [["root", "a", "a1", "b", "room"], [baseEdge("b", "room")]]);
});

const chain = board([art("1", { turn: talk("1") })], [art("2", { turn: talk("2") }), "1"], [art("3", { turn: talk("3") }), "2"], [art("4", { turn: talk("4") }), "3"], [art("5", { turn: talk("5") }), "4"]);

test("removing the middle of a chain takes only that node and its edges; the next node becomes a head with the same thread", () => {
  const next = reduce(chain, { type: "node/remove", id: id("3") });
  assert.deepEqual([Object.keys(next.nodes), next.edges], [["1", "2", "4", "5"], [baseEdge("1", "2"), baseEdge("4", "5")]]);
  assert.deepEqual([baseOf(next, id("4")), artData(next, id("4")).inherited, artData(next, id("5")).inherited], [null, talk("1", "2", "3"), []]);
  assert.deepEqual([thread(next, id("4")), thread(next, id("5"))], [talk("1", "2", "3", "4"), talk("1", "2", "3", "4", "5")]);
});

test("removing a node with several children makes each of them a head that keeps the whole conversation before it", () => {
  const forked = reduce(chain, { type: "node/add", node: art("3b", { turn: talk("3b") }), edges: [baseEdge("2", "3b")] });
  const next = reduce(forked, { type: "node/remove", id: id("2") });
  assert.deepEqual(next.edges, [baseEdge("3", "4"), baseEdge("4", "5")]);
  assert.deepEqual(["3", "3b"].map((n) => [artData(next, id(n)).inherited, thread(next, id(n))]), [
    [talk("1", "2"), talk("1", "2", "3")],
    [talk("1", "2"), talk("1", "2", "3b")],
  ]);
  assert.deepEqual(thread(next, id("5")), talk("1", "2", "3", "4", "5"));
});

test("edges into a lineage input are neither drawn nor removed by hand", () => {
  assert.throws(() => reduce(doc, { type: "edge/add", edge: baseEdge("solo", "root") }), /'base' is set when the node is made and cannot be rewired/);
  assert.throws(() => reduce(doc, { type: "edge/remove", id: baseEdge("root", "a").id }), /is a node's lineage; it goes only with the node/);
});

test("no node takes its own art: an edge from a node into itself is refused, added with the node or drawn by hand", () => {
  assert.throws(() => reduce(doc, { type: "node/add", node: art("c"), edges: [usesEdge("c", "c")] }), /edge c=>c would make a loop/);
  assert.throws(() => reduce(doc, { type: "edge/add", edge: usesEdge("solo", "solo") }), /edge solo=>solo would make a loop/);
  assert.throws(() => reduce(reduce(doc, { type: "edge/add", edge: usesEdge("solo", "b") }), { type: "edge/add", edge: usesEdge("b", "solo") }), /edge b=>solo would make a loop/);
});

test("anything that would corrupt the board throws", () => {
  assert.throws(() => reduce(doc, { type: "node/add", node: art("a") }), /node a is already on the board/);
  assert.throws(() => reduce(doc, { type: "node/add", node: art("c"), edges: [baseEdge("gone", "c")] }), /names a node that is not on the board/);
  assert.throws(() => reduce(doc, { type: "node/add", node: art("c"), edges: [{ ...baseEdge("a", "c"), from: { node: id("a"), port: "nope" } }] }), /names a port its node does not have/);
  assert.throws(() => reduce(doc, { type: "edge/add", edge: baseEdge("gone", "solo") }), /names a node that is not on the board/);
  assert.throws(() => reduce(doc, { type: "edge/add", edge: baseEdge("root", "a") }), /edge root->a is already on the board/);
});

test("a node's thread is the turn of every node from its root down to it", () => {
  let next = doc;
  for (const [node, text] of [["root", "draw a cat"], ["a", "make it orange"], ["a1", "add a hat"], ["b", "make it blue"]] as const) {
    next = reduce(next, { type: "art/patch", id: id(node), patch: { turn: [say("user", text), say("assistant", `ok: ${text}`)] } });
  }
  const texts = (node: string) => thread(next, id(node)).map((m) => (m.parts[0].type === "text" ? m.parts[0].text : ""));
  assert.deepEqual(texts("a1"), ["draw a cat", "ok: draw a cat", "make it orange", "ok: make it orange", "add a hat", "ok: add a hat"]);
  assert.deepEqual(texts("b"), ["draw a cat", "ok: draw a cat", "make it blue", "ok: make it blue"]);
  assert.deepEqual(texts("solo"), []);
});

const slot = toSlotName;
const preview = { asset: "desk", w: 1, h: 1, png: new Uint8Array([1]) };
const office = board([art("desk", { title: "a desk", source: `sprite("desk", "1")`, preview })], [art("lamp")]);
const fill = (doc: BoardDoc, name: string, node: string, asset = name) => reduce(doc, { type: "slot/fill", name: slot(name), node: id(node), asset });
const slotsOf = (doc: BoardDoc) => doc.slots.map((s) => [s.name, s.fill && `${s.fill.kind === "art" ? s.fill.asset : "sound"} of ${s.fill.node}${s.fill.kept ? `, kept "${s.fill.kept.title}"` : ""}`]);

test("slot/add makes an empty slot in slot-name order; the same name again changes nothing, and the name in another case throws", () => {
  const added = ["desk10", "desk2", "Chair"].reduce((doc, name) => reduce(doc, { type: "slot/add", name: slot(name), kind: "art" }), office);
  assert.deepEqual(slotsOf(added), [["Chair", null], ["desk2", null], ["desk10", null]]);
  assert.equal(reduce(added, { type: "slot/add", name: slot("Chair"), kind: "art" }), added);
  assert.throws(() => reduce(added, { type: "slot/add", name: slot("chair"), kind: "art" }), /^Error: art slot Chair is already in Assets, and chair would write the same files$/);
});

test("slot/fill makes the slot when missing, fills an empty one, replaces other art, and changes nothing when it holds that asset already", () => {
  const made = fill(office, "desk", "desk");
  assert.deepEqual(made.slots, [{ name: "desk", kind: "art", fill: { kind: "art", node: "desk", asset: "desk", kept: null } }]);
  assert.equal(fill(made, "desk", "desk"), made);
  const waiting = reduce(made, { type: "slot/add", name: slot("light"), kind: "art" });
  const lit = fill(waiting, "light", "lamp", "glow");
  assert.deepEqual(slotsOf(lit), [["desk", "desk of desk"], ["light", "glow of lamp"]]);
  assert.deepEqual(slotsOf(fill(lit, "desk", "desk", "desk_old")), [["desk", "desk_old of desk"], ["light", "glow of lamp"]]);
  assert.deepEqual(slotsOf(fill(lit, "desk", "lamp")), [["desk", "desk of lamp"], ["light", "glow of lamp"]]);
});

test("slot/fill takes only an art or sound node on the board, and no name another slot has in another case", () => {
  const looks = reduce(office, { type: "node/add", node: style("look") });
  assert.throws(() => fill(looks, "desk", "look"), /^Error: node look is not an art or sound node on the board$/);
  assert.throws(() => fill(office, "desk", "gone"), /^Error: node gone is not an art or sound node on the board$/);
  assert.throws(() => reduce(office, { type: "slot/fill", name: slot("desk"), node: id("desk") }), /^Error: art desk fills a slot with one of its assets, and none was named$/);
  assert.throws(() => fill(fill(office, "Desk", "desk"), "desk", "lamp"), /^Error: desk names art slot Desk in another case$/);
});

test("slot/clear empties a slot and slot/remove takes it away, either named in any case; a slot missing or already empty changes nothing", () => {
  const doc = fill(fill(office, "desk", "desk"), "light", "lamp");
  const cleared = reduce(doc, { type: "slot/clear", name: slot("DESK"), kind: "art" });
  assert.deepEqual(slotsOf(cleared), [["desk", null], ["light", "light of lamp"]]);
  assert.equal(reduce(cleared, { type: "slot/clear", name: slot("desk"), kind: "art" }), cleared);
  assert.equal(reduce(cleared, { type: "slot/clear", name: slot("chair"), kind: "art" }), cleared);
  assert.deepEqual(slotsOf(reduce(cleared, { type: "slot/remove", name: slot("Light"), kind: "art" })), [["desk", null]]);
  assert.equal(reduce(cleared, { type: "slot/remove", name: slot("chair"), kind: "art" }), cleared);
});

test("slot/rename keeps the art and slot-name order, may change only the case, and takes no name another slot has", () => {
  const doc = fill(fill(office, "desk", "desk"), "light", "lamp");
  assert.deepEqual(slotsOf(reduce(doc, { type: "slot/rename", name: slot("desk"), kind: "art", to: slot("table") })), [["light", "light of lamp"], ["table", "desk of desk"]]);
  assert.deepEqual(slotsOf(reduce(doc, { type: "slot/rename", name: slot("desk"), kind: "art", to: slot("Desk") })), [["Desk", "desk of desk"], ["light", "light of lamp"]]);
  assert.equal(reduce(doc, { type: "slot/rename", name: slot("desk"), kind: "art", to: slot("desk") }), doc);
  assert.equal(reduce(doc, { type: "slot/rename", name: slot("chair"), kind: "art", to: slot("seat") }), doc);
  assert.throws(() => reduce(doc, { type: "slot/rename", name: slot("desk"), kind: "art", to: slot("LIGHT") }), /^Error: art slot light is already in Assets, and LIGHT would write the same files$/);
});

test("export/folder sets where the slots export to, and throws for a path that leads anywhere but inside the export folder", () => {
  const set = reduce(office, { type: "export/folder", folder: "assets/sprites" });
  assert.deepEqual([set.exportFolder, reduce(set, { type: "export/folder", folder: "" }).exportFolder], ["assets/sprites", ""]);
  assert.equal(reduce(set, { type: "export/folder", folder: "assets/sprites" }), set);
  for (const folder of ["/etc", "../games", "assets/", ".git"]) {
    assert.throws(() => reduce(office, { type: "export/folder", folder }), { message: `${JSON.stringify(folder)} is not a folder inside the export folder` }, folder);
  }
});

test("removing a node keeps a copy of its art in each slot it fills; other slots and the removal of a style keep theirs as they are", () => {
  const doc = reduce(fill(fill(fill(office, "desk", "desk"), "desk_top", "desk", "top"), "light", "lamp"), { type: "node/add", node: style("look") });
  const next = reduce(doc, { type: "node/remove", id: id("desk") });
  const kept = { title: "a desk", source: `sprite("desk", "1")`, preview };
  assert.deepEqual(next.slots, [
    { name: "desk", kind: "art", fill: { kind: "art", node: "desk", asset: "desk", kept } },
    { name: "desk_top", kind: "art", fill: { kind: "art", node: "desk", asset: "top", kept } },
    doc.slots[2],
  ]);
  assert.equal(reduce(doc, { type: "node/remove", id: id("look") }).slots, doc.slots);
});

const wav = new Uint8Array([82, 73, 70, 70, 2]);
const heard = reduce(reduce(office, { type: "node/add", node: sound("door", { title: "creak", take: take("t1", undefined, wav) }) }), { type: "node/add", node: sound("bell") });
const fillSound = (doc: BoardDoc, name: string, node: string) => reduce(doc, { type: "slot/fill", name: slot(name), node: id(node) });

test("a sound fills a slot as one file with no asset; a blank sound, or a sound given an asset, throws; the same sound again changes nothing", () => {
  const filled = fillSound(heard, "door_creak", "door");
  assert.deepEqual(filled.slots, [{ name: "door_creak", kind: "sound", fill: { kind: "sound", node: "door", kept: null } }]);
  assert.equal(fillSound(filled, "door_creak", "door"), filled);
  assert.throws(() => fillSound(heard, "bell", "bell"), /^Error: sound bell holds no sound yet$/);
  assert.throws(() => reduce(heard, { type: "slot/fill", name: slot("door"), node: id("door"), asset: "door" }), /^Error: sound door is one file and has no asset door$/);
  assert.throws(() => fillSound(filled, "Door_Creak", "door"), /^Error: Door_Creak names sound slot door_creak in another case$/);
});

test("art and a sound fill two slots of one name, each of its own kind, and neither replaces the other", () => {
  const both = fill(fillSound(heard, "door_creak", "door"), "door_creak", "desk");
  assert.deepEqual(both.slots.map((s) => [s.name, s.kind, s.fill?.node]), [["door_creak", "art", "desk"], ["door_creak", "sound", "door"]]);
  assert.deepEqual(fillSound(both, "door_creak", "door"), both);
  assert.deepEqual(slotsOf(fill(both, "door_creak", "lamp")), [["door_creak", "door_creak of lamp"], ["door_creak", "sound of door"]]);
});

test("an empty slot filled by a node of the other kind becomes that node's slot, unless a slot of the node's kind has the name", () => {
  const waiting = reduce(heard, { type: "slot/add", name: slot("jump"), kind: "art" });
  const jumped = fillSound(waiting, "jump", "door");
  assert.deepEqual(jumped.slots, [{ name: "jump", kind: "sound", fill: { kind: "sound", node: "door", kept: null } }]);
  const two = reduce(reduce(heard, { type: "slot/add", name: slot("jump"), kind: "art" }), { type: "slot/add", name: slot("jump"), kind: "sound" });
  assert.deepEqual(fillSound(two, "jump", "door").slots.map((s) => [s.name, s.kind, s.fill?.node ?? null]), [["jump", "art", null], ["jump", "sound", "door"]]);
  assert.throws(() => fillSound(waiting, "JUMP", "door"), /^Error: JUMP names art slot jump in another case$/);
});

test("slot/add, clear, remove and rename act on the one slot of that name and kind, and a cleared slot keeps its kind", () => {
  const both = fill(fillSound(heard, "door", "door"), "door", "desk");
  assert.equal(reduce(both, { type: "slot/add", name: slot("door"), kind: "sound" }), both);
  assert.throws(() => reduce(both, { type: "slot/add", name: slot("DOOR"), kind: "sound" }), /^Error: sound slot door is already in Assets, and DOOR would write the same files$/);
  const cleared = reduce(both, { type: "slot/clear", name: slot("door"), kind: "sound" });
  assert.deepEqual(cleared.slots.map((s) => [s.name, s.kind, s.fill?.node ?? null]), [["door", "art", "desk"], ["door", "sound", null]]);
  assert.deepEqual(reduce(both, { type: "slot/remove", name: slot("DOOR"), kind: "art" }).slots.map((s) => [s.name, s.kind]), [["door", "sound"]]);
  assert.deepEqual(reduce(both, { type: "slot/rename", name: slot("door"), kind: "sound", to: slot("creak") }).slots.map((s) => [s.name, s.kind]), [["creak", "sound"], ["door", "art"]]);
  assert.throws(() => reduce(reduce(both, { type: "slot/add", name: slot("bell"), kind: "art" }), { type: "slot/rename", name: slot("bell"), kind: "art", to: slot("Door") }), /^Error: art slot door is already in Assets, and Door would write the same files$/);
  assert.deepEqual(reduce(reduce(both, { type: "slot/add", name: slot("bell"), kind: "art" }), { type: "slot/rename", name: slot("bell"), kind: "art", to: slot("bell2") }).slots.map((s) => s.name), ["bell2", "door", "door"]);
});

test("removing a sound keeps its title and take, WAV and all, in each slot it fills", () => {
  const doc = fill(fillSound(fillSound(heard, "door_creak", "door"), "creak", "door"), "desk", "desk");
  const next = reduce(doc, { type: "node/remove", id: id("door") });
  const kept = { title: "creak", take: take("t1", undefined, wav) };
  assert.deepEqual(next.slots, [
    { name: "creak", kind: "sound", fill: { kind: "sound", node: "door", kept } },
    doc.slots[1],
    { name: "door_creak", kind: "sound", fill: { kind: "sound", node: "door", kept } },
  ]);
});

const NPCS = toPageId("npcs");
const paged = reduce(
  reduce(board([art("root", { turn: talk("root") })], [art("kid", { turn: talk("kid") }), "root"], [art("grand", { turn: talk("grand") }), "kid"]), { type: "node/add", node: style("look") }),
  { type: "page/add", page: { id: NPCS, title: "NPCs" } },
);
const withLook = reduce(paged, { type: "edge/add", edge: styleEdge("look", "grand") });

test("page/add puts a page after the others and page/rename renames it; a page id taken twice throws", () => {
  assert.deepEqual(paged.pages, [FIRST_PAGE, { id: "npcs", title: "NPCs" }]);
  assert.throws(() => reduce(paged, { type: "page/add", page: { id: NPCS, title: "Again" } }), /page npcs is already on the board/);
  assert.deepEqual(reduce(paged, { type: "page/rename", id: NPCS, title: "Villagers" }).pages, [FIRST_PAGE, { id: "npcs", title: "Villagers" }]);
  assert.equal(reduce(paged, { type: "page/rename", id: NPCS, title: "NPCs" }), paged);
  assert.equal(reduce(paged, { type: "page/rename", id: toPageId("gone"), title: "x" }), paged);
});

test("a node goes only on a page the board has, and an edge joins two nodes of one page", () => {
  assert.throws(() => reduce(board(), { type: "node/add", node: art("guard", {}, { x: 0, y: 0 }, NPCS) }), /node guard is on page npcs, which is not on the board/);
  const guard = reduce(paged, { type: "node/add", node: art("guard", {}, { x: 0, y: 0 }, NPCS) });
  assert.throws(() => reduce(guard, { type: "node/add", node: art("hat"), edges: [baseEdge("guard", "hat")] }), /edge guard->hat joins page npcs to page page-1/);
  assert.throws(() => reduce(guard, { type: "edge/add", edge: styleEdge("look", "guard") }), /edge look~>guard joins page page-1 to page npcs/);
});

test("node/page puts nodes on a page at their new places and cuts every link to a node left behind; a node cut from its parent keeps its conversation", () => {
  const moved = reduce(withLook, { type: "node/page", page: NPCS, nodes: [{ id: id("kid"), position: { x: 0, y: 0 } }, { id: id("grand"), position: { x: 336, y: 0 } }, { id: id("gone"), position: { x: 9, y: 9 } }] });
  assert.deepEqual(
    [moved.nodes[id("kid")].page, moved.nodes[id("kid")].position, moved.nodes[id("grand")].page, moved.nodes[id("grand")].position, moved.edges],
    ["npcs", { x: 0, y: 0 }, "npcs", { x: 336, y: 0 }, [baseEdge("kid", "grand")]],
  );
  assert.deepEqual([artData(moved, id("kid")).inherited, artData(moved, id("grand")).inherited, thread(moved, id("grand"))], [talk("root"), [], talk("root", "kid", "grand")]);
  assert.equal(moved.nodes[id("root")], withLook.nodes[id("root")]);

  assert.equal(reduce(moved, { type: "node/page", page: NPCS, nodes: [{ id: id("kid"), position: { x: 0, y: 0 } }] }), moved, "a node already there, at that place, does not change");
  const along = reduce(moved, { type: "node/page", page: NPCS, nodes: [{ id: id("kid"), position: { x: 0, y: 360 } }] });
  assert.deepEqual([along.nodes[id("kid")].position, along.edges], [{ x: 0, y: 360 }, [baseEdge("kid", "grand")]], "a node already there only moves");
  assert.throws(() => reduce(paged, { type: "node/page", page: toPageId("gone"), nodes: [{ id: id("kid"), position: { x: 0, y: 0 } }] }), /page gone is not on the board/);
});

test("page/remove takes the page and every node on it as node/remove takes one: a slot keeps a copy of its art; the only page cannot go", () => {
  const moved = reduce(
    reduce(withLook, { type: "node/page", page: NPCS, nodes: [{ id: id("kid"), position: { x: 0, y: 0 } }, { id: id("grand"), position: { x: 336, y: 0 } }] }),
    { type: "slot/fill", name: toSlotName("hero"), node: id("grand"), asset: "hero" },
  );
  const removed = reduce(moved, { type: "page/remove", id: NPCS });
  assert.deepEqual(
    [removed.pages, Object.keys(removed.nodes), removed.edges, removed.slots],
    [[FIRST_PAGE], ["root", "look"], [], [{ name: "hero", kind: "art", fill: { kind: "art", node: "grand", asset: "hero", kept: { title: "grand", source: "", preview: null } } }]],
  );
  assert.equal(reduce(removed, { type: "page/remove", id: NPCS }), removed);
  assert.throws(() => reduce(removed, { type: "page/remove", id: FIRST_PAGE_ID }), /page page-1 is the board's only page/);
});
