// Art files are code a model wrote, and any of them can reach this worker's real global, so the
// worker seals its ways out before one runs. Its script is also served with a Content-Security-Policy
// that allows no connection (apps/editor/next.config.ts).
import { Engine, dispatch } from "./engine.ts";
import type { EngineCall, EngineReply } from "./protocol.ts";
import { errInfo } from "./session.ts";

const scope: {
  onmessage: ((event: MessageEvent<EngineCall>) => void) | null;
  postMessage(reply: EngineReply): void;
} = self;
/** Taken before the seal, which takes postMessage off the global so an art file cannot answer for the engine. */
const reply = scope.postMessage.bind(scope);

/** The worker's ways out, by why an art file must not have them. Absent ones are sealed too, in case a browser adds them. */
const SEALED = {
  /** A request to Laken's own server steers the board and spends credits; one to another server carries data away. */
  network: ["fetch", "XMLHttpRequest", "WebSocket", "WebSocketStream", "EventSource", "WebTransport", "FontFace", "importScripts"],
  /** Storage the page shares: the projects a browser kept, and what navigator opens (storage, locks, devices). */
  storage: ["indexedDB", "caches", "navigator", "webkitRequestFileSystem", "webkitRequestFileSystemSync", "webkitResolveLocalFileSystemURL", "webkitResolveLocalFileSystemSyncURL"],
  /** Channels to the page and its other tabs. */
  messaging: ["BroadcastChannel", "postMessage"],
  /** A nested worker would start unsealed. */
  workers: ["Worker", "SharedWorker"],
} as const;

/** The global and the prototypes it inherits from: an art file reaches each of them, so a name is sealed on each that has it. */
function chain(global: object): Array<object> {
  const objects: Array<object> = [];
  for (let at: object | null = global; at !== null; at = Reflect.getPrototypeOf(at)) { objects.push(at); }
  return objects;
}

const reachable = (global: object, name: string) => chain(global).some((at) => {
  const held = Object.getOwnPropertyDescriptor(at, name);
  return held !== undefined && !("value" in held && held.value === undefined);
});

/** Seals each name for good, and returns those an art file can still reach. */
function seal(global: object): Array<string> {
  const names: Array<string> = Object.values(SEALED).flat();
  for (const at of chain(global)) {
    for (const name of names) {
      if (at !== global && !Object.hasOwn(at, name)) { continue; }
      try {
        Object.defineProperty(at, name, { value: undefined, writable: false, enumerable: false, configurable: false });
      } catch {
        // A property the browser will not let go of; the check below reports it.
      }
    }
  }
  // oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-call -- the global as an art file gets it
  const fresh: object = Function("return this")();
  return names.filter((name) => reachable(fresh, name));
}

// The worker's modules have all loaded by now, and the engine loads nothing later, so nothing needs a sealed name again.
const unsealed = seal(self);
const engine = new Engine();

const answer: (call: EngineCall) => EngineReply = unsealed.length === 0
  ? (call) => {
    try {
      return { id: call.id, ok: true, value: dispatch(engine, call) };
    } catch (error) {
      return { id: call.id, ok: false, error: errInfo(error) };
    }
  }
  : (call) => ({ id: call.id, ok: false, error: { message: `the engine could not lock itself down, so art files were not run: ${unsealed.join(", ")} stayed reachable` } });

scope.onmessage = ({ data: call }) => reply(answer(call));
