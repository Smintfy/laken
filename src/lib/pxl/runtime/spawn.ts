import { PxlClient, type WorkerLike } from "./client.ts";

/** The engine client for the browser. Each client owns one worker and restarts it on a hang. */
export function createPxlClient(timeoutMs?: number): PxlClient {
  return new PxlClient(
    () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "pxl" }) as unknown as WorkerLike,
    timeoutMs,
  );
}
