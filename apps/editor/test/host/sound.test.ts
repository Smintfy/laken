import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createSoundRenderer } from "@laken/sound/runtime/client";
import type { NodeId } from "../../src/lib/board/doc.ts";
import { decodeProject } from "../../src/lib/board/project-file.ts";
import { factsLine } from "../../src/lib/board/sound-facts.ts";
import type { StoredBoard } from "../../src/lib/board/storage.ts";
import { LiveStore, ask } from "../../src/lib/live/client.ts";
import { callTool, say, scripted } from "../board/chat.ts";
import type { Reply } from "../board/chat.ts";
import { converged, direct, ready, world } from "../live/world.ts";
import { call, idsIn } from "./mcp-call.ts";

const renderer = createSoundRenderer();
const exportDir = await mkdtemp(join(tmpdir(), "laken-sound-export-"));
after(async () => {
  await renderer.dispose();
  await rm(exportDir, { recursive: true, force: true });
});

const NOISE = { source: { type: "noise", color: "white" }, filter: { type: "lowpass", frequency: 3000 }, envelope: { decay: 0.2 }, gain: 0.4 };
const JINGLE = {
  layers: [
    { source: { type: "square", frequency: 660 }, envelope: { decay: 0.08 }, gain: 0.25 },
    { source: { type: "square", frequency: 990 }, envelope: { decay: 0.2 }, gain: 0.25, delay: 0.08 },
  ],
  effects: [{ type: "reverb", decay: 0.3, mix: 0.2 }],
};

function wavFormat(wav: Uint8Array) {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  return { channels: view.getUint16(22, true), rate: view.getUint32(24, true), bits: view.getUint16(34, true), samples: view.getUint32(40, true) / 2 };
}

const wavOf = (board: StoredBoard | null | undefined, id: NodeId) => {
  const node = board?.nodes.find((n) => n.id === id);
  return node?.kind === "sound" ? node.data.take?.wav : undefined;
};

async function soundWorld(...replies: Array<Reply>) {
  const script = scripted(...replies);
  const made = await world({ renderer, exportDir, transport: script.transport });
  const tabs = ["a", "b"].map((session) => new LiveStore(direct(made.host), session, made.project));
  await Promise.all(tabs.map(ready));
  const both = () => converged(made.room, made.engine, tabs);
  const end = async () => {
    for (const tab of tabs) { await tab.close(); }
    await made.host.close();
  };
  const sound = (id: NodeId) => {
    const node = made.room.board.store.getSnapshot().doc.nodes[id];
    assert.ok(node?.kind === "sound", `${id} is a sound`);
    return node;
  };
  const line = async (id: NodeId, detail: "compact" | "normal" | "full") => {
    const listed = (await call(made.host, "read_board", { detail })).content[0].split("\n").find((l) => l.startsWith(`{"id":"${id}"`));
    assert.ok(listed, `read_board lists ${id}`);
    const record: unknown = JSON.parse(listed);
    assert.ok(typeof record === "object" && record !== null);
    return record;
  };
  return { ...made, tabs, both, end, script, sound, line };
}

const TONE = { source: { type: "sine", frequency: 440 }, envelope: { decay: 0.2 }, gain: 0.5 };
const LOWER = { source: { type: "sine", frequency: 220 }, envelope: { decay: 0.3 }, gain: 0.5 };

