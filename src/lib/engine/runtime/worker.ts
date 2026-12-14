// Web Worker entry: runs the engine off the main thread, so a slow or looping art file can be
// killed without freezing the page.
import { Engine, dispatch } from "./engine.ts";
import type { EngineCall, EngineReply } from "./protocol.ts";
import { errInfo } from "./session.ts";

// The project's types describe the page, not a worker, so this names the two members used here.
const scope: {
  onmessage: ((event: MessageEvent<EngineCall>) => void) | null;
  postMessage(reply: EngineReply): void;
} = self;
const engine = new Engine();

scope.onmessage = ({ data: call }) => {
  try {
    scope.postMessage({ id: call.id, ok: true, value: dispatch(engine, call) });
  } catch (error) {
    scope.postMessage({ id: call.id, ok: false, error: errInfo(error) });
  }
};
