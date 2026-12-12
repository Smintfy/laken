// Web Worker entry: runs the engine off the main thread, so a slow or looping art file can be
// killed without freezing the page.
import { Session, errInfo } from "./session.ts";
import type { PxlCall, PxlReply } from "./protocol.ts";

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<PxlCall>) => void) | null;
  postMessage(reply: PxlReply): void;
};
const session = new Session();

scope.onmessage = ({ data: { id, method, args } }) => {
  try {
    const run = session[method] as (...a: unknown[]) => never;
    scope.postMessage({ id, ok: true, value: run.apply(session, args) });
  } catch (e) {
    scope.postMessage({ id, ok: false, error: errInfo(e) });
  }
};
