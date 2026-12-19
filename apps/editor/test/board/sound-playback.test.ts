import { test } from "node:test";
import assert from "node:assert/strict";
import { cardPlayback, playbackMachine, togglesFor } from "../../src/components/board/sound-playback.ts";
import type { Playback, PlaybackEvent, PlaybackState } from "../../src/components/board/sound-playback.ts";
import { enterAction } from "../../src/lib/board/view.ts";
import { art, id, sound, style, take } from "./support.ts";

const [door, bell] = [id("door"), id("bell")];
const IDLE: PlaybackState = { status: "idle" };
const run = (events: ReadonlyArray<PlaybackEvent>, from: PlaybackState = IDLE) => events.reduce(playbackMachine.reducer, from);
const press = (state: PlaybackState, node = door, heard = "t1") => run(togglesFor(state, node, heard), state);

test("play loads the take, then plays it until it ends or play is pressed again", () => {
  const loading = press(IDLE);
  assert.deepEqual(loading, { status: "loading", node: door, take: "t1" });
  const playing = run([{ type: "loaded" }], loading);
  assert.deepEqual(playing, { status: "playing", node: door, take: "t1" });
  assert.deepEqual([run([{ type: "ended" }], playing), press(playing), press(loading)], [IDLE, IDLE, IDLE]);
});

test("a load that fails shows on its card in one line, and play tries again", () => {
  const failed = run([{ type: "fail", error: "Could not play: Laken answered 404" }], press(IDLE));
  assert.deepEqual(failed, { status: "failed", node: door, error: "Could not play: Laken answered 404" });
  assert.deepEqual(cardPlayback(failed, door, "t1"), { status: "failed", error: "Could not play: Laken answered 404" });
  assert.deepEqual(press(failed), { status: "loading", node: door, take: "t1" });
});

test("one sound plays at a time: play on another sound stops the first and starts the second afresh", () => {
  const playing = run([{ type: "loaded" }], press(IDLE));
  assert.deepEqual(togglesFor(playing, bell, "t2"), [{ type: "toggle", node: bell, take: "t2" }, { type: "toggle", node: bell, take: "t2" }], "two toggles, so the state is left and entered again");
  assert.deepEqual(press(playing, bell, "t2"), { status: "loading", node: bell, take: "t2" });
  assert.deepEqual(press(press(IDLE), bell, "t2"), { status: "loading", node: bell, take: "t2" }, "the same while the first still loads");
  assert.deepEqual([cardPlayback(playing, door, "t1"), cardPlayback(playing, bell, "t2"), cardPlayback(playing, door, "t0")], [{ status: "playing" }, { status: "idle" }, { status: "idle" }]);
});

test("the loading effect plays once the take is decoded, and a load that is left does not send", async () => {
  const sent: Array<PlaybackEvent> = [];
  const loads: Array<PromiseWithResolvers<void>> = [];
  const playback: Playback = {
    load: () => {
      loads.push(Promise.withResolvers<void>());
      return loads.at(-1)?.promise ?? Promise.reject(new Error("no load"));
    },
    play: () => () => {},
  };
  const loading = press(IDLE);
  assert.equal(loading.status, "loading");
  const { effect } = playbackMachine.states.loading;
  assert.ok(effect && loading.status === "loading");
  effect(loading, (event) => sent.push(event), () => playback);
  const leave = effect(loading, (event) => sent.push(event), () => playback);
  leave?.();
  loads[0].resolve();
  loads[1].reject(new Error("decode failed"));
  await Promise.allSettled(loads.map((l) => l.promise));
  await Promise.resolve();
  assert.deepEqual(sent, [{ type: "loaded" }]);
});

const pick = (...names: Array<string>) => ({ mode: "board" as const, selected: names.map(id) });

test("Enter opens the one art node selected and plays the one sound with a take selected; otherwise it does nothing", () => {
  const nodes = Object.fromEntries([art("lamp"), style("look"), sound("door", { take: take("t1") }), sound("bell")].map((n) => [n.id, n]));
  assert.deepEqual(
    [enterAction(pick("lamp"), nodes), enterAction(pick("door"), nodes), enterAction(pick("bell"), nodes), enterAction(pick("look"), nodes), enterAction(pick("door", "lamp"), nodes), enterAction({ mode: "focus", node: id("lamp") }, nodes)],
    [{ kind: "open", node: id("lamp") }, { kind: "play", node: door, take: "t1" }, null, null, null, null],
  );
});