test("write_sound renders with the host's renderer child; both tabs see the card without its WAV, and the ask gives a mono 16-bit 44.1 kHz WAV of the length reported", async () => {
  const { host, room, tabs: [a, b], both, end } = await soundWorld();
  const wrote = await call(host, "write_sound", { title: "coin", definition: JINGLE });
  const [id] = idsIn(wrote.content[0]);
  assert.equal(wrote.error, false, wrote.content.join("\n"));
  assert.match(wrote.content[0], /^Made sound [\da-f-]{36} "coin": [\d.]+ s long, peak [\d.]+ \(-[\d.]+ dBFS\), RMS [\d.]+ \(-[\d.]+ dBFS\), no clipping\.$/);
  await both();
  const node = room.board.store.getSnapshot().doc.nodes[id];
  assert.ok(node.kind === "sound" && node.data.take);
  const { take } = node.data;
  for (const tab of [a, b]) { assert.deepEqual(tab.getSnapshot().doc.nodes[id].data, { title: "coin", take: { id: take.id, facts: take.facts }, lastRun: null, digest: { messages: 0, model: "Claude Opus 5.5", reply: null, prompt: null } }); }
  const asked = await a.soundOf(take.id);
  assert.deepEqual(asked.wav, take.wav);
  assert.deepEqual(wavFormat(asked.wav), { channels: 1, rate: 44_100, bits: 16, samples: Math.round(take.facts.seconds * 44_100) });
  assert.match(wrote.content[0], new RegExp(`: ${Number(take.facts.seconds.toFixed(3))} s long`), "the answer reports the length of the WAV");
  await end();
});

test("a noise sound reads back from disk, a duplicate and a project file with the same bytes, though noise never renders the same twice", async () => {
  const { host, project, room, folders, both, end } = await soundWorld();
  const first = await call(host, "write_sound", { title: "hiss", definition: NOISE });
  const [id] = idsIn(first.content[0]);
  const again = await call(host, "write_sound", { title: "hiss again", definition: NOISE });
  const [other] = idsIn(again.content[0]);
  const [copy] = idsIn((await call(host, "duplicate", { nodes: [id] })).content[0]).filter((made) => made !== id);
  await both();
  const doc = room.board.store.getSnapshot().doc;
  const wav = (nid: NodeId) => { const node = doc.nodes[nid]; return node.kind === "sound" ? node.data.take?.wav : undefined; };
  assert.notDeepEqual(wav(other), wav(id), "two renders of one noise definition differ");
  assert.deepEqual(wav(copy), wav(id), "the duplicate holds the same bytes");
  await room.board.store.flush();
  const saved = await folders.board(project).load();
  assert.deepEqual([wavOf(saved, id), wavOf(saved, copy)], [wav(id), wav(id)], "the save holds the same bytes");
  const { text } = await ask(direct(host), { kind: "file", project, page: doc.pages[0].id, viewports: {} });
  const file = decodeProject(text);
  assert.ok(file.ok);
  assert.deepEqual(wavOf(file.board, id), wav(id), "the project file holds the same bytes");
  const { id: imported } = await ask(direct(host), { kind: "import", file: text });
  const back = await folders.board(imported).load();
  const byTitle = (title: string) => back?.nodes.find((n) => n.data.title === title);
  const hiss = byTitle("hiss");
  assert.deepEqual(hiss?.kind === "sound" && hiss.data.take?.wav, wav(id), "the imported project holds the same bytes");
  await end();
});

test("write_sound refuses a definition that does not fit, a silent one and an art node with what is wrong, stores a clipping one and says so", async () => {
  const { host, room, end } = await soundWorld();
  const before = room.board.store.getSnapshot().doc;
  const bad = await call(host, "write_sound", { definition: { source: { type: "sine", frequency: 5 }, envelope: { decay: 0 }, gain: 0.5 } });
  assert.deepEqual(bad, {
    error: true,
    content: ["Nothing was written: 2 problems. Fix each one and call write_sound again.\n- source.frequency: Too small: expected number to be >=20\n- envelope.decay: Too small: expected number to be >=0.001"],
  });
  const silent = await call(host, "write_sound", { definition: { source: { type: "sine", frequency: 440 }, envelope: { decay: 0.2 }, gain: 0 } });
  assert.deepEqual([silent.error, silent.content[0].startsWith("Nothing was written: one problem. Fix it and call write_sound again.\n- the render is silent")], [true, true]);
  assert.equal(room.board.store.getSnapshot().doc, before, "nothing was stored");

  const lamp = (await call(host, "draw", { title: "lamp", source: `use("pico8")\nsprite("lamp", "8")` })).content[0];
  const [art] = idsIn(lamp);
  const onArt = await call(host, "write_sound", { id: art, definition: NOISE });
  assert.deepEqual(onArt, { error: true, content: [`Nothing was written: art ${art} "lamp" is not a sound. Give the id of a sound node, or leave id out to make a new one.`] });

  const loud = await call(host, "write_sound", { title: "boom", definition: { layers: [{ source: { type: "square", frequency: 110 }, envelope: { decay: 0.3 }, gain: 1 }, { source: { type: "square", frequency: 110 }, envelope: { decay: 0.3 }, gain: 1 }] } });
  const [boom] = idsIn(loud.content[0]);
  assert.equal(loud.error, false);
  assert.match(loud.content[0], /it clips: some samples went past full scale and are clamped in the WAV, so lower a gain\.$/);
  const node = room.board.store.getSnapshot().doc.nodes[boom];
  assert.deepEqual(node.kind === "sound" && node.data.take?.facts.clips, true);
  await end();
});

