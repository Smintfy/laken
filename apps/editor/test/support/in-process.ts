import { EngineCallError } from "@laken/engine/runtime/client";
import type { EngineClientApi } from "@laken/engine/runtime/client";
import { Engine, dispatch } from "@laken/engine/runtime/engine";
import type { EngineMethod } from "@laken/engine/runtime/protocol";
import { errInfo } from "@laken/engine/runtime/session";

export function inProcessClient(holds: Record<string, Promise<void>> = {}) {
  const engine = new Engine();
  const calls: Array<[EngineMethod, string]> = [];
  const running: Array<Promise<unknown>> = [];
  const call = <M extends EngineMethod>(method: M) => (...args: Parameters<Engine[M]>): Promise<ReturnType<Engine[M]>> => {
    const source = typeof args[0] === "string" ? args[0] : "";
    calls.push([method, source]);
    const result = (async () => {
      if (method === "build") { await holds[source]; }
      try {
        return dispatch(engine, { id: calls.length, method, args });
      } catch (error) {
        throw new EngineCallError(errInfo(error));
      }
    })();
    running.push(result);
    return result;
  };
  const client: EngineClientApi = {
    build: call("build"),
    definitions: call("definitions"),
    asset: call("asset"),
    ascii: call("ascii"),
    preview: call("preview"),
    stats: call("stats"),
    colors: call("colors"),
    view: call("view"),
    compare: call("compare"),
    retouch: call("retouch"),
    validate: call("validate"),
    exportAsset: call("exportAsset"),
    exportAll: call("exportAll"),
    exportFiles: call("exportFiles"),
  };
  const idle = async () => { await Promise.allSettled(running); };
  return { client, calls, idle };
}
