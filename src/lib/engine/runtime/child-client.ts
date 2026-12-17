// The engine client for the Laken server: each worker is a child process (child.ts) that Node's
// permission model locks down, since art files are code a model wrote. Server only.
import { fork } from "node:child_process";
import { join } from "node:path";
import { EngineClient } from "./client.ts";
import type { WorkerLike } from "./client.ts";
import type { EngineReply } from "./protocol.ts";

export interface ChildEngineOptions {
  /** The folder holding src/ and node_modules/. The server's working folder by default. */
  root?: string;
  /** How long one call may run before its child is killed. */
  timeoutMs?: number;
  /** The most memory one child's heap may take, in MB. An art file past it ends its child, not the server. */
  heapMb?: number;
}

/**
 * Only an object shaped like a reply passes. An art file can reach the IPC channel and send
 * anything, so a message is data that may lie, never code: a child that sends something else is
 * treated as crashed.
 */
function isReply(data: unknown): data is EngineReply {
  if (typeof data !== "object" || data === null || !("id" in data) || !("ok" in data) || typeof data.id !== "number") { return false; }
  if (data.ok === true) { return "value" in data; }
  return data.ok === false && "error" in data && typeof data.error === "object" && data.error !== null && "message" in data.error && typeof data.error.message === "string";
}

/** How much an engine child may write to the server's log over its life: an art file can print. */
const STDERR_BYTES = 16 * 1024;

const isReady = (data: unknown): data is { ready: true; locked: boolean } =>
  typeof data === "object" && data !== null && "ready" in data && data.ready === true && "locked" in data && typeof data.locked === "boolean";

/** One locked-down child as the client's worker. */
function spawnChild(root: string, heapMb: number): WorkerLike {
  const engine = join(root, "src/lib/engine");
  const child = fork(join(engine, "runtime/child.ts"), [], {
    serialization: "advanced",
    // Nothing else of the server's environment: it holds the model providers' keys.
    env: { NODE_ENV: process.env.NODE_ENV },
    execArgv: [
      "--permission",
      `--allow-fs-read=${engine}`,
      `--allow-fs-read=${join(root, "node_modules")}`,
      `--max-old-space-size=${heapMb}`,
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      "--disable-warning=ExperimentalWarning",
    ],
    stdio: ["ignore", "ignore", "pipe", "ipc"],
  });
  let printed = 0;
  child.stderr?.on("data", (chunk: Buffer) => {
    if (printed >= STDERR_BYTES) { return; }
    const room = STDERR_BYTES - printed;
    printed += chunk.length;
    process.stderr.write(chunk.subarray(0, room));
    if (printed >= STDERR_BYTES) { process.stderr.write("\n[engine] the rest of this engine's output is not shown\n"); }
  });

  let state: "starting" | "ready" | "ended" = "starting";
  /** Calls posted before the child said it is locked down, sent once it has. */
  const early: Array<Parameters<WorkerLike["postMessage"]>[0]> = [];
  /** The ids of the calls not answered yet, oldest first. The engine answers each before it reads the next. */
  const awaited: Array<number> = [];

  const crash = (message: string) => {
    if (state === "ended") { return; }
    state = "ended";
    child.kill("SIGKILL");
    worker.onerror?.(new ErrorEvent("error", { message }));
  };

  const send = (call: Parameters<WorkerLike["postMessage"]>[0]) => {
    // The channel closes when the child dies; its exit event reports that.
    try { child.send(call); } catch { /* reported by exit */ }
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
    // A reply to a later call, or to none, is an art file speaking for the engine.
    if (!isReply(data) || data.id !== awaited[0]) { crash("the engine sent a message it could not have sent"); return; }
    awaited.shift();
    worker.onmessage?.(new MessageEvent("message", { data }));
  });
  child.on("error", (error) => crash(error.message));
  child.on("exit", (code, signal) => crash(signal === null ? `exited with code ${code}` : `stopped by ${signal}`));
  return worker;
}

/** An engine client whose workers are locked-down child processes. */
export function createChildEngineClient({ root = process.cwd(), timeoutMs, heapMb = 1024 }: ChildEngineOptions = {}): EngineClient {
  return new EngineClient(() => spawnChild(root, heapMb), timeoutMs);
}