test("write_sound with id gives a sound node a new take in place; read_board lists it, look gives its facts and definition, fill_slot and export take its WAV, and art tools refuse it with what works", async () => {
  const { host, room, tabs: [a], both, end } = await soundWorld();
  const blank = a.addSound();
  await both();
  const listedBlank = await call(host, "read_board", {});
  assert.ok(listedBlank.content[0].split("\n").some((line) => line.startsWith(`{"id":"${blank}"`) && line.includes("\"blank\":true")), "a blank sound is listed as blank");
  const filled = await call(host, "write_sound", { id: blank, title: "door", definition: NOISE });
  assert.match(filled.content[0], new RegExp(`^Changed sound ${blank} "door": `));
  const node = room.board.store.getSnapshot().doc.nodes[blank];
  assert.ok(node.kind === "sound" && node.data.take);
  const listed = await call(host, "read_board", {});
  const line = listed.content[0].split("\n").find((l) => l.startsWith(`{"id":"${blank}"`));
  assert.ok(line && line.includes(`"seconds":${Number(node.data.take.facts.seconds.toFixed(3))}`) && !line.includes("blank"), line);
  const looked = await call(host, "look", { nodes: [blank] });
  assert.deepEqual(looked.content[0].split("\n").slice(1), ["Its definition:", JSON.stringify(node.data.take.definition)]);
  assert.equal(looked.content.length, 1, "look on a sound is text only");
  assert.deepEqual(await call(host, "fill_slot", { name: "door", node: blank }), { error: false, content: [`door holds sound ${blank} "door", written as door.wav.`] });
  const exported = await call(host, "export", { node: blank });
  assert.deepEqual([exported.error, exported.content[0]], [false, `sound door.wav ${Number(node.data.take.facts.seconds.toFixed(2))} s`]);
  assert.deepEqual(new Uint8Array(await readFile(join(exportDir, "door.wav"))), node.data.take.wav);
  for (const [tool, args] of [["history", { node: blank }], ["compare", { a: { node: blank }, b: { node: blank, rev: "x" } }]] as const) {
    const refused = await call(host, tool, args);
    assert.ok(refused.error && refused.content[0].includes("For a sound, prompt makes sounds from it, write_sound writes one"), `${tool}: ${refused.content[0]}`);
  }
  const opened = await call(host, "show", { nodes: [blank], open: true });
  assert.deepEqual(opened, { error: false, content: [`Opened sound ${blank} "door" for the user.`] });
  const drawn = await call(host, "draw", { node: blank, source: "x" });
  assert.ok(drawn.error && drawn.content[0].includes("is a sound, and draw writes art. For a sound"), drawn.content[0]);
  await end();
});

