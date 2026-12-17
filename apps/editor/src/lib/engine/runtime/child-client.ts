import { fork } from "node:child_process";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { messageOf } from "../core/errors.ts";
import { EngineClient } from "./client.ts";
import type { WorkerLike } from "./client.ts";
import type { EngineReply } from "./protocol.ts";

export interface ChildEngineOptions {
  root?: string;
  timeoutMs?: number;
  heapMb?: number;
}

function isReply(data: unknown): data is EngineReply {
  if (typeof data !== "object" || data === null || !("id" in data) || !("ok" in data) || typeof data.id !== "number") { return false; }
  if (data.ok === true) { return "value" in data; }
  return data.ok === false && "error" in data && typeof data.error === "object" && data.error !== null && "message" in data.error && typeof data.error.message === "string";
}

const CHILD_LIFETIME_STDERR_BYTES = 16 * 1024;

const envWithoutServerSecrets = () => ({ NODE_ENV: process.env.NODE_ENV });

// The packages the engine imports. pnpm links each from the app's node_modules into the
// workspace's store: the child resolves it through the link and loads it from the store.
const IMPORTED = ["acorn", "fflate"];

function packageFolders(root: string, name: string): Array<string> {
  const linked = join(root, "node_modules", name);
  return [...new Set([linked, realpathSync(linked)])];
}

const isReady = (data: unknown): data is { ready: true; locked: boolean } =>
  typeof data === "object" && data !== null && "ready" in data && data.ready === true && "locked" in data && typeof data.locked === "boolean";

function spawnChild(root: string, heapMb: number): WorkerLike {
  const engine = join(root, "src/lib/engine");
  const child = fork(join(engine, "runtime/child.ts"), [], {
    serialization: "advanced",
    env: envWithoutServerSecrets(),
    execArgv: [
      "--permission",
      `--allow-fs-read=${engine}`,
      ...IMPORTED.flatMap((name) => packageFolders(root, name)).map((folder) => `--allow-fs-read=${folder}`),
      `--max-old-space-size=${heapMb}`,
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      "--disable-warning=ExperimentalWarning",
    ],
    stdio: ["ignore", "ignore", "pipe", "ipc"],
  });
  let printed = 0;
  child.stderr?.on("data", (chunk: Buffer) => {
    if (printed >= CHILD_LIFETIME_STDERR_BYTES) { return; }
    const room = CHILD_LIFETIME_STDERR_BYTES - printed;
    printed += chunk.length;
    process.stderr.write(chunk.subarray(0, room));
    if (printed >= CHILD_LIFETIME_STDERR_BYTES) { process.stderr.write("\n[engine] the rest of this engine's output is not shown\n"); }
  });

  let state: "starting" | "ready" | "ended" = "starting";
  const early: Array<Parameters<WorkerLike["postMessage"]>[0]> = [];
  const awaited: Array<number> = [];

  const crash = (message: string) => {
    if (state === "ended") { return; }
    state = "ended";
    child.kill("SIGKILL");
    worker.onerror?.(new ErrorEvent("error", { message }));
  };

  const send = (call: Parameters<WorkerLike["postMessage"]>[0]) => {
    try {
      child.send(call);
    } catch (error) {
      awaited.splice(awaited.indexOf(call.id), 1);
      worker.onmessage?.(new MessageEvent("message", { data: { id: call.id, ok: false, error: { message: `${call.method} could not be sent to the engine: ${messageOf(error)}` } } }));
    }
  };

  const worker: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage(call) {
      if (state !== "ended") { awaited.push(call.id); }
      if (state === "ready") { send(call); }
      else if (state === "starting") { early.push(call); }
    },
    terminate() {
      // An art file can catch SIGTERM, so only SIGKILL ends a child stuck in a loop.
      state = "ended";
      child.kill("SIGKILL");
    },
  };

  child.on("message", (data: unknown) => {
    if (state === "ended") { return; }
    if (state === "starting") {
      if (!isReady(data)) { crash("the engine did not start"); return; }
      if (!data.locked) { crash("the engine could not be locked down, so art files were not run (Laken needs Node 25 or later)"); return; }
      state = "ready";
      for (const call of early.splice(0)) { send(call); }
      return;
    }
    if (!isReply(data) || data.id !== awaited[0]) { crash("the engine sent a message it could not have sent"); return; }
    awaited.shift();
    worker.onmessage?.(new MessageEvent("message", { data }));
  });
  child.on("error", (error) => crash(error.message));
  child.on("exit", (code, signal) => crash(signal === null ? `exited with code ${code}` : `stopped by ${signal}`));
  return worker;
}

export function createChildEngineClient({ root = process.cwd(), timeoutMs, heapMb = 1024 }: ChildEngineOptions = {}): EngineClient {
  return new EngineClient(() => spawnChild(root, heapMb), timeoutMs);
}
