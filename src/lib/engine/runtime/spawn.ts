import { EngineClient } from "./client.ts";
import type { WorkerLike } from "./client.ts";

export function createEngineClient(timeoutMs?: number): EngineClient {
  return new EngineClient(
    (): WorkerLike => new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "engine" }),
    timeoutMs,
  );
}