test("prompt with kind sound makes a sound its model writes, reported as look does, and a prompt from it makes a new sound linked to it, with its conversation and its definition", async () => {
  const { host, script, sound, line, end } = await soundWorld(callTool("write_sound", { definition: TONE }), say("A short beep."), callTool("write_sound", { definition: LOWER }, "call-2"), say("Lower and longer."));
  const first = await call(host, "prompt", { from: null, text: "a coin pickup", kind: "sound", wait_seconds: 5 });
  const [coin] = idsIn(first.content[0]);
  const take = sound(coin).data.take;
  assert.ok(take);
  assert.deepEqual(first, {
    error: false,
    content: [`Made 1 node with Claude Opus 5.5: ${coin}.`, [`sound ${coin} "a coin pickup": done. ${factsLine(take.facts)}`, "Claude Opus 5.5: A short beep.", "Its definition:", JSON.stringify(TONE)].join("\n")],
  });
  assert.deepEqual(script.asks, [{ kind: "sound" }, { kind: "sound" }]);

  const second = await call(host, "prompt", { from: coin, text: "lower", wait_seconds: 5 });
  const [lower] = idsIn(second.content[0]).filter((id) => id !== coin);
  assert.equal(second.content[0], `Made 1 node from sound ${coin} "a coin pickup" with Claude Opus 5.5: ${lower}.`);
  assert.deepEqual([sound(lower).data.take?.definition, sound(coin).data.take], [LOWER, take], "the new sound holds the new definition, and the one it came from is as it was");
  const asked = script.requests[2];
  assert.deepEqual(asked.slice(0, 2).map((m) => m.role), ["user", "assistant"], "the conversation of the sound it comes from carries over");
  assert.deepEqual(asked.at(-1)?.parts.map((p) => p.type), ["data-sound", "text"], "the prompt carries the sound it starts from");

  assert.deepEqual(await line(lower, "full"), { id: lower, kind: "sound", title: "lower", status: "done", seconds: Number(sound(lower).data.take?.facts.seconds.toFixed(3)), parent: coin, model: "Claude Opus 5.5", reply: "Lower and longer.", peak: Number(sound(lower).data.take?.facts.peak.toFixed(3)), rms: Number(sound(lower).data.take?.facts.rms.toFixed(3)), at: [Math.round(sound(lower).position.x), Math.round(sound(lower).position.y)] });
  assert.deepEqual(Object.keys(await line(lower, "compact")), ["id", "kind", "title", "status", "seconds", "parent"]);
  await end();
});

test("a new piece prompted over MCP with no kind turns into a sound when its model asks, and the answer reports a sound", async () => {
  const { host, script, sound, end } = await soundWorld(callTool("make_sound", {}), callTool("write_sound", { definition: TONE }, "call-2"), say("A beep."));
  const prompted = await call(host, "prompt", { from: null, text: "a coin pickup sound", wait_seconds: 5 });
  const [id] = idsIn(prompted.content[0]);
  assert.deepEqual([sound(id).data.take?.definition, prompted.content[1].split("\n")[0].startsWith(`sound ${id} "a coin pickup sound": done. `)], [TONE, true]);
  assert.deepEqual(script.asks, [{ kind: "art", handOff: true }, { kind: "sound" }, { kind: "sound" }]);
  await end();
});

test("a prompt from a blank sound fills it in place, and a failed run reads as failed in look and read_board", async () => {
  const { host, tabs: [a], both, sound, line, end } = await soundWorld(callTool("write_sound", { definition: TONE }), say("A beep."), new Error("overloaded"));
  const blank = a.addSound();
  await both();
  const filled = await call(host, "prompt", { from: blank, text: "a door creak", wait_seconds: 5 });
  assert.equal(filled.content[0], `Made 1 node from sound ${blank} "Sound" with Claude Opus 5.5: ${blank}.`);
  assert.deepEqual([sound(blank).data.title, sound(blank).data.take?.definition], ["a door creak", TONE]);

  const failed = await call(host, "prompt", { from: null, text: "a thud", kind: "sound", wait_seconds: 5 });
  const [thud] = idsIn(failed.content[0]);
  assert.equal(failed.content[1], `sound ${thud} "a thud": failed (retry continues it): overloaded. No sound yet. A prompt or write_sound from it makes a new sound.`);
  const record = await line(thud, "normal");
  assert.ok("status" in record && "error" in record && "blank" in record);
  assert.deepEqual([record.status, record.error, record.blank], ["failed", "overloaded", true]);
  await end();
});

