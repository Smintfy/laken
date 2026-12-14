import { EngineClient } from "./client.ts";
import type { WorkerLike } from "./client.ts";

/** The engine client for the browser. Each client owns one worker and restarts it on a hang. */
export function createEngineClient(timeoutMs?: number): EngineClient {
  return new EngineClient(
    (): WorkerLike => new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "engine" }),
    timeoutMs,
  );
}
