// Main-thread side of the engine worker: a promise per call, and a watchdog that kills the
// worker when an art file runs away.
import type { BuildState, ErrInfo, PxlApi, PxlCall, PxlMethod, PxlReply } from "./protocol.ts";

/** The part of Worker the client uses, so tests can stand one in. */
export interface WorkerLike {
  postMessage(call: PxlCall): void;
  terminate(): void;
  onmessage: ((event: { data: PxlReply }) => void) | null;
  onerror: ((event: { message?: string }) => void) | null;
}

/** A call the engine answered with an error (unknown asset, nothing built yet, ...). */
export class PxlCallError extends Error {
  readonly loc?: string;
  constructor(info: ErrInfo) {
    super(info.message);
    this.name = "PxlCallError";
    this.loc = info.loc;
  }
}

interface Pending {
  call: PxlCall;
  resolve(value: never): void;
  reject(error: PxlCallError): void;
}

export type PxlClientApi = { [M in PxlMethod]: (...args: Parameters<PxlApi[M]>) => Promise<ReturnType<PxlApi[M]>> };

const ignore = () => {};

export class PxlClient implements PxlClientApi {
  private worker?: WorkerLike;
  /** Calls the worker has not answered, oldest first. It runs them in this order, one at a time. */
  private pending = new Map<number, Pending>();
  /** Times the call the worker is running now: the oldest one pending. */
  private watchdog?: ReturnType<typeof setTimeout>;
  /** Source of the last build the worker finished. Undefined when the engine holds no build. */
  private lastBuilt?: string;
  /** The worker was replaced and the new one has not been given `lastBuilt` yet. */
  private unrestored = false;
  private nextId = 1;
  private readonly spawn: () => WorkerLike;
  private readonly timeoutMs: number;

  constructor(spawn: () => WorkerLike, timeoutMs = 30_000) {
    this.spawn = spawn;
    this.timeoutMs = timeoutMs;
  }

  /** Never rejects: a build that hangs or crashes the worker is a failed BuildState. */
  build(source: string): Promise<BuildState> {
    return this.call("build", [source]).catch((e: PxlCallError) => ({ status: "failed", ms: 0, logs: [], error: { message: e.message, loc: e.loc } }));
  }
  asset = (...args: Parameters<PxlApi["asset"]>) => this.call("asset", args);
  ascii = (...args: Parameters<PxlApi["ascii"]>) => this.call("ascii", args);
  preview = (...args: Parameters<PxlApi["preview"]>) => this.call("preview", args);
  exportAsset = (...args: Parameters<PxlApi["exportAsset"]>) => this.call("exportAsset", args);
  exportAll = (...args: Parameters<PxlApi["exportAll"]>) => this.call("exportAll", args);

  dispose(): void {
    this.kill();
    this.failAll("the engine was shut down");
  }

  private call<M extends PxlMethod>(method: M, args: Parameters<PxlApi[M]>): Promise<ReturnType<PxlApi[M]>> {
    return new Promise((resolve, reject) => this.post({ call: { id: this.nextId++, method, args }, resolve, reject }));
  }

  private post(entry: Pending): void {
    const worker = this.live();
    // A fresh worker has built nothing. Anything but a build expects the last build to be there.
    if (this.unrestored) {
      this.unrestored = false;
      if (entry.call.method !== "build" && this.lastBuilt !== undefined) {
        const restore: Pending = { call: { id: this.nextId++, method: "build", args: [this.lastBuilt] }, resolve: ignore, reject: ignore };
        this.pending.set(restore.call.id, restore);
        worker.postMessage(restore.call);
      }
    }
    this.pending.set(entry.call.id, entry);
    worker.postMessage(entry.call);
    this.arm();
  }

  private arm(): void {
    if (this.watchdog === undefined && this.pending.size > 0) this.watchdog = setTimeout(() => this.timedOut(), this.timeoutMs);
  }

  private live(): WorkerLike {
    if (this.worker) return this.worker;
    const worker = this.spawn();
    worker.onmessage = ({ data }) => this.settle(data);
    worker.onerror = (event) => {
      this.kill();
      this.failAll(`the engine crashed: ${event.message ?? "unknown error"}`);
    };
    this.worker = worker;
    return worker;
  }

  private settle(reply: PxlReply): void {
    const entry = this.pending.get(reply.id);
    if (!entry) return;
    this.pending.delete(reply.id);
    clearTimeout(this.watchdog);
    this.watchdog = undefined;
    this.arm();
    if (entry.call.method === "build") this.lastBuilt = entry.call.args[0] as string;
    if (reply.ok) entry.resolve(reply.value as never);
    else entry.reject(new PxlCallError(reply.error));
  }

  /**
   * The running call took too long. Only that call fails: the ones queued behind it never
   * started, so they run on a fresh worker.
   */
  private timedOut(): void {
    const [stuck, ...waiting] = [...this.pending.values()];
    this.kill();
    this.pending.clear();
    // A build that hung built nothing. The engine is empty, as it is after a file that fails to
    // load, which is what its caller is told. It also must not be replayed onto the next worker.
    if (stuck.call.method === "build") this.lastBuilt = undefined;
    const seconds = Math.round(this.timeoutMs / 1000);
    stuck.reject(new PxlCallError({
      message: `${stuck.call.method} took longer than ${seconds}s and was stopped. Look for a loop that never ends, or a canvas or count that is far too large.`,
    }));
    for (const entry of waiting) this.post(entry);
  }

  private kill(): void {
    clearTimeout(this.watchdog);
    this.watchdog = undefined;
    this.worker?.terminate();
    this.worker = undefined;
    this.unrestored = true;
  }

  private failAll(reason: string): void {
    const waiting = [...this.pending.values()];
    this.pending.clear();
    for (const entry of waiting) entry.reject(new PxlCallError({ message: reason }));
  }
}