test("retry over MCP continues a failed sound in place with a sound's request, and both tabs end on it", async () => {
  const { host, room, both, script, sound, end } = await soundWorld(new Error("overloaded"), callTool("write_sound", { definition: TONE }), say("A thud."));
  const failed = await call(host, "prompt", { from: null, text: "a thud", kind: "sound", wait_seconds: 5 });
  const [thud] = idsIn(failed.content[0]);
  const retried = await call(host, "retry", { node: thud, wait_seconds: 5 });
  const take = sound(thud).data.take;
  assert.ok(take);
  assert.deepEqual(retried.content, [`Retried sound ${thud} "a thud" with Claude Opus 5.5.`, [`sound ${thud} "a thud": done. ${factsLine(take.facts)}`, "Claude Opus 5.5: A thud.", "Its definition:", JSON.stringify(TONE)].join("\n")]);
  assert.deepEqual([script.asks, Object.keys(room.board.store.getSnapshot().doc.nodes)], [[{ kind: "sound" }, { kind: "sound" }, { kind: "sound" }], [thud]]);
  await both();
  const again = await call(host, "retry", { node: thud });
  assert.deepEqual(again.content, [`sound ${thud} "a thud" was not retried: its run finished; prompt from it to change its sound.`]);
  await end();
});

test("prompt refuses a kind its from contradicts, and a prompt for a sound that brings in anything but a style, and sends nothing", async () => {
  const { host, room, script, tabs: [a], both, end } = await soundWorld();
  const art = idsIn((await call(host, "draw", { title: "lamp", source: `use("pico8")\nsprite("lamp", "8")` })).content[0])[0];
  const [palette] = idsIn((await call(host, "write_palette", { title: "night", colors: ["#000000", "#ffffff"] })).content[0]);
  const [style] = idsIn((await call(host, "write_style", { text: "soft and low" })).content[0]);
  const blank = a.addSound();
  await both();
  const before = room.board.store.getSnapshot().doc;
  const refusals: Array<[object, string]> = [
    [{ from: blank, kind: "art" }, "a prompt from a sound makes a sound, not art"],
    [{ from: art, kind: "sound" }, "a prompt from an art node makes art. Send a prompt for a sound from a sound, a style or nothing"],
    [{ from: palette, kind: "sound" }, "a prompt from a palette makes art. Send a prompt for a sound from a sound, a style or nothing"],
    [{ from: blank, attached: [art] }, `a prompt for a sound brings in only a style, and ${art} is an art node`],
    [{ from: null, kind: "sound", attached: [style, palette] }, `a prompt for a sound brings in only a style, and ${palette} is a palette`],
    [{ from: null, attached: [blank] }, `a sound node cannot be brought into a prompt, and ${blank} is a sound`],
  ];
  for (const [args, why] of refusals) {
    const refused = await call(host, "prompt", { from: null, text: "a chime", ...args });
    assert.deepEqual(refused, { error: true, content: [`The prompt was not sent: ${why}.`] }, JSON.stringify(args));
  }
  assert.equal(room.board.store.getSnapshot().doc, before, "no node was made");
  assert.deepEqual(script.requests, [], "no request was sent");
  await end();
});

