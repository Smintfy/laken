import type { OpArgs, OpName } from "./canvas.ts";
import { ArtError } from "./errors.ts";

export const SIGNATURES: Record<string, string> = {
  px: "x:n y:n c:c",
  rect: "x:n y:n w:n h:n c:c",
  box: "x:n y:n w:n h:n c:c",
  line: "x0:n y0:n x1:n y1:n c:c ?width:n",
  hline: "x:n y:n len:n c:c",
  vline: "x:n y:n len:n c:c",
  ellipse: "cx:n cy:n rx:n ry:n c:c ?ring:b",
  circ: "cx:n cy:n r:n c:c",
  ring: "cx:n cy:n r:n c:c",
  poly: "points:a c:c",
  fill: "x:n y:n c:c",
  dither: "x:n y:n w:n h:n c1:c c2:c ?density:n",
  grad: "x:n y:n w:n h:n colors:S ?dir:s soft:n",
  noise: "x:n y:n w:n h:n colors:S ?density:n seed:n on:s",
  recolor: "map:o ?where:r density:n",
  shade: "?where:r steps:n density:n",
  light: "?where:r steps:n density:n",
  move: "where:r dx:n dy:n",
  copy: "where:r x:n y:n",
  flip: "where:r axis:s",
  stamp: "name:s ?x:n y:n opts:o",
  tile: "name:s x:n y:n ?cols:n rows:n opts:o",
  pattern: "name:s x:n y:n w:n h:n ?opts:o",
  tilemap: "map:s opts:o",
  scatter: "name:s x:n y:n w:n h:n count:n ?opts:o",
  grid: "x:n y:n str:s",
  wire: "x0:n y0:n x1:n y1:n sag:n c:c ?opts:o",
  text: "x:n y:n str:t c:c ?opts:o",
  clip: "where:r ...items:I",
  lamp: "x:n y:n ?opts:o",
  bump: "?shape:s opts:o",
  normals: "x:n y:n str:s",
  lighting: "?opts:o",
  glow: "keys:S ?opts:o",
};

const parameters = Object.fromEntries(Object.entries(SIGNATURES).map(([name, sig]) => {
  let optional = false;
  return [name, sig.split(" ").map((part) => {
    if (part.startsWith("?")) { optional = true; part = part.slice(1); }
    const [pname, type] = part.split(":");
    return { pname, type, optional };
  })];
}));

export function checkArgs<N extends OpName>(name: N, args: Array<unknown>): asserts args is OpArgs<N>;
export function checkArgs(name: string, args: Array<unknown>): void;
export function checkArgs(name: string, args: Array<unknown>): void {
  const sig = SIGNATURES[name];
  if (!sig) { return; }
  parameters[name].forEach(({ pname, type, optional }, i) => {
    if (pname.startsWith("...")) { return; }
    const v = args[i];
    if (v === undefined) {
      if (!optional) { throw new ArtError(`${name}: missing argument ${i + 1} (${pname}); usage: ${name}(${usage(sig)})`); }
      return;
    }
    const bad = (want: string) => {
      throw new ArtError(`${name}: argument ${i + 1} (${pname}) must be ${want}, got ${JSON.stringify(v) ?? typeof v}; usage: ${name}(${usage(sig)})`);
    };
    switch (type) {
      case "n": if (typeof v !== "number" || !Number.isFinite(v)) { bad("a number"); } break;
      case "c": if (typeof v !== "string") { bad('a color key or "#hex"'); } break;
      case "s": if (typeof v !== "string") { bad("a string"); } break;
      case "t": if (typeof v !== "string" && typeof v !== "number") { bad("text"); } break;
      case "S": if (typeof v !== "string" && !Array.isArray(v)) { bad('colors like "abc" or ["a","b"]'); } break;
      case "a": if (!Array.isArray(v)) { bad("an array of numbers"); } break;
      case "o": if (typeof v !== "object" || v === null || Array.isArray(v)) { bad("an options object"); } break;
      case "b": if (typeof v !== "boolean") { bad("true/false"); } break;
    }
  });
}

function usage(sig: string): string {
  return sig.split(" ").map((p) => p.replace(/:.*/, "").replace(/^\?/, "[")).join(", ") + (sig.includes("?") ? "]" : "");
}
