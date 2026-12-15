// The art sources the engine is held to: every bundled example, the hand-written files in
// ../corpus that reach the paths the examples leave out, and files that fail to load.
import { readFileSync, readdirSync } from "node:fs";
import { EXAMPLES } from "../../../src/lib/engine/examples.ts";

export interface CorpusEntry {
  name: string;
  source: string;
}

const dir = new URL("../corpus/", import.meta.url);

const FAILING: Array<CorpusEntry> = [
  { name: "fail:syntax", source: `use("pico8")\nsprite("a", "8"\nsprite("b", "8")` },
  { name: "fail:runtime", source: `use("pico8")\nconst x = null\nsprite("a", x.y)` },
  { name: "fail:option", source: `sprite("a", { widht: 3 }, "8")` },
  { name: "fail:args", source: `use("pico8")\nsprite("a",\n  rect(1, 2, "8"))` },
  { name: "fail:duplicate", source: `sprite("a", "8")\nsprite("a", "9")` },
  { name: "fail:include", source: `include("other.js")` },
  { name: "fail:palette", source: `use("nope")` },
  { name: "empty", source: "" },
];

export const CORPUS: Array<CorpusEntry> = [
  ...EXAMPLES.map((e) => ({ name: `example:${e.name}`, source: e.source })),
  ...readdirSync(dir).filter((f) => f.endsWith(".art")).sort().map((f) => ({ name: f.replace(/\.art$/, ""), source: readFileSync(new URL(f, dir), "utf8") })),
  ...FAILING,
];
