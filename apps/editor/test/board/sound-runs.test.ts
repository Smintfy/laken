import { test } from "node:test";
import assert from "node:assert/strict";
import { NEW_PIECE_NOTE, SOUND_NOTES, withStudioNotes } from "../../src/lib/agent/messages.ts";
import type { StudioUIMessage } from "../../src/lib/agent/tools.ts";
import { EMPTY_BOARD, FIRST_PAGE_ID } from "../../src/lib/board/doc.ts";
import type { BoardDoc, NodeId, SoundNode } from "../../src/lib/board/doc.ts";
import { diffDocs, lightDoc } from "../../src/lib/board/delta.ts";
import { paletteColorsSchema } from "../../src/lib/board/palette.ts";
import { artStatus } from "../../src/lib/board/status.ts";
import { diffBoards, parseBoard } from "../../src/lib/board/storage.ts";
import { thread } from "../../src/lib/board/thread.ts";
import type { ChatTransport } from "ai";
import { agentBoard } from "../../src/lib/board/agent-board.ts";
import { createBoard } from "../../src/lib/board/board.ts";
import { inProcessClient } from "../support/in-process.ts";
import { standInRenderer } from "../support/sound-stand-in.ts";
import { CAT, callTool, say, scripted, setup, until, writeArt } from "./chat.ts";

const SLIME = `use("pico8")\nsprite("slime", "8b\\nb8")`;
const TONE = { source: { type: "sine", frequency: 440 }, envelope: { decay: 0.2 }, gain: 0.5 };
const ART: unknown = { kind: "art", handOff: false };
const OFFER: unknown = { kind: "art", handOff: true };
const SOUND: unknown = { kind: "sound" };

const outline = (messages: ReadonlyArray<StudioUIMessage>) =>
  messages.map((m) => [m.role, m.parts.map((p) => (p.type === "text" ? `text:${p.text}` : p.type.startsWith("tool-") && "state" in p ? `${p.type}:${p.state}` : p.type))]);

function soundOf(doc: BoardDoc, id: NodeId): SoundNode {
  const node = doc.nodes[id];
  if (node?.kind !== "sound") { throw new Error(`node ${id} is ${node === undefined ? "gone" : `a ${node.kind} node`}`); }
  return node;
}

const gainOf = (node: SoundNode) => {
  const definition = node.data.take?.definition;
  return definition !== undefined && "gain" in definition ? definition.gain : undefined;
};

function cardStatus(doc: BoardDoc, id: NodeId) {
  const card = lightDoc(doc).nodes[id];
  return card.kind === "sound" || card.kind === "art" ? artStatus(card.data, undefined) : null;
}

const state = (doc: BoardDoc) => ({ doc, viewports: {}, page: FIRST_PAGE_ID });

function reloaded(doc: BoardDoc): BoardDoc {
  const writes = diffBoards({ doc: EMPTY_BOARD, viewports: {}, page: FIRST_PAGE_ID }, { doc, viewports: {}, page: FIRST_PAGE_ID });
  const wavs = new Map((writes?.wavs ?? []).map(({ id, wav }) => [id, wav]));
  const board = parseBoard({ meta: writes?.meta, nodes: writes?.nodes ?? [], turns: writes?.turns ?? [], slots: writes?.slots ?? [], wavs });
  return { ...doc, nodes: Object.fromEntries((board?.nodes ?? []).map((n) => [n.id, n])) };
}

test("a new piece whose model asks for a sound turns into a blank sound, then holds the sound it writes, with both calls in its conversation", async () => {
  const { runs, store, asks, requests } = await setup(callTool("make_sound", {}), callTool("write_sound", { definition: TONE }, "call-2"), say("A short beep."));
  const [id] = runs.prompt(null, { text: "a coin pickup sound" });
  await until(() => runs.getSnapshot().size === 0);
  const { doc } = store.getSnapshot();
  const node = soundOf(doc, id);
  assert.deepEqual(asks, [OFFER, SOUND, SOUND]);
  assert.deepEqual(outline(node.data.turn), [
    ["user", ["text:a coin pickup sound"]],
    ["assistant", ["step-start", "tool-make_sound:output-available", "step-start", "tool-write_sound:output-available", "step-start", "text:A short beep."]],
  ]);
  assert.deepEqual(requests[0][0].metadata, { undecided: true });
  const [made, wrote] = node.data.turn[1].parts.flatMap((p) => (p.type === "tool-make_sound" || p.type === "tool-write_sound" ? [p.state === "output-available" ? p.output : p.state] : []));
  assert.equal(made, "This piece is now a sound node, with no sound yet. Write it with write_sound: the next step gives you the tool and the guide.");
  assert.equal(wrote, "Stored the sound: 0.25 s long, peak 0.5 (-6.0 dBFS), RMS 0.344 (-9.3 dBFS), no clipping.");
  assert.deepEqual([node.data.title, node.data.take?.definition, node.data.lastRun?.outcome, doc.edges], ["a coin pickup sound", TONE, "done", []]);
  assert.deepEqual(reloaded(doc).nodes[id], node);
  assert.deepEqual(cardStatus(doc, id), { kind: "done", model: "Claude Opus 5.5", reply: "A short beep." });
});

