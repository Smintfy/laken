// The engine as the worker runs it: a function of source text with a small cache of built files.
// Every call builds its source if the cache does not hold it, so an answer is the same whether the
// cache is warm, evicted, or the worker was just restarted.
import { loadSource } from "./load.ts";
import type { Definition, EngineApi, EngineBuild, EngineCall, EngineMethod, PreviewOptions, Rect } from "./protocol.ts";
import { Session } from "./session.ts";

/** A built file holds its whole traced project, which is large. */
const CACHED_FILES = 4;

export class Engine implements EngineApi {
  /** Least recently used first. */
  private sessions = new Map<string, Session>();
  private readonly capacity: number;
  private readonly file: string;

  constructor(capacity = CACHED_FILES, file = "art.js") {
    this.capacity = capacity;
    this.file = file;
  }

  private session(source: string): Session {
    let session = this.sessions.get(source);
    if (session) { this.sessions.delete(source); }
    else { session = new Session(source, this.file); }
    this.sessions.set(source, session);
    for (const old of this.sessions.keys()) {
      if (this.sessions.size <= this.capacity) { break; }
      this.sessions.delete(old);
    }
    return session;
  }

  build(source: string): EngineBuild {
    return this.session(source).build;
  }

  definitions(source: string): Array<Definition> {
    // Loading runs the file's definitions only; nothing draws until an asset is built.
    const project = loadSource(source, this.file, { console: { log() {}, info() {}, warn() {}, error() {}, debug() {} } });
    const assets = project.order.map((name): Definition => {
      const def = project.assetDef(name);
      return { name, kind: def.kind, part: name.startsWith("_"), loc: def.loc };
    });
    return [...assets, ...project.sheets.map((s): Definition => ({ name: s.name, kind: "sheet", part: false, loc: s.loc }))];
  }

  asset(source: string, name: string, full: boolean) {
    return this.session(source).asset(name, full);
  }

  ascii(source: string, name: string, frame?: number, region?: Rect) {
    return this.session(source).ascii(name, frame, region);
  }

  preview(source: string, name: string, options?: PreviewOptions) {
    return this.session(source).preview(name, options);
  }

  exportAsset(source: string, name: string, format: "png" | "gif", scale: number) {
    return this.session(source).exportAsset(name, format, scale);
  }

  exportAll(source: string) {
    return this.session(source).exportAll();
  }

  exportFiles(source: string, only?: Array<string>, rename?: ReadonlyMap<string, string>) {
    return this.session(source).exportFiles(only, rename);
  }
}

/** Runs a call on the engine: what the worker does with each message, and what in-process clients do directly. */
export function dispatch<M extends EngineMethod>(engine: EngineApi, call: EngineCall<M>): ReturnType<EngineApi[M]> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- TypeScript cannot relate engine[M] to Parameters<EngineApi[M]>; EngineCall<M> keeps the method and its arguments together
  const method = engine[call.method] as (...args: Parameters<EngineApi[M]>) => ReturnType<EngineApi[M]>;
  return method.call(engine, ...call.args);
}
