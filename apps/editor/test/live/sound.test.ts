import assert from "node:assert/strict";
import { test } from "node:test";
import { createSoundRenderer } from "@laken/sound/runtime/client";
import { agentBoard } from "../../src/lib/board/agent-board.ts";
import type { NodeId } from "../../src/lib/board/doc.ts";
import { decodeProject } from "../../src/lib/board/project-file.ts";
import type { StoredBoard } from "../../src/lib/board/storage.ts";
import { LiveStore, ask } from "../../src/lib/live/client.ts";
import { standInRenderer } from "../support/sound-stand-in.ts";
import type { SoundRendering } from "../../src/lib/board/sounds.ts";
import { converged, direct, ready, world } from "./world.ts";

async function pair(renderer?: SoundRendering) {
  const made = await world({ renderer });
  const tabs = ["a", "b"].map((session) => new LiveStore(direct(made.host), session, made.project));
  await Promise.all(tabs.map(ready));
  const [a, b] = tabs;
  const agent = agentBoard(made.room.board);
  const both = () => converged(made.room, made.engine, tabs);
  const end = async () => {
    for (const tab of tabs) { await tab.close(); }
    await made.host.close();
  };
  return { ...made, a, b, agent, both, end };
}

const tone = (gain: number) => ({ source: { type: "sine", frequency: 440 }, envelope: { decay: 0.2 }, gain });

const hostTake = (room: Awaited<ReturnType<typeof world>>["room"], id: NodeId) => {
  const node = room.board.store.getSnapshot().doc.nodes[id];
  return node?.kind === "sound" ? node.data.take : undefined;
};

const wavOf = (board: StoredBoard | null, id: NodeId) => {
  const node = board?.nodes.find((n) => n.id === id);
  return node?.kind === "sound" ? node.data.take?.wav : undefined;
};

function format(wav: Uint8Array) {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const text = (at: number) => String.fromCharCode(...wav.subarray(at, at + 4));
  return { riff: text(0), wave: text(8), channels: view.getUint16(22, true), rate: view.getUint32(24, true), bits: view.getUint16(34, true), seconds: view.getUint32(40, true) / 2 / 44_100 };
}

test("a sound an agent writes shows in both tabs as a card without its WAV, and a tab asks the host for the WAV", async () => {
  const { a, b, agent, room, both, end } = await pair();
  const heard = await agent.sounds.take(tone(0.5));
  assert.ok(heard.ok);
  const id = agent.store.writeSound({ title: "beep", take: heard.take });
  await both();
  const { take } = heard;
  for (const tab of [a, b]) {
    const card = tab.getSnapshot().doc.nodes[id];
    assert.deepEqual(card.kind === "sound" && card.data, { title: "beep", take: { id: take.id, facts: take.facts }, lastRun: null, digest: { messages: 0, model: "Claude Opus 5.5", reply: null, prompt: null } });
  }
  const asked = await b.soundOf(take.id);
  assert.deepEqual(asked, { take: take.id, wav: take.wav });
  assert.deepEqual(format(asked.wav), { riff: "RIFF", wave: "WAVE", channels: 1, rate: 44_100, bits: 16, seconds: take.facts.seconds });
  assert.equal(hostTake(room, id), take);
  await end();
});

test("a definition that does not fit or renders silent is refused with each problem and stores nothing; one that clips is stored and says so", async () => {
  const { agent, room, end } = await pair();
  const before = room.board.store.getSnapshot().doc;
  assert.deepEqual(await agent.sounds.take({ source: { type: "kazoo" }, gain: 3 }), {
    ok: false,
    problems: ["source.type: source type \"kazoo\" is not available. Use one of: sine, triangle, square, sawtooth, noise, wavetable", "gain: Too big: expected number to be <=1"],
  });
  const silent = await agent.sounds.take(tone(0));
  assert.deepEqual([silent.ok, !silent.ok && silent.problems[0].startsWith("the render is silent")], [false, true]);
  assert.equal(room.board.store.getSnapshot().doc, before, "nothing was stored");
  const loud = await agent.sounds.take({ layers: [tone(0.8), tone(0.8)] });
  assert.ok(loud.ok);
  const id = agent.store.writeSound({ take: loud.take });
  assert.deepEqual([hostTake(room, id)?.facts.clips, hostTake(room, id)?.facts.peak.toFixed(3)], [true, "1.600"]);
  await end();
});

