import { watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { createChildEngineClient } from "@laken/engine/runtime/child-client";
import { createSoundRenderer } from "@laken/sound/runtime/client";
import { inProcessTransport } from "../lib/agent/chat-step.ts";
import { STATIC_CATALOG, fetchCatalog } from "../lib/agent/models.ts";
import type { ModelCatalog } from "../lib/agent/models.ts";
import { serverImages } from "../lib/agent/server-images.ts";
import { createBoard } from "../lib/board/board.ts";
import type { HostMessage } from "../lib/host/protocol.ts";
import { createHost } from "./host.ts";
import { own } from "./owner.ts";
import { fileProjects } from "./projects.ts";
import { serve } from "./serve.ts";

const RELOAD = 75;

const tell = (message: HostMessage) => new Promise<void>((done) => {
  if (process.send) { process.send(message, () => done()); } else { done(); }
});

const token = process.env.LAKEN_HOST_TOKEN;
if (!token) { throw new Error("LAKEN_HOST_TOKEN is not set: the Next server starts the host."); }
delete process.env.LAKEN_HOST_TOKEN;
const root = resolve(process.env.LAKEN_DATA_DIR || join(homedir(), ".laken"));

const owned = await own(root, process.env.LAKEN_URL ?? "another Laken server");
if (owned.kind === "held") {
  await tell({ type: "held", url: owned.url });
  process.exit(0);
}
const { release } = owned;

const HOUR = 3_600_000;
const FEW_MINUTES = 300_000;
async function readCatalog(): Promise<{ catalog: ModelCatalog; until: number }> {
  try {
    return { catalog: await fetchCatalog(), until: Date.now() + HOUR };
  } catch (error) {
    // oxlint-disable-next-line no-console
    console.error("[models]", error);
    return { catalog: STATIC_CATALOG, until: Date.now() + FEW_MINUTES };
  }
}
let read: Promise<{ catalog: ModelCatalog; until: number }> | undefined;
async function catalog(): Promise<ModelCatalog> {
  if (read === undefined || (await read).until <= Date.now()) { read = readCatalog(); }
  return (await read).catalog;
}

const engine = createChildEngineClient();
const renderer = createSoundRenderer();
const host = createHost({
  folders: fileProjects(root),
  makeBoard: (storage) => createBoard({ storage, client: engine, renderer, transport: inProcessTransport(), images: serverImages }),
  catalog,
  exportDir: process.env.LAKEN_EXPORT_DIR,
});
const served = await serve((request) => host.fetch(request), token);

const watchers: Array<FSWatcher> = [];
let ending: Promise<void> | undefined;
function end(code: number): void {
  ending ??= (async () => {
    for (const watcher of watchers) { watcher.close(); }
    await host.close();
    await served.close();
    engine.dispose();
    await renderer.dispose();
    await release();
    process.exit(code);
  })();
}

process.on("unhandledRejection", (reason) => {
  // oxlint-disable-next-line no-console
  console.error("[host] unhandled rejection", reason);
});
process.on("disconnect", () => end(0));
process.on("SIGTERM", () => end(0));
process.on("SIGINT", () => end(0));

let reloading = false;
for (const folder of (process.env.LAKEN_WATCH ?? "").split(delimiter).filter(Boolean)) {
  watchers.push(watch(folder, { recursive: true }, () => {
    if (reloading) { return; }
    reloading = true;
    void host.idle().then(() => end(RELOAD));
  }));
}

// oxlint-disable-next-line no-console
console.log(`[host] ${root} on 127.0.0.1:${served.port}`);
await tell({ type: "ready", port: served.port });