test("a new piece whose model draws stays art, and is offered the hand-off for the whole run, so its requests stay alike", async () => {
  const { runs, store, asks, node } = await setup(writeArt(SLIME), say("A slime."));
  const [id] = runs.prompt(null, { text: "a slime" });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual([asks, node(id)?.data.source, store.getSnapshot().doc.nodes[id].kind], [[OFFER, OFFER], SLIME, "art"]);
});

test("a prompt that is not a new piece, or names art, is never offered the hand-off", async () => {
  const { runs, store, asks } = await setup(...Array.from({ length: 7 }, () => say("Done.")));
  const art = store.addArt({ title: "slime", source: SLIME });
  const component = store.addArt({ title: "hero", source: SLIME });
  store.dispatch({ type: "art/component", id: component, component: true });
  const palette = store.addPalette({ colors: paletteColorsSchema.parse([{ key: "0", hex: "#000000", name: "" }]) });
  const look = store.addStyle();
  for (const [from, prompt] of [
    [art, { text: "bluer" }],
    [component, { text: "a mage" }],
    [palette, { text: "a tree" }],
    [null, { text: "both", attached: [art] }],
    [null, { text: "in these colors", attached: [palette] }],
    [null, { text: "like this", references: [CAT] }],
    [look, { text: "a knight", kind: "art" as const }],
  ] as const) {
    runs.prompt(from, prompt);
    await until(() => runs.getSnapshot().size === 0);
  }
  assert.deepEqual(asks, Array.from({ length: 7 }, () => ART));
});

test("a prompt from a sound makes new sounds from it, each told its definition and facts, carrying its conversation, and leaves it as it was", async () => {
  const SOFT = { ...TONE, gain: 0.3 };
  const { runs, store, asks, requests } = await setup(callTool("make_sound", {}), callTool("write_sound", { definition: TONE }, "call-2"), say("A beep."), callTool("write_sound", { definition: SOFT }), callTool("write_sound", { definition: SOFT }), say("Softer."), say("Softer."));
  const [beep] = runs.prompt(null, { text: "a beep" });
  await until(() => runs.getSnapshot().size === 0);
  const before = soundOf(store.getSnapshot().doc, beep);
  const softer = runs.prompt(beep, { text: "softer", variations: 2 });
  await until(() => runs.getSnapshot().size === 0);
  const { doc } = store.getSnapshot();
  assert.equal(soundOf(doc, beep), before);
  assert.deepEqual(doc.edges.map((e) => [e.from, e.to]), softer.map((id) => [{ node: beep, port: "sound" }, { node: id, port: "base" }]));
  assert.deepEqual(softer.map((id) => gainOf(soundOf(doc, id))), [0.3, 0.3]);
  assert.deepEqual(asks.slice(3), [SOUND, SOUND, SOUND, SOUND]);
  const take = before.data.take;
  assert.ok(take);
  const sent = requests[3].at(-1);
  assert.deepEqual(sent?.parts, [{ type: "data-sound", data: { title: "a beep", definition: TONE, facts: take.facts } }, { type: "text", text: "softer" }]);
  assert.deepEqual(sent?.metadata, { variation: { index: 1, of: 2 } });
  assert.deepEqual(outline(requests[3].slice(0, -1)), outline(before.data.turn));
  assert.deepEqual(thread(doc, softer[0]).length, before.data.turn.length + 2);
});