test("a take written into a sound node replaces its take and keeps its place; an art node, a removed node or a missing one is refused", async () => {
  const { a, agent, room, both, end } = await pair();
  const blank = a.addSound();
  const lamp = a.addArt({ title: "lamp", source: "" });
  await both();
  const heard = await agent.sounds.take(tone(0.4));
  assert.ok(heard.ok);
  const at = room.board.store.getSnapshot().doc.nodes[blank].position;
  assert.equal(agent.store.writeSound({ id: blank, title: "chime", take: heard.take }), blank);
  const node = room.board.store.getSnapshot().doc.nodes[blank];
  assert.deepEqual([node.kind, node.data.title, node.position, hostTake(room, blank)], ["sound", "chime", at, heard.take]);
  assert.throws(() => agent.store.writeSound({ id: lamp, take: heard.take }), /node .+ is a art node, not a sound/);
  a.remove([blank]);
  await both();
  assert.throws(() => agent.store.writeSound({ id: blank, take: heard.take }), /is not on the board/);
  await end();
});

test("a tab adds a blank sound and renames it, both tabs agree, and undo after a take takes back the name but keeps the take", async () => {
  const { a, b, agent, room, both, end } = await pair();
  const id = a.addSound();
  await both();
  assert.deepEqual(b.getSnapshot().doc.nodes[id].data, { title: "Sound", take: null, lastRun: null, digest: { messages: 0, model: "Claude Opus 5.5", reply: null, prompt: null } });
  b.dispatch({ type: "sound/rename", id, title: "door" });
  b.seal();
  await both();
  const heard = await agent.sounds.take(tone(0.3));
  assert.ok(heard.ok);
  agent.store.writeSound({ id, title: "creak", take: heard.take });
  await both();
  a.undo();
  await both();
  assert.deepEqual([b.getSnapshot().doc.nodes[id].data.title, hostTake(room, id)], ["door", heard.take]);
  await end();
});

test("duplicating, pasting, saving and exporting a sound copy its WAV bytes and never render it again", async () => {
  const stand = standInRenderer();
  const { a, agent, room, folders, project, host, both, end } = await pair(stand.renderer);
  const heard = await agent.sounds.take(tone(0.5));
  assert.ok(heard.ok);
  const id = agent.store.writeSound({ take: heard.take });
  await both();
  const [copy] = a.duplicate([id]);
  const [pasted] = a.paste(a.copy([id])) ?? assert.fail("nothing pasted");
  await both();
  assert.deepEqual([hostTake(room, copy)?.wav, hostTake(room, pasted)?.wav], [heard.take.wav, heard.take.wav]);
  await room.board.store.flush();
  const saved = await folders.board(project).load();
  assert.deepEqual([wavOf(saved, id), wavOf(saved, copy), wavOf(saved, pasted)], [heard.take.wav, heard.take.wav, heard.take.wav]);
  const { text } = await ask(direct(host), { kind: "file", project, page: room.board.store.getSnapshot().doc.pages[0].id, viewports: {} });
  const file = decodeProject(text);
  assert.ok(file.ok);
  assert.deepEqual(wavOf(file.board, id), heard.take.wav);
  const { id: imported } = await ask(direct(host), { kind: "import", file: text });
  const back = await folders.board(imported).load();
  assert.deepEqual(back?.nodes.flatMap((n) => (n.kind === "sound" ? [n.data.take?.wav] : [])), [heard.take.wav, heard.take.wav, heard.take.wav]);
  assert.equal(stand.rendered.length, 1, "one render, for the take the agent wrote");
  await end();
});

test("the host's renderer child renders a noise sound to a mono 16-bit 44.1 kHz WAV as long as its facts say", async () => {
  const renderer = createSoundRenderer();
  const { agent, end } = await pair(renderer);
  const heard = await agent.sounds.take({ source: { type: "noise", color: "white" }, envelope: { decay: 0.15 }, gain: 0.4 });
  await renderer.dispose();
  assert.ok(heard.ok, heard.ok ? "" : heard.problems.join("; "));
  assert.deepEqual(format(heard.take.wav), { riff: "RIFF", wave: "WAVE", channels: 1, rate: 44_100, bits: 16, seconds: heard.take.facts.seconds });
  assert.ok(heard.take.facts.seconds > 0.1 && heard.take.facts.seconds <= 0.26, `${heard.take.facts.seconds} s`);
  await end();
});
