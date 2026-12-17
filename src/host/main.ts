// The host process: `node --experimental-import-text src/host/main.ts`, started by the Next server
// (src/lib/host/link.ts) with a token in LAKEN_HOST_TOKEN. It takes the data folder, serves the host
// on a free port of 127.0.0.1 and says so over IPC. It ends when the Next server goes.
//
// Environment: LAKEN_DATA_DIR (default ~/.laken), LAKEN_EXPORT_DIR, LAKEN_URL (the Next server's
// address, for a second server to point at), and LAKEN_WATCH (folders that end the host once no run
// works, for the link to start one that runs the new code).
import { watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { inProcessTransport } from "../lib/agent/chat-step.ts";
import { STATIC_CATALOG, fetchCatalog } from "../lib/agent/models.ts";
import type { ModelCatalog } from "../lib/agent/models.ts";
import { serverImages } from "../lib/agent/server-images.ts";
import { createBoard } from "../lib/board/board.ts";
import { createChildEngineClient } from "../lib/engine/runtime/child-client.ts";
import type { HostMessage } from "../lib/host/protocol.ts";
import { createHost } from "./host.ts";
import { own } from "./owner.ts";
import { fileProjects } from "./projects.ts";
import { serve } from "./serve.ts";

/** The exit code of a host that ended to run the code as it is now. */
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
    // oxlint-disable-next-line no-console -- the composer falls back to Claude's efforts; the log keeps the cause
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
const host = createHost({
  folders: fileProjects(root),
  makeBoard: (storage) => createBoard({ storage, client: engine, transport: inProcessTransport(), images: serverImages }),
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
    await release();
    process.exit(code);
  })();
}

// One stray rejection must not end every run on the host. Logged, as the Next server logs it.
process.on("unhandledRejection", (reason) => {
  // oxlint-disable-next-line no-console -- the dev server's log is where a host bug shows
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

// oxlint-disable-next-line no-console -- the dev server's log says where the projects are
console.log(`[host] ${root} on 127.0.0.1:${served.port}`);
await tell({ type: "ready", port: served.port });
