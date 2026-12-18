import { messageOf } from "../core/errors.ts";
import type { EngineApi, EngineBuild, EngineCall, EngineMethod, EngineReply, ErrInfo } from "./protocol.ts";

export interface WorkerLike {
  postMessage(call: EngineCall): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<EngineReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

export class EngineCallError extends Error {
  readonly loc?: string;
  constructor(info: ErrInfo) {
    super(info.message);
    this.name = "EngineCallError";
    this.loc = info.loc;
  }
}

interface Pending<M extends EngineMethod = EngineMethod> {
  call: EngineCall<M>;
  resolve(value: ReturnType<EngineApi[M]> | PromiseLike<ReturnType<EngineApi[M]>>): void;
  reject(error: EngineCallError): void;
}

export type EngineClientApi = { [M in EngineMethod]: (...args: Parameters<EngineApi[M]>) => Promise<ReturnType<EngineApi[M]>> };

export class EngineClient implements EngineClientApi {
  private worker?: WorkerLike;
  private pendingOldestFirst = new Map<number, Pending>();
  private watchdog?: ReturnType<typeof setTimeout>;
  private nextId = 1;
  private readonly spawn: () => WorkerLike;
  private readonly timeoutMs: number;

  constructor(spawn: () => WorkerLike, timeoutMs = 30_000) {
    this.spawn = spawn;
    this.timeoutMs = timeoutMs;
  }

  build(source: string): Promise<EngineBuild> {
    return this.call("build", [source]).catch((error: unknown) => ({ status: "failed", ms: 0, logs: [], error: error instanceof EngineCallError ? { message: error.message, loc: error.loc } : { message: messageOf(error) } }));
  }
  definitions = (...args: Parameters<EngineApi["definitions"]>) => this.call("definitions", args);
  asset = (...args: Parameters<EngineApi["asset"]>) => this.call("asset", args);
  ascii = (...args: Parameters<EngineApi["ascii"]>) => this.call("ascii", args);
  preview = (...args: Parameters<EngineApi["preview"]>) => this.call("preview", args);
  stats = (...args: Parameters<EngineApi["stats"]>) => this.call("stats", args);
  colors = (...args: Parameters<EngineApi["colors"]>) => this.call("colors", args);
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
    this.pendingOldestFirst.set(entry.call.id, entry);
    this.live().postMessage(entry.call);
    this.arm();
  }

  private arm(): void {
    if (this.watchdog === undefined && this.pendingOldestFirst.size > 0) { this.watchdog = setTimeout(() => this.timedOut(), this.timeoutMs); }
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
    const entry = this.pendingOldestFirst.get(reply.id);
    if (!entry) { return; }
    this.pendingOldestFirst.delete(reply.id);
    clearTimeout(this.watchdog);
    this.watchdog = undefined;
    this.arm();
    if (reply.ok) { entry.resolve(reply.value); }
    else { entry.reject(new EngineCallError(reply.error)); }
  }

  private timedOut(): void {
    const [stuck, ...waiting] = [...this.pendingOldestFirst.values()];
    this.kill();
    this.pendingOldestFirst.clear();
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
    const waiting = [...this.pendingOldestFirst.values()];
    this.pendingOldestFirst.clear();
    for (const entry of waiting) { entry.reject(new EngineCallError({ message: reason })); }
  }
}
