// The engine in a child process of the Laken server. Art files are code a model wrote, so the
// server starts this process locked down by Node's permission model (see child-client.ts): it reads
// only the engine's own files and packages, and cannot write files, open the network, start
// processes or workers, signal other processes, or see the server's environment. Runs as plain
// Node, never bundled.
import { Engine, dispatch } from "./engine.ts";
import type { EngineCall, EngineReply } from "./protocol.ts";
import { errInfo } from "./session.ts";

/** Taken before any art file runs, so a file that replaces process.send cannot stop the replies. */
const send = process.send?.bind(process);
if (send === undefined) { throw new Error("the engine child must be started with an IPC channel"); }

const off = (what: string) => () => { throw new Error(`${what} is off in the engine`); };
const lock = (target: object, name: string, value: () => never) => Object.defineProperty(target, name, { value, writable: false, configurable: false, enumerable: false });

/**
 * Node's permission model does not cover signals or process priority: closed here, for good,
 * before any art file runs, so a file cannot signal or slow the user's other processes.
 */
function closeSignals(): boolean {
  lock(process, "kill", off("process.kill"));
  lock(process, "_kill", off("process._kill"));
  // Sends SIGUSR1 to any pid, which ends a process with no handler for it.
  lock(process, "_debugProcess", off("process._debugProcess"));
  lock(process.getBuiltinModule("node:os"), "setPriority", off("os.setPriority"));
  process.getBuiltinModule("node:module").syncBuiltinESMExports();
  try {
    process.kill(process.pid, 0);
    return false;
  } catch {
    return true;
  }
}

const has = (scope: "fs.write" | "net" | "child" | "worker") => process.permission?.has(scope) ?? true;
// The server uses this process only when it reports itself locked down.
send({ ready: true, locked: closeSignals() && !has("fs.write") && !has("net") && !has("child") && !has("worker") });

// An art file's stray promise or timer callback must not end the process with the files it holds.
process.on("uncaughtException", () => {});
process.on("unhandledRejection", () => {});

const engine = new Engine();

process.on("message", (call: EngineCall) => {
  let reply: EngineReply;
  try {
    reply = { id: call.id, ok: true, value: dispatch(engine, call) };
  } catch (error) {
    reply = { id: call.id, ok: false, error: errInfo(error) };
  }
  send(reply);
});