test("write_sound with the id of a sound a prompt made makes a new sound from it and leaves it as it was, and refuses one still working", async () => {
  const { host, room, sound, line, end } = await soundWorld(callTool("write_sound", { definition: TONE }), say("A beep."), "hang");
  const [made] = idsIn((await call(host, "prompt", { from: null, text: "a coin", kind: "sound", wait_seconds: 5 })).content[0]);
  const take = sound(made).data.take;
  const wrote = await call(host, "write_sound", { id: made, definition: LOWER });
  const [copy] = idsIn(wrote.content[0]);
  assert.match(wrote.content[0], new RegExp(`^Made sound ${copy} "a coin" from sound ${made} "a coin", which a prompt made and stays as it was: [\\d.]+ s long`));
  assert.deepEqual([sound(made).data.take, sound(copy).data.take?.definition, sound(copy).data.turn], [take, LOWER, []]);
  const record = await line(copy, "normal");
  assert.ok("parent" in record);
  assert.equal(record.parent, made);

  const [busy] = idsIn((await call(host, "prompt", { from: null, text: "a thud", kind: "sound", wait_seconds: 0 })).content[0]);
  const looked = await call(host, "look", { nodes: [busy] });
  assert.deepEqual(looked.content, [[`sound ${busy} "a thud": working.`, "Still working. Call look with wait_seconds to wait for it."].join("\n")]);
  const before = room.board.store.getSnapshot().doc;
  const refused = await call(host, "write_sound", { id: busy, definition: TONE });
  assert.deepEqual(refused, { error: true, content: [`Nothing was written: sound ${busy} "a thud" is still working, and write_sound never changes a sound a prompt made. Call look with wait_seconds to wait for it, then write_sound with its id makes a new sound from it.`] });
  assert.equal(room.board.store.getSnapshot().doc, before);
  await call(host, "remove", { nodes: [busy] });
  await end();
});

test("sound_guide returns the guide to sound definitions", async () => {
  const { host, end } = await soundWorld();
  const guide = await call(host, "sound_guide", {});
  assert.deepEqual([guide.error, guide.content[0].split("\n")[0]], [false, "# Writing a sound for Laken"]);
  await end();
});

test("a sound in a slot exports its WAV byte for byte; deleted, its slot keeps a copy on disk that a tab plays, exports and a project file carries, and undo makes the slot follow the node again", async () => {
  const { host, project, room, folders, dir: data, tabs: [a], both, end, sound } = await soundWorld();
  room.board.store.dispatch({ type: "export/folder", folder: "slot-sounds" });
  const [id] = idsIn((await call(host, "write_sound", { title: "Coin Pickup", definition: TONE })).content[0]);
  const take = sound(id).data.take ?? assert.fail("the sound holds a take");
  assert.deepEqual(await call(host, "fill_slot", { name: "pickup", node: id }), { error: false, content: [`pickup holds sound ${id} "Coin Pickup", written as pickup.wav.`] });
  const written = join(exportDir, "slot-sounds", "pickup.wav");
  const exported = async () => {
    await rm(written, { force: true });
    const out = await call(host, "export_slots", { names: ["pickup"] });
    assert.equal(out.error, false, out.content.join("\n"));
    return new Uint8Array(await readFile(written));
  };
  assert.deepEqual(await exported(), take.wav, "export_slots writes the stored WAV");

  a.remove([id]);
  await both();
  const slot = a.getSnapshot().doc.slots[0];
  assert.deepEqual(slot.fill, { kind: "sound", node: id, kept: { title: "Coin Pickup", take: { id: take.id, facts: take.facts } } }, "the tab sees the kept copy without its WAV");
  assert.deepEqual((await a.soundOf(take.id)).wav, take.wav, "the tab plays the kept copy");
  assert.deepEqual(await exported(), take.wav, "the kept copy exports the same bytes");
  await room.board.store.flush();
  const dir = join(data, "projects", project);
  assert.deepEqual(await readdir(join(dir, "kept")), [`${take.id}.wav`]);
  assert.deepEqual(new Uint8Array(await readFile(join(dir, "kept", `${take.id}.wav`))), take.wav);

  const { text } = await ask(direct(host), { kind: "file", project, page: room.board.store.getSnapshot().doc.pages[0].id, viewports: {} });
  const { id: imported } = await ask(direct(host), { kind: "import", file: text });
  const back = await folders.board(imported).load();
  const fill = back?.slots[0]?.fill;
  assert.deepEqual(fill?.kind === "sound" && fill.kept?.take.wav, take.wav, "the imported project keeps the copy's bytes");

  a.undo();
  await both();
  assert.deepEqual(a.getSnapshot().doc.slots[0].fill, { kind: "sound", node: id, kept: null }, "undo makes the slot follow the node again");
  await room.board.store.flush();
  assert.deepEqual(await readdir(join(dir, "kept")), [], "the copy's WAV goes when no slot keeps it");
  await end();
});
