// Writes the landing page's art from a Laken project folder, with Laken's own engine. The page loads
// these files the way a game does: a PNG strip and the .json that times its frames. An art file is
// code, so run this under Node's permission model. apps/web/README.md has the command.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { packSheet, sheetJson } from "@laken/engine/core/render";
import { encodeGif } from "@laken/engine/runtime/gif";
import { loadSource } from "@laken/engine/runtime/load";
import { encodePng } from "@laken/engine/runtime/png";

/** Sprites, each written as one PNG. */
const STILLS = ["hero_a", "hero_b", "hero_c", "tile_grass", "tile_path", "tile_cobble", "cottage", "tree", "oil_flask", "matchbox", "key"];
/** Animations, each written as a PNG strip of its frames and a .json of their durations. */
const STRIPS = ["hero_walk_down", "hero_walk_left", "hero_walk_right", "hero_walk_up", "tile_water", "lamp_lit", "slime_hop", "moth_fly", "coin_spin"];
/** The scene, written as a GIF and as a PNG of its first frame for visitors who ask for less motion. */
const SCENE = "village_square";

/** The art file of a node on disk, or undefined when the file is not an art node. */
function sourceOf(file: string): string | undefined {
  const node: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (typeof node !== "object" || node === null || !("kind" in node) || node.kind !== "art" || !("data" in node)) { return undefined; }
  const { data } = node;
  if (typeof data !== "object" || data === null || !("source" in data) || typeof data.source !== "string") { return undefined; }
  return data.source;
}

const [project, outArg] = process.argv.slice(2);
if (project === undefined) { throw new Error("usage: node scripts/export-art.ts <project folder> [out folder], for example ~/.laken/projects/<id>"); }
const out = outArg ?? path.join(import.meta.dirname, "../public/art");
mkdirSync(out, { recursive: true });
const write = (name: string, bytes: Uint8Array | string) => writeFileSync(path.join(out, name), bytes);

const missing = new Set([...STILLS, ...STRIPS, SCENE]);
for (const file of readdirSync(path.join(project, "nodes"))) {
  const source = sourceOf(path.join(project, "nodes", file));
  if (source === undefined) { continue; }
  const art = loadSource(source, file);
  for (const name of art.assets.keys()) {
    // Several nodes may hold an asset of one name (the scene copies its pieces). The first node wins.
    if (!missing.delete(name)) { continue; }
    if (STILLS.includes(name)) {
      write(`${name}.png`, encodePng(art.build(name).img));
      continue;
    }
    const frames = art.frames(name);
    if (name === SCENE) {
      write(`${name}.gif`, encodeGif(frames));
      write(`${name}.png`, encodePng(frames[0].img));
      continue;
    }
    const { sheet, frames: placed } = packSheet(frames.map((f, i) => ({ name: `${name}_${i}`, img: f.img, ms: f.ms })), frames.length);
    write(`${name}.png`, encodePng(sheet));
    write(`${name}.json`, sheetJson(`${name}.png`, sheet, placed, [{ name, from: 0, to: placed.length - 1 }]));
  }
}
if (missing.size > 0) { throw new Error(`the project has no asset named: ${[...missing].join(", ")}`); }
