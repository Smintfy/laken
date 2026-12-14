// Loads art source into a Project by running it with the DSL in scope. It needs no Node APIs
// (no node:vm), so the browser worker and the tests share it.
import { parse } from "acorn";
import { ArtError, wrap } from "../core/errors.ts";
import { Project } from "../core/project.ts";
import type { DslBinding, ProjectOptions } from "../core/project.ts";

export type ArtConsole = Pick<Console, "log" | "info" | "warn" | "error" | "debug">;

export interface LoadOptions extends ProjectOptions {
  /** Receives console output from the art file, at load and at build time. */
  console?: ArtConsole;
}

/**
 * Names an art file sees as undefined. It draws; it has no business on the network or the page.
 * This keeps builds deterministic and stops accidents. It is not a security boundary: the code
 * still runs with the worker's privileges.
 */
const HIDDEN = [
  "fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "postMessage", "close",
  "self", "globalThis", "window", "document", "navigator", "location", "indexedDB", "caches",
  "process", "require", "module", "setTimeout", "setInterval", "queueMicrotask",
];

/** A Project whose art source was compiled inside a one-line wrapper. */
class SandboxProject extends Project {
  /** Columns on line 1 are shifted right by the wrapper's opening text. */
  shift = 0;

  override locFromStack(stack: string): string | undefined {
    const loc = super.locFromStack(stack);
    const first = loc === undefined ? null : /^(.*):1:(\d+)$/.exec(loc);
    return first ? `${first[1]}:1:${Math.max(1, Number(first[2]) - this.shift)}` : loc;
  }
}

/** Load art source from a string. `name` appears in error locations. */
export function loadSource(src: string, name = "art.js", opts: LoadOptions = {}): Project {
  const p = new SandboxProject(opts);
  p.addFile(name);
  const env: Record<string, DslBinding | ArtConsole | undefined> = { ...p.env(), console: opts.console ?? console };
  for (const hidden of HIDDEN) { if (!(hidden in env)) { env[hidden] = undefined; } }
  const names = Object.keys(env);

  // The inner function gives the art file its own scope, so it may declare a `const rect`.
  const open = `(function(${names.join(",")}){return function(){"use strict";`;
  p.shift = open.length;
  let compiled: (...values: Array<unknown>) => () => void;
  try {
    // oxlint-disable-next-line no-eval, typescript/no-unsafe-assignment -- the art file is compiled as code; error positions map back through p.shift, which depends on this exact wrapper, and eval returns that wrapper's function
    compiled = (0, eval)(`${open}${src}\n}})\n//# sourceURL=${name}`);
  } catch (error) {
    throw error instanceof SyntaxError ? syntaxError(error, src, name) : wrap(error);
  }
  try {
    compiled(...names.map((n) => env[n]))();
  } catch (error) {
    // Includes a SyntaxError the file throws while running (JSON.parse, new RegExp): it has a stack.
    throw wrap(error, (s) => p.locFromStack(s));
  }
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
      // Past the end of the file, an unexpected token is one of the wrapper's closing brackets.
      const atEnd = at.pos >= strict.length + src.trimEnd().length;
      const message = atEnd && e.message.startsWith("Unexpected token") ? "Unexpected end of input" : e.message;
      return new ArtError(message, `${name}:${at.line}:${at.column + 1 - (at.line === 1 ? strict.length : 0)}`);
    }
  }
  return new ArtError(e.message, name);
}
