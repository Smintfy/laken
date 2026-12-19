import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { isDeepStrictEqual } from "node:util";
import type { ChatTransport, UIMessageChunk } from "ai";
import type { StudioUIMessage } from "../../src/lib/agent/tools.ts";
import { serverImages } from "../../src/lib/agent/server-images.ts";
import { createBoard } from "../../src/lib/board/board.ts";
import { lightDoc } from "../../src/lib/board/delta.ts";
import { FIRST_PAGE_ID } from "../../src/lib/board/doc.ts";
import type { Asker } from "../../src/lib/board/store.ts";
import { BOARD_VIEW, FIRST_SIGHT } from "../../src/lib/board/view.ts";
import { createHost } from "../../src/host/host.ts";
import type { Host } from "../../src/host/host.ts";
import { fileProjects } from "../../src/host/projects.ts";
import type { ProjectFolders } from "../../src/host/projects.ts";
import type { LiveStore, Link } from "../../src/lib/live/client.ts";
import { pause, say, writeArt } from "../board/chat.ts";
import { inProcessClient } from "../support/in-process.ts";
import { standInRenderer } from "../support/sound-stand-in.ts";
import type { SoundRendering } from "../../src/lib/board/sounds.ts";

const root = await mkdtemp(join(tmpdir(), "laken-live-"));
after(() => rm(root, { recursive: true, force: true }));
let worlds = 0;

export const AGENT: Asker = { by: { kind: "agent" }, page: FIRST_PAGE_ID, view: BOARD_VIEW, sight: FIRST_SIGHT };
export const art = (n: number) => `use("pico8")\nsprite("slime", "${"123456789abcdef"[n % 15]}b\\nb8")`;

export function model() {
  const wrote = new Map<string, string>();
  const asked = new Map<string, number>();
  const held = new Map<string, PromiseWithResolvers<void>>();
  let n = 0;
  const transport: ChatTransport<StudioUIMessage> = {
    sendMessages: async ({ chatId, messages }) => {
      asked.set(chatId, (asked.get(chatId) ?? 0) + 1);
      await held.get(chatId)?.promise;
      const last = messages.at(-1);
      let reply: Array<UIMessageChunk>;
      if (last?.role === "user") {
        const source = art(n++);
        wrote.set(chatId, source);
        reply = writeArt(source);
      } else {
        reply = say(`Drew ${chatId}.`);
      }
      return new ReadableStream({ start: (controller) => { for (const chunk of reply) { controller.enqueue(chunk); } controller.close(); } });
    },
    reconnectToStream: async () => null,
  };
  const hold = (id: string) => { held.set(id, Promise.withResolvers()); };
  const release = (id: string) => held.get(id)?.resolve();
  return { transport, wrote, asked, hold, release };
}

export async function world({ exportDir, transport, renderer = standInRenderer().renderer, wrap = (made) => made }: { exportDir?: string; transport?: ChatTransport<StudioUIMessage>; renderer?: SoundRendering; wrap?: (folders: ProjectFolders) => ProjectFolders } = {}) {
  const dir = join(root, `w${worlds++}`);
  const folders = fileProjects(dir);
  const drawer = model();
  const engine = inProcessClient();
  const host = createHost({ folders: wrap(folders), exportDir, makeBoard: (storage) => createBoard({ storage, client: engine.client, renderer, transport: transport ?? drawer.transport, images: serverImages, lingerMs: 0 }) });
  const [{ id: project }] = await host.projects();
  const room = await host.room(project);
  return { host, project, room, drawer, engine, folders, dir };
}

export const direct = (host: Host): Link => (path, init) => host.fetch(new Request(`http://laken.test${path}`, init));

type Subscribe = (listener: () => void) => () => void;

export function when(done: () => boolean, sources: ReadonlyArray<Subscribe>): Promise<void> {
  if (done()) { return Promise.resolve(); }
  const { promise, resolve } = Promise.withResolvers<void>();
  const stops = sources.map((subscribe) => subscribe(() => {
    if (!done()) { return; }
    for (const stop of stops) { stop(); }
    resolve();
  }));
  return promise;
}

const GIVE_UP_MS = 10_000;

const waitThenLetTheAssertionShowTheDiff = async (settled: Promise<void>): Promise<void> => { await Promise.race([settled, pause(GIVE_UP_MS)]); };

export async function converged(room: Awaited<ReturnType<typeof world>>["room"], engine: ReturnType<typeof inProcessClient>, tabs: ReadonlyArray<LiveStore>): Promise<void> {
  await when(() => room.board.runs.getSnapshot().size === 0, [room.board.runs.subscribe]);
  await engine.idle();
  await room.board.store.flush();
  for (const tab of tabs) { await tab.settled(); }
  const host = () => lightDoc(room.board.store.getSnapshot().doc);
  await waitThenLetTheAssertionShowTheDiff(when(() => tabs.every((tab) => isDeepStrictEqual(tab.getSnapshot().doc, host())), [room.board.store.subscribe, ...tabs.map((tab) => tab.subscribe)]));
  for (const [i, tab] of tabs.entries()) { assert.deepEqual(tab.getSnapshot().doc, host(), `tab ${i}`); }
}

export const ready = (tab: LiveStore) => when(() => tab.getSnapshot().ready, [tab.subscribe]);

