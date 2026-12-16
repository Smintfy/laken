// Main-thread side of the engine worker: a promise per call, and a watchdog that kills the
// worker when an art file runs away.
import { messageOf } from "../core/errors.ts";
import type { EngineApi, EngineBuild, EngineCall, EngineMethod, EngineReply, ErrInfo } from "./protocol.ts";

/** The part of Worker the client uses, so tests can stand one in. */
export interface WorkerLike {
  postMessage(call: EngineCall): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<EngineReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

/** A call the engine answered with an error (unknown asset, a file that does not load, ...). */
export class EngineCallError extends Error {
  readonly loc?: string;
  constructor(info: ErrInfo) {
    super(info.message);
    this.name = "EngineCallError";
    this.loc = info.loc;
  }
}

interface Pending {
  call: EngineCall;
  resolve(value: never): void;
  reject(error: EngineCallError): void;
}

export type EngineClientApi = { [M in EngineMethod]: (...args: Parameters<EngineApi[M]>) => Promise<ReturnType<EngineApi[M]>> };

export class EngineClient implements EngineClientApi {
  private worker?: WorkerLike;
  /** Calls the worker has not answered, oldest first. It runs them in this order, one at a time. */
  private pending = new Map<number, Pending>();
  /** Times the call the worker is running now: the oldest one pending. */
  private watchdog?: ReturnType<typeof setTimeout>;
  private nextId = 1;
  private readonly spawn: () => WorkerLike;
  private readonly timeoutMs: number;

  constructor(spawn: () => WorkerLike, timeoutMs = 30_000) {
    this.spawn = spawn;
    this.timeoutMs = timeoutMs;
  }

  /** Never rejects: a build that hangs or crashes the worker is a failed build. */
  build(source: string): Promise<EngineBuild> {
    return this.call("build", [source]).catch((error: unknown) => ({ status: "failed", ms: 0, logs: [], error: error instanceof EngineCallError ? { message: error.message, loc: error.loc } : { message: messageOf(error) } }));
  }
  definitions = (...args: Parameters<EngineApi["definitions"]>) => this.call("definitions", args);
  asset = (...args: Parameters<EngineApi["asset"]>) => this.call("asset", args);
  ascii = (...args: Parameters<EngineApi["ascii"]>) => this.call("ascii", args);
  preview = (...args: Parameters<EngineApi["preview"]>) => this.call("preview", args);
  stats = (...args: Parameters<EngineApi["stats"]>) => this.call("stats", args);
  view = (...args: Parameters<EngineApi["view"]>) => this.call("view", args);
  compare = (...args: Parameters<EngineApi["compare"]>) => this.call("compare", args);
  retouch = (...args: Parameters<EngineApi["retouch"]>) => this.call("retouch", args);
  validate = (...args: Parameters<EngineApi["validate"]>) => this.call("validate", args);
  exportAsset = (...args: Parameters<EngineApi["exportAsset"]>) => this.call("exportAsset", args);
  exportAll = (...args: Parameters<EngineApi["exportAll"]>) => this.call("exportAll", args);
  exportFiles = (...args: Parameters<EngineApi["exportFiles"]>) => this.call("exportFiles", args);

  dispose(): void {
    this.kill();
    this.failAll("the engine was shut down");
  }

  private call<M extends EngineMethod>(method: M, args: Parameters<EngineApi[M]>): Promise<ReturnType<EngineApi[M]>> {
    return new Promise((resolve, reject) => { this.post({ call: { id: this.nextId++, method, args }, resolve, reject }); });
  }

  private post(entry: Pending): void {
    this.pending.set(entry.call.id, entry);
    this.live().postMessage(entry.call);
    this.arm();
  }

  private arm(): void {
    if (this.watchdog === undefined && this.pending.size > 0) { this.watchdog = setTimeout(() => this.timedOut(), this.timeoutMs); }
  }

  private live(): WorkerLike {
    if (this.worker) { return this.worker; }
    const worker = this.spawn();
    worker.onmessage = ({ data }) => this.settle(data);
    worker.onerror = (event) => {
      // A worker that fails to load fires a plain Event, which has no message.
      const message: string | undefined = event.message;
      this.kill();
      this.failAll(`the engine crashed: ${message ?? "unknown error"}`);
    };
    this.worker = worker;
    return worker;
  }

  private settle(reply: EngineReply): void {
    const entry = this.pending.get(reply.id);
    if (!entry) { return; }
    this.pending.delete(reply.id);
    clearTimeout(this.watchdog);
    this.watchdog = undefined;
    this.arm();
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the reply answers the call with the same id, so its value has the type that call's promise resolves to
    if (reply.ok) { entry.resolve(reply.value as never); }
    else { entry.reject(new EngineCallError(reply.error)); }
  }

  /**
   * The running call took too long. Only that call fails: the ones queued behind it never
   * started, so they run on a fresh worker. Each names its source, so the fresh worker can answer.
   */
  private timedOut(): void {
    const [stuck, ...waiting] = [...this.pending.values()];
    this.kill();
    this.pending.clear();
    const seconds = Math.round(this.timeoutMs / 1000);
    stuck.reject(new EngineCallError({
      message: `${stuck.call.method} took longer than ${seconds}s and was stopped. Look for a loop that never ends, or a canvas or count that is far too large.`,
    }));
    for (const entry of waiting) { this.post(entry); }
  }

  private kill(): void {
    clearTimeout(this.watchdog);
    this.watchdog = undefined;
    this.worker?.terminate();
    this.worker = undefined;
  }

  private failAll(reason: string): void {
    const waiting = [...this.pending.values()];
    this.pending.clear();
    for (const entry of waiting) { entry.reject(new EngineCallError({ message: reason })); }
  }
}
