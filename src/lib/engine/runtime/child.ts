// The engine in a child process of the Laken server. Art files are code a model wrote, so the
// server starts this process locked down by Node's permission model (see child-client.ts): it reads
// only the engine's own files and packages, and cannot write files, open the network, start
// processes or workers, or see the server's environment. Runs as plain Node, never bundled.
import { Engine, dispatch } from "./engine.ts";
import type { EngineCall, EngineReply } from "./protocol.ts";
import { errInfo } from "./session.ts";

/** Taken before any art file runs, so a file that replaces process.send cannot stop the replies. */
const send = process.send?.bind(process);
if (send === undefined) { throw new Error("the engine child must be started with an IPC channel"); }

const has = (scope: "fs.write" | "net" | "child" | "worker") => process.permission?.has(scope) ?? true;
// The server uses this process only when it reports itself locked down.
send({ ready: true, locked: !has("fs.write") && !has("net") && !has("child") && !has("worker") });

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