test("write_sound by the model lists a definition's problems and stores nothing, refuses a silent one, and stores one that clips, saying so", async () => {
  const { runs, store } = await setup(
    callTool("write_sound", { definition: { source: { type: "sine", frequency: -5 } } }),
    callTool("write_sound", { definition: { ...TONE, gain: 0 } }, "call-2"),
    callTool("write_sound", { definition: { layers: [{ ...TONE, gain: 0.8 }, { ...TONE, gain: 0.8 }] } }, "call-3"),
    say("Loud."),
  );
  const [id] = runs.prompt(null, { text: "a beep", kind: "sound" });
  const outcomes = () => soundOf(store.getSnapshot().doc, id).data.turn.flatMap((m) => m.parts.flatMap((p) => (p.type === "tool-write_sound" ? [p.state === "output-error" ? `error: ${p.errorText}` : p.state === "output-available" ? p.output : p.state] : [])));
  await until(() => runs.getSnapshot().size === 0);
  const [bad, silent, loud] = outcomes();
  assert.equal(bad, "error: Nothing was stored: one problem. Fix it and call write_sound again.\n- source.frequency: Too small: expected number to be >=20");
  assert.match(silent, /^error: Nothing was stored: one problem\. Fix it and call write_sound again\.\n- the render is silent/);
  assert.match(loud, /^Stored the sound: .*, it clips: some samples went past full scale and are clamped in the WAV, so lower a gain\.$/);
  assert.deepEqual(soundOf(store.getSnapshot().doc, id).data.take?.facts.clips, true);
});

test("a run on a sound that fails or is stopped shows on its card as an art run does, and reads back so", async () => {
  const { runs, store } = await setup(new Error("overloaded"), "hang");
  const [failed] = runs.prompt(null, { text: "a beep", kind: "sound" });
  await until(() => runs.getSnapshot().get(failed)?.state.status === "failed");
  const [stopped] = runs.prompt(null, { text: "a boom", kind: "sound" });
  await until(() => runs.getSnapshot().get(stopped)?.state.status === "working");
  runs.stop(stopped);
  runs.dismiss(failed);
  const back = reloaded(store.getSnapshot().doc);
  assert.deepEqual([cardStatus(back, failed), cardStatus(back, stopped)], [{ kind: "failed", error: "overloaded" }, { kind: "stopped", model: "Claude Opus 5.5" }]);
});

test("a prompt from a blank sound fills it, and its other variations are sounds beside it with no lineage", async () => {
  const { runs, store, asks } = await setup(...[1, 2, 3].map(() => callTool("write_sound", { definition: TONE })), ...[1, 2, 3].map(() => say("A creak.")));
  const blank = store.addSound();
  const made = runs.prompt(blank, { text: "a door creak", variations: 3 });
  await until(() => runs.getSnapshot().size === 0);
  const { doc } = store.getSnapshot();
  assert.equal(made[0], blank);
  assert.deepEqual(made.map((id) => [soundOf(doc, id).data.title, gainOf(soundOf(doc, id)), soundOf(doc, id).data.turn[0].metadata?.variation?.index]), [["a door creak", 0.5, 1], ["a door creak", 0.5, 2], ["a door creak", 0.5, 3]]);
  assert.deepEqual([Object.keys(doc.nodes).length, doc.edges, asks.every((a) => a !== undefined && JSON.stringify(a) === JSON.stringify(SOUND))], [3, [], true]);
});

test("a style brought into a prompt for a sound reaches the model; art, a palette or a reference image is refused", async () => {
  const { runs, store, requests } = await setup(say("Ok."));
  const look = store.addStyle();
  store.dispatch({ type: "style/patch", id: look, patch: { title: "Chiptune", text: "square waves only" } });
  runs.prompt(null, { text: "a jump", kind: "sound", attached: [look] });
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(requests[0][0].parts, [{ type: "data-style", data: { title: "Chiptune", text: "square waves only" } }, { type: "text", text: "a jump" }]);
  const art = store.addArt({ title: "slime", source: SLIME });
  const palette = store.addPalette();
  const blank = store.addSound();
  assert.throws(() => runs.prompt(blank, { text: "x", attached: [art] }), { message: `a prompt for a sound brings in only a style, and ${art} is an art node` });
  assert.throws(() => runs.prompt(null, { text: "x", kind: "sound", attached: [palette] }), { message: `a prompt for a sound brings in only a style, and ${palette} is a palette` });
  assert.throws(() => runs.prompt(blank, { text: "x", references: [CAT] }), { message: "a prompt for a sound takes no reference images" });
  assert.throws(() => runs.prompt(blank, { text: "x", kind: "art" }), { message: "a prompt from a sound makes a sound, not art" });
  assert.throws(() => runs.prompt(art, { text: "x", kind: "sound" }), { message: "a prompt from an art node makes art. Send a prompt for a sound from a sound, a style or nothing" });
});

