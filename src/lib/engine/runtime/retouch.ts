// Pixel edits an outside agent asks for, written into the art file: retouch() calls appended at
// its end, which run on each asset's finished image, or a pal() entry changed for a recolor that
// names no assets. The file stays the one source of truth, and every edit stays readable in it.
import { parse } from "acorn";
import type { CallExpression, Literal, Property } from "acorn";
import { didYouMean, messageOf } from "../core/errors.ts";
import type { Project } from "../core/project.ts";
import type { RetouchOp } from "./protocol.ts";

/** Longest retouch() call written on one line; longer ones put each op on its own. */
const ONE_LINE = 100;

/** Where an edit applies: an asset, on every frame or on those named. */
interface Target { asset: string; frames?: ReadonlyArray<number> }

const at = (target: Target, call: string) => ({ asset: target.asset, frames: target.frames, call });
const rect = (r: ReadonlyArray<number>) => `[${r.join(", ")}]`;

/** The DSL call of each op, on the asset or assets it changes. */
function calls(op: RetouchOp): Array<Target & { call: string }> {
  switch (op.op) {
    case "px":
      return op.pixels.map(([x, y, c]) => at(op, `px(${x}, ${y}, ${JSON.stringify(c)})`));
    case "move":
      return [at(op, `move(${rect(op.region)}, ${op.by[0]}, ${op.by[1]})`)];
    case "copy":
      return [at(op, `copy(${rect(op.region)}, ${op.to[0]}, ${op.to[1]})`)];
    case "flip":
      return [at(op, `flip(${rect(op.region)}, ${JSON.stringify(op.axis)})`)];
    case "recolor": {
      const map = `{ ${JSON.stringify(op.from)}: ${JSON.stringify(op.to)} }`;
      return (op.assets ?? []).map((asset) => at({ asset, frames: op.frames }, `recolor(${map}${op.region ? `, ${rect(op.region)}` : ""})`));
    }
  }
}

/** One retouch() call: on one line when it fits, otherwise an op a line. */
function retouchCall({ asset, frames }: Target, ops: ReadonlyArray<string>): string {
  const head = [JSON.stringify(asset), ...(frames ? [`{ frames: [${frames.join(", ")}] }`] : [])];
  const line = `retouch(${[...head, ...ops].join(", ")})`;
  return line.length <= ONE_LINE ? line : `retouch(${head.join(", ")},\n${ops.map((op) => `  ${op},\n`).join("")})`;
}

const isCall = (node: object): node is CallExpression => "type" in node && node.type === "CallExpression";

/** Every call in an AST, outermost first. */
function eachCall(node: unknown, visit: (call: CallExpression) => void): void {
  if (typeof node !== "object" || node === null) { return; }
  if (isCall(node)) { visit(node); }
  for (const value of Object.values(node)) { eachCall(value, visit); }
}

/** The literal value of a pal() entry that sets `key`, or whose color is `key` when it is "#rrggbb". */
function setting(p: Property, key: string): Literal | null {
  if (p.value.type !== "Literal" || p.computed) { return null; }
  if (key.startsWith("#")) { return typeof p.value.value === "string" && p.value.value.toLowerCase() === key.toLowerCase() ? p.value : null; }
  const name = p.key.type === "Identifier" ? p.key.name : p.key.type === "Literal" ? String(p.key.value) : null;
  return name === key ? p.value : null;
}

const parsed = (source: string) => parse(source, { ecmaVersion: "latest", sourceType: "script", allowReturnOutsideFunction: true });

/** The DSL functions a retouch() call names. */
const CALLED = new Set(["retouch", "px", "move", "copy", "flip", "recolor"]);

/** The DSL functions a retouch() call names that the file declares for itself at its top level, where the call would reach them instead. */
function shadowed(source: string): Array<string> {
  return parsed(source).body.flatMap((statement) => {
    if (statement.type === "FunctionDeclaration" || statement.type === "ClassDeclaration") { return statement.id ? [statement.id.name] : []; }
    if (statement.type !== "VariableDeclaration") { return []; }
    return statement.declarations.flatMap((d) => (d.id.type === "Identifier" ? [d.id.name] : []));
  }).filter((name) => CALLED.has(name));
}

/** Where each pal() entry of `source` that sets `key` has its value. */
function palEntries(source: string, key: string): Array<{ start: number; end: number }> {
  const found: Array<{ start: number; end: number }> = [];
  eachCall(parsed(source), (call) => {
    const [object] = call.arguments;
    if (call.callee.type !== "Identifier" || call.callee.name !== "pal" || object?.type !== "ObjectExpression") { return; }
    for (const p of object.properties) {
      const value = p.type === "Property" ? setting(p, key) : null;
      if (value) { found.push({ start: value.start, end: value.end }); }
    }
  });
  return found;
}

/**
 * `source` with `ops` written in: pixel edits as retouch() calls appended at its end, a call for
 * each run of ops on the same asset and frames, and a recolor that names no assets as the pal()
 * entries it changes. Or why it cannot be, as a sentence the agent reads.
 */
export function retouchSource(project: Project, source: string, ops: ReadonlyArray<RetouchOp>): { source: string } | { problem: string } {
  let text = source;
  const runs: Array<Target & { ops: Array<string> }> = [];
  for (const [i, op] of ops.entries()) {
    const which = `op ${i + 1} (${op.op})`;
    if (op.op === "recolor" && op.assets === undefined) {
      if (op.frames !== undefined || op.region !== undefined) { return { problem: `${which}: a recolor without assets changes the pal() entry, which has no frames or region. Name the assets to recolor only some of their pixels.` }; }
      if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(op.to)) { return { problem: `${which}: a recolor without assets changes the pal() entry, so give to as "#rrggbb".` }; }
      const entries = palEntries(text, op.from);
      if (entries.length === 0) { return { problem: `${which}: no pal() entry of the art file sets ${JSON.stringify(op.from)}. Name the assets to recolor instead.` }; }
      for (const { start, end } of entries.toReversed()) { text = `${text.slice(0, start)}${JSON.stringify(op.to)}${text.slice(end)}`; }
      continue;
    }
    for (const { asset, frames, call } of calls(op)) {
      const def = project.assets.get(asset);
      if (def === undefined) { return { problem: `${which}: the art file has no asset ${JSON.stringify(asset)}${didYouMean(asset, project.order)}.` }; }
      const colors = op.op === "px" ? op.pixels.map(([, , c]) => c) : op.op === "recolor" ? [op.from, op.to] : [];
      for (const color of colors) {
        try { def.pal.resolve(color); } catch (error) { return { problem: `${which}, on ${asset}: ${messageOf(error)}.` }; }
      }
      const last = runs.at(-1);
      if (last && last.asset === asset && String(last.frames) === String(frames)) { last.ops.push(call); }
      else { runs.push({ asset, frames, ops: [call] }); }
    }
  }
  if (runs.length === 0) { return { source: text }; }
  const own = shadowed(text);
  if (own.length > 0) { return { problem: `the art file declares its own ${own.join(", ")}, which the retouch() calls would run instead of the DSL's. Rename ${own.length === 1 ? "it" : "them"} first, with edits.` }; }
  return { source: `${text.trimEnd()}\n\n${runs.map((run) => retouchCall(run, run.ops)).join("\n")}\n` };
}
