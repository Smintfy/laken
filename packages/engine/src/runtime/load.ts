import { parse } from "acorn";
import { ArtError, wrap } from "../core/errors.ts";
import { Project } from "../core/project.ts";
import type { DslBinding, ProjectOptions } from "../core/project.ts";

export type ArtConsole = Pick<Console, "log" | "info" | "warn" | "error" | "debug">;

export interface LoadOptions extends ProjectOptions {
  console?: ArtConsole;
}

// Not a security boundary: an art file can reach the real global. The boundaries are the locked
// child process on the server (child.ts) and the sealed worker in the browser (worker.ts).
const HIDDEN_FOR_DETERMINISM = [
  "fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "postMessage", "close",
  "self", "globalThis", "window", "document", "navigator", "location", "indexedDB", "caches",
  "process", "require", "module", "setTimeout", "setInterval", "queueMicrotask",
];

const isArtFactory = (value: unknown): value is (...values: Array<unknown>) => () => void => typeof value === "function";

export function loadSource(src: string, name = "art.js", opts: LoadOptions = {}): Project {
  const p = new Project(opts);
  p.addFile(name);
  const env: Record<string, DslBinding | ArtConsole | undefined> = { ...p.env(), console: opts.console ?? console };
  for (const hidden of HIDDEN_FOR_DETERMINISM) { if (!(hidden in env)) { env[hidden] = undefined; } }
  const names = Object.keys(env);

  // The inner function gives the art file its own scope, so it may declare a `const rect`.
  const open = `(function(${names.join(",")}){return function(){"use strict";`;
  p.shift = open.length;
  let compiled: unknown;
  try {
    compiled = (0, eval)(`${open}${src}\n}})\n//# sourceURL=${name}`);
  } catch (error) {
    throw error instanceof SyntaxError ? syntaxError(error, src, name) : wrap(error);
  }
  if (!isArtFactory(compiled)) { throw new ArtError("the art file did not compile to a function", name); }
  try {
    compiled(...names.map((n) => env[n]))();
  } catch (error) {
    throw wrap(error, (s) => p.locFromStack(s));
  }
  p.checkRetouches();
  return p;
}

/** Where acorn's SyntaxError points: the offset, and the 1-based line with its 0-based column. */
function acornPosition(error: unknown): { pos: number; line: number; column: number } | undefined {
  if (typeof error !== "object" || error === null || !("pos" in error) || !("loc" in error)) { return undefined; }
  const { pos, loc } = error;
  if (typeof pos !== "number" || typeof loc !== "object" || loc === null || !("line" in loc) || !("column" in loc)) { return undefined; }
  const { line, column } = loc;
  return typeof line === "number" && typeof column === "number" ? { pos, line, column } : undefined;
}

/** eval reports no position for a SyntaxError, so parse again with acorn to find it. */
function syntaxError(e: SyntaxError, src: string, name: string): ArtError {
  const strict = '"use strict";';
  try {
    parse(strict + src, { ecmaVersion: "latest", sourceType: "script", allowReturnOutsideFunction: true });
  } catch (error) {
    const at = acornPosition(error);
    if (at) {
      const atEnd = at.pos >= strict.length + src.trimEnd().length;
      const message = atEnd && e.message.startsWith("Unexpected token") ? "Unexpected end of input" : e.message;
      return new ArtError(message, `${name}:${at.line}:${at.column + 1 - (at.line === 1 ? strict.length : 0)}`);
    }
  }
  return new ArtError(e.message, name);
}
