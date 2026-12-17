import { Engine, dispatch } from "./engine.ts";
import type { EngineCall, EngineReply } from "./protocol.ts";
import { errInfo } from "./session.ts";

const sendCapturedBeforeArt = process.send?.bind(process);
if (sendCapturedBeforeArt === undefined) { throw new Error("the engine child must be started with an IPC channel"); }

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
/**
 * A Node without the net permission answers has("net") with false, as for any scope it does not
 * know, and still opens sockets. Such a Node also has no --allow-net flag.
 */
const guardsNet = process.allowedNodeEnvironmentFlags.has("--allow-net");
sendCapturedBeforeArt({ ready: true, locked: closeSignals() && guardsNet && !has("fs.write") && !has("net") && !has("child") && !has("worker") });

function surviveStrayArtErrors(): void {
  process.on("uncaughtException", () => {});
  process.on("unhandledRejection", () => {});
}
surviveStrayArtErrors();

const engine = new Engine();

process.on("message", (call: EngineCall) => {
  let reply: EngineReply;
  try {
    reply = { id: call.id, ok: true, value: dispatch(engine, call) };
  } catch (error) {
    reply = { id: call.id, ok: false, error: errInfo(error) };
  }
  sendCapturedBeforeArt(reply);
});
