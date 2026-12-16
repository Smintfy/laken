import { EngineCallError } from "../../../src/lib/engine/runtime/client.ts";
import type { EngineClientApi } from "../../../src/lib/engine/runtime/client.ts";
import { Engine, dispatch } from "../../../src/lib/engine/runtime/engine.ts";
import type { EngineMethod } from "../../../src/lib/engine/runtime/protocol.ts";
import { errInfo } from "../../../src/lib/engine/runtime/session.ts";

/**
 * An engine client without a worker: the engine runs in this process. A build of a source in
 * `holds` waits until its promise resolves. `calls` lists every call as [method, source]; `idle`
 * resolves once every call made so far has finished.
 */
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
