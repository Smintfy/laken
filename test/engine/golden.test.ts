// The engine draws every source in the corpus exactly as recorded: same pixels, normals, lamps,
// painting steps, previews, exports and error messages. A deliberate change to what the engine
// draws is recorded with `UPDATE_GOLDEN=1 pnpm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { CORPUS } from "./support/corpus.ts";
import { digest } from "./support/digest.ts";
import type { Digest } from "./support/digest.ts";

const file = new URL("./golden.json", import.meta.url);
const update = process.env.UPDATE_GOLDEN === "1";
const golden: Record<string, Digest> = update ? {} : JSON.parse(readFileSync(file, "utf8"));

function lines<T>(o: Record<string, T>): string {
  return Object.entries(o).map(([k, v]) => `\n   ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(",") + (Object.keys(o).length ? "\n  " : "");
}

function entry(d: Digest): string {
  const fields: Array<[string, string]> = [
    ["status", JSON.stringify(d.status)],
    ["logs", JSON.stringify(d.logs)],
    ["listing", JSON.stringify(d.listing)],
    ["assets", `{${lines(d.assets)}}`],
    ["files", `{${lines(d.files)}}`],
    ["exportNotes", JSON.stringify(d.exportNotes)],
    ["rebuild", JSON.stringify(d.rebuild)],
  ];
  return fields.map(([k, v]) => `\n  ${JSON.stringify(k)}: ${v}`).join(",");
}

/** One line per asset and per file, so a change to one of them is a one-line diff. */
function serialize(all: Record<string, Digest>): string {
  return `{${Object.entries(all).map(([name, d]) => `\n ${JSON.stringify(name)}: {${entry(d)}\n }`).join(",")}\n}\n`;
}

for (const { name, source } of CORPUS) {
  test(`golden: ${name}`, () => {
    const actual = digest(source);
    if (update) { golden[name] = actual; }
    else { assert.deepEqual(actual, golden[name]); }
  });
}

test("golden: the record covers the corpus and nothing else", () => {
  if (update) { writeFileSync(file, serialize(golden)); }
  assert.deepEqual(Object.keys(golden), CORPUS.map((c) => c.name));
});