test("undo after a hand-off takes the node away as it takes a prompted art node, and no delta holds art and a sound for one id", async () => {
  const { runs, store } = await setup(callTool("make_sound", {}), callTool("write_sound", { definition: TONE }, "call-2"), say("A beep."));
  const docs: Array<BoardDoc> = [];
  store.subscribe(() => docs.push(store.getSnapshot().doc));
  const [id] = runs.prompt(null, { text: "a beep" });
  await until(() => runs.getSnapshot().size === 0);
  const turned = docs.findIndex((doc) => doc.nodes[id]?.kind === "sound");
  const delta = diffDocs(docs[turned - 1], docs[turned]);
  assert.deepEqual([delta?.added.map((n) => [n.id, n.kind]), delta?.patched, delta?.removed], [[[id, "sound"]], [], []]);
  const sound = soundOf(store.getSnapshot().doc, id);
  const held = store.getSnapshot().doc;
  store.undo();
  const undone = store.getSnapshot().doc;
  assert.equal(undone.nodes[id], undefined);
  assert.deepEqual(diffBoards(state(held), state(undone))?.remove, [id], "the save drops the node and with it its WAV");
  store.redo();
  assert.equal(store.getSnapshot().doc.nodes[id], sound, "redo brings back the sound with its take, never the blank art it started as");
  const writes = diffBoards(state(undone), state(store.getSnapshot().doc));
  assert.deepEqual([writes?.nodes.map((n) => [n.id, n.kind]), writes?.wavs], [[[id, "sound"]], [{ id, wav: sound.data.take?.wav }]], "the save writes the sound and its WAV again");
});

test("undo and redo of a step made while a new piece worked, before it turned into a sound, keep it a sound with its take", async () => {
  const script = scripted(callTool("make_sound", {}), callTool("write_sound", { definition: TONE }, "call-2"), say("A beep."));
  const gate = Promise.withResolvers<void>();
  const transport: ChatTransport<StudioUIMessage> = { ...script.transport, sendMessages: async (options) => { await gate.promise; return script.transport.sendMessages(options); } };
  const { runs, store } = agentBoard(createBoard({ storage: { load: async () => null, write: async () => {} }, client: inProcessClient().client, renderer: standInRenderer().renderer, transport, images: { fetch: async () => CAT, pixels: async () => { throw new Error("no pixels"); } }, lingerMs: 0 }));
  await until(() => store.getSnapshot().ready);
  const [id] = runs.prompt(null, { text: "a beep" });
  const look = store.addStyle();
  gate.resolve();
  await until(() => runs.getSnapshot().size === 0);
  const sound = soundOf(store.getSnapshot().doc, id);
  assert.ok(sound.data.take);
  store.undo();
  assert.deepEqual([store.getSnapshot().doc.nodes[look], store.getSnapshot().doc.nodes[id]], [undefined, sound], "undo of the style keeps the sound, though the board before the style held blank art");
  store.undo();
  assert.equal(store.getSnapshot().doc.nodes[id], undefined);
  store.redo();
  assert.deepEqual(store.getSnapshot().doc.nodes[id], sound);
  store.redo();
  assert.deepEqual([store.getSnapshot().doc.nodes[look]?.kind, store.getSnapshot().doc.nodes[id]], ["style", sound]);
});

const LOUD = { source: { type: "sine", frequency: 880 }, envelope: { decay: 0.2 }, gain: 0.8 };
const texts = (message: StudioUIMessage | undefined) => withStudioNotes(message ? [message] : [], SOUND_NOTES)[0]?.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])) ?? [];

