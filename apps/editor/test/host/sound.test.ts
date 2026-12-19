import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createSoundRenderer } from "@laken/sound/runtime/client";
import type { NodeId } from "../../src/lib/board/doc.ts";
import { decodeProject } from "../../src/lib/board/project-file.ts";
import type { StoredBoard } from "../../src/lib/board/storage.ts";
import { LiveStore, ask } from "../../src/lib/live/client.ts";
import { converged, direct, ready, world } from "../live/world.ts";
import { call, idsIn } from "./mcp-call.ts";

const renderer = createSoundRenderer();
const exportDir = await mkdtemp(join(tmpdir(), "laken-sound-export-"));
after(async () => {
  renderer.dispose();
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

async function soundWorld() {
  const made = await world({ renderer, exportDir });
  const tabs = ["a", "b"].map((session) => new LiveStore(direct(made.host), session, made.project));
  await Promise.all(tabs.map(ready));
  const both = () => converged(made.room, made.engine, tabs);
  const end = async () => {
    for (const tab of tabs) { await tab.close(); }
    await made.host.close();
  };
  return { ...made, tabs, both, end };
}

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
  for (const tab of [a, b]) { assert.deepEqual(tab.getSnapshot().doc.nodes[id].data, { title: "coin", take: { id: take.id, facts: take.facts } }); }
  const asked = await a.soundOf(id);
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

test("write_sound with id gives a sound node a new take in place; read_board lists it, look gives its facts and definition, and art tools refuse it with what works", async () => {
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
  for (const [tool, args] of [["history", { node: blank }], ["export", { node: blank }], ["fill_slot", { name: "door", node: blank }], ["compare", { a: { node: blank }, b: { node: blank, rev: "x" } }]] as const) {
    const refused = await call(host, tool, args);
    assert.ok(refused.error && refused.content[0].includes("For a sound, write_sound gives it a new take"), `${tool}: ${refused.content[0]}`);
  }
  const drawn = await call(host, "draw", { node: blank, source: "x" });
  assert.ok(drawn.error && drawn.content[0].includes("is a sound, and draw writes art. For a sound"), drawn.content[0]);
  const prompted = await call(host, "prompt", { from: blank, text: "make it louder", wait_seconds: 0 });
  assert.deepEqual(prompted, { error: true, content: ["The prompt was not sent: a prompt cannot be sent from a sound node yet; an outside agent changes its take with write_sound."] });
  await end();
});

test("sound_guide returns the guide to sound definitions", async () => {
  const { host, end } = await soundWorld();
  const guide = await call(host, "sound_guide", {});
  assert.deepEqual([guide.error, guide.content[0].split("\n")[0]], [false, "# Writing a sound for Laken"]);
  await end();
});
