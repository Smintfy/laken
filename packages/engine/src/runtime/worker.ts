import { Engine, dispatch } from "./engine.ts";
import type { EngineCall, EngineReply } from "./protocol.ts";
import { errInfo } from "./session.ts";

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