test("retry continues a sound whose first run failed with no sound yet, on the same node, as a sound's request told it of the failure", async () => {
  const { runs, store, asks, requests } = await setup(new Error(JSON.stringify({ error: "Overloaded." })), callTool("write_sound", { definition: TONE }), say("A thud."));
  const [id] = runs.prompt(null, { text: "a thud", kind: "sound" });
  await until(() => runs.getSnapshot().get(id)?.state.status === "failed");
  assert.equal(soundOf(store.getSnapshot().doc, id).data.take, null);
  runs.retry(id);
  await until(() => runs.getSnapshot().size === 0);
  const { doc } = store.getSnapshot();
  const node = soundOf(doc, id);
  assert.deepEqual(asks, [SOUND, SOUND, SOUND]);
  assert.deepEqual([Object.keys(doc.nodes), doc.edges, node.data.take?.definition, node.data.lastRun?.outcome], [[id], [], TONE, "done"]);
  assert.deepEqual(outline(requests[1]), [["user", ["text:a thud"]], ["user", ["data-retry"]]]);
  assert.deepEqual(texts(requests[1][1]), [
    "[Studio note: Your previous attempt at this request ended on an error: Overloaded.\nThe user asked you to carry on. " +
      "If write_sound stored a sound in that attempt, it is still on this node: carry on from where your work stopped instead of starting over.]",
  ]);
  assert.deepEqual(cardStatus(doc, id), { kind: "done", model: "Claude Opus 5.5", reply: "A thud." });
});

test("a sound that stored a take before its run failed keeps it through the retry until the retry writes a new one", async () => {
  const { runs, store, requests } = await setup(callTool("write_sound", { definition: TONE }), new Error(JSON.stringify({ error: "Overloaded." })), callTool("write_sound", { definition: LOUD }, "call-2"), say("Louder."));
  const [id] = runs.prompt(null, { text: "a beep", kind: "sound" });
  await until(() => runs.getSnapshot().get(id)?.state.status === "failed");
  const before = soundOf(store.getSnapshot().doc, id).data.take;
  assert.deepEqual(before?.definition, TONE);
  runs.retry(id, { text: "louder" });
  assert.equal(soundOf(store.getSnapshot().doc, id).data.take, before);
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(outline(requests[2]), [
    ["user", ["text:a beep"]],
    ["assistant", ["step-start", "tool-write_sound:output-available"]],
    ["user", ["data-retry", "text:louder"]],
  ]);
  assert.deepEqual(soundOf(store.getSnapshot().doc, id).data.take?.definition, LOUD);
});

test("a new piece that failed before it chose is retried undecided: offered make_sound with the new-piece note, and can still become a sound", async () => {
  const { runs, store, asks, requests } = await setup(new Error(JSON.stringify({ error: "Overloaded." })), callTool("make_sound", {}), callTool("write_sound", { definition: TONE }, "call-2"), say("A coin."));
  const [id] = runs.prompt(null, { text: "a coin pickup sound" });
  await until(() => runs.getSnapshot().get(id)?.state.status === "failed");
  assert.equal(store.getSnapshot().doc.nodes[id].kind, "art");
  runs.retry(id);
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(asks, [OFFER, OFFER, SOUND, SOUND]);
  assert.deepEqual(requests[1].map((m) => m.metadata), [{ undecided: true }, undefined]);
  assert.ok(texts(requests[1][0]).includes(NEW_PIECE_NOTE));
  assert.deepEqual(soundOf(store.getSnapshot().doc, id).data.take?.definition, TONE);
});

test("a piece that called make_sound and then failed is retried as a sound, with the make_sound call in its history", async () => {
  const { runs, store, asks, requests } = await setup(callTool("make_sound", {}), new Error(JSON.stringify({ error: "Overloaded." })), callTool("write_sound", { definition: TONE }, "call-2"), say("A coin."));
  const [id] = runs.prompt(null, { text: "a coin pickup sound" });
  await until(() => runs.getSnapshot().get(id)?.state.status === "failed");
  assert.equal(soundOf(store.getSnapshot().doc, id).data.take, null);
  runs.retry(id);
  await until(() => runs.getSnapshot().size === 0);
  assert.deepEqual(asks, [OFFER, SOUND, SOUND, SOUND]);
  assert.deepEqual(outline(requests[2]), [
    ["user", ["text:a coin pickup sound"]],
    ["assistant", ["step-start", "tool-make_sound:output-available"]],
    ["user", ["data-retry"]],
  ]);
  assert.deepEqual(soundOf(store.getSnapshot().doc, id).data.take?.definition, TONE);
});

test("retry refuses a sound whose run finished and one no prompt made, naming the sound", async () => {
  const { runs, store } = await setup(say("Done."));
  const [id] = runs.prompt(null, { text: "a beep", kind: "sound" });
  await until(() => runs.getSnapshot().size === 0);
  assert.throws(() => runs.retry(id), { message: `node ${id} cannot be retried: its run finished; prompt from it to change its sound` });
  const blank = store.addSound();
  assert.throws(() => runs.retry(blank), { message: `node ${blank} cannot be retried: no prompt made it, so it has no run to retry` });
});
