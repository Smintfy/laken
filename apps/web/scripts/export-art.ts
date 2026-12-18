// Writes the landing page's art from a Laken project folder, with Laken's own engine. The page loads
// these files the way a game does: a PNG strip and the .json that times its frames. An art file is
// code, so run this under Node's permission model. apps/web/README.md has the command.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { packSheet, sheetJson } from "@laken/engine/core/render";
import { encodeGif } from "@laken/engine/runtime/gif";
import { loadSource } from "@laken/engine/runtime/load";
import { encodePng } from "@laken/engine/runtime/png";
import { DOOR } from "../src/lib/door.ts";
import { STACKED } from "../src/lib/town.ts";

/** Sprites, each written as one PNG. */
const STILLS = [
  "hero_a", "hero_b", "hero_c", "tile_grass", "tile_path", "tile_cobble", "cottage", "tree", "oil_flask", "matchbox", "key",
  "town_horizon", "town_horizon_morning", "market_street_lit", "market_street_day", "hero_a_day", "under_soil",
];
const WALKS = ["hero_walk_down", "hero_walk_left", "hero_walk_right", "hero_walk_up"];
const WALK_FRAMES = 8;
/** The walks of takes B and C, which the page shows while their take is selected. */
const TAKE_WALKS = ["b", "c"].flatMap((take) => ["down", "left", "right", "up"].map((way) => `hero_${take}_walk_${way}`));
/** Animations, each written as a PNG strip of its frames and a .json of their durations. The strip is a row, or a column for the names in `STACKED`. */
const STRIPS = [...WALKS, ...TAKE_WALKS, "hero_walk_left_day", "hero_walk_right_day", "tile_water", "lamp_lit", "slime_hop", "moth_fly", "coin_spin", "under_dungeon"];
/** The scene, written as a GIF and as a PNG of its first frame for visitors who ask for less motion. */
const SCENE = "village_square";
/** The ink that outlines the cottage door, on both sides of every row of the opening. The open doorway is filled with it. */
const INK = 0x24_1b_2f_ff;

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
let walk: ReturnType<typeof loadSource> | undefined;
let village: string | undefined;
for (const file of readdirSync(path.join(project, "nodes"))) {
  const source = sourceOf(path.join(project, "nodes", file));
  if (source === undefined) { continue; }
  const art = loadSource(source, file);
  // Earlier takes share the same names. Keep all four directions from one complete walk.
  if (!walk && WALKS.every((name) => art.assets.has(name) && art.timeline(name)?.durations?.length === WALK_FRAMES)) { walk = art; }
  for (const name of art.assets.keys()) {
    if (WALKS.includes(name) && art !== walk) { continue; }
    if (!missing.delete(name)) { continue; }
    if (name === SCENE) { village = source; continue; }
    if (STILLS.includes(name)) {
      write(`${name}.png`, encodePng(art.build(name).img));
      continue;
    }
    const frames = art.frames(name);
    const { sheet, frames: placed } = packSheet(frames.map((f, i) => ({ name: `${name}_${i}`, img: f.img, ms: f.ms })), STACKED.includes(name) ? 1 : frames.length);
    write(`${name}.png`, encodePng(sheet));
    write(`${name}.json`, sheetJson(`${name}.png`, sheet, placed, [{ name, from: 0, to: placed.length - 1 }]));
  }
}
if (!walk) { throw new Error("the project has no eight-frame walk in all four directions"); }
if (!village || missing.size > 0) { throw new Error(`the project has no asset named: ${[...missing].join(", ")}`); }

// The original village embeds four poses and holds each for two ticks. Keep the route and
// depth ordering, but advance the same eight poses as the strips once per village tick.
const oldStep = 'put(y,"hero_walk_"+dir,x-pivot,y-30,Math.floor(t/2)%4)';
const newStep = `put(y,"hero_walk_"+dir,x-pivot,y-30,t%${WALK_FRAMES})`;
const updated = village.replace(oldStep, newStep);
if (!updated.includes(newStep)) { throw new Error("village_square changed how it places the lamplighter. Check its walk timing before exporting."); }
const scene = loadSource(updated, SCENE);
for (const [name, animation] of walk.assets) {
  if (WALKS.includes(name)) { scene.assets.set(`_${name}`, animation); }
}
const frames = scene.frames(SCENE);
write(`${SCENE}.gif`, encodeGif(frames));
write(`${SCENE}.png`, encodePng(frames[0].img));

const still = frames[0].img;
DOOR.rows.forEach(([first, last], row) => {
  const y = DOOR.top + row;
  if (still.get(DOOR.left + first - 1, y) !== INK || still.get(DOOR.left + last + 1, y) !== INK) {
    throw new Error(`the cottage door moved: row ${row} of the opening is not framed in ink. Make DOOR in src/lib/door.ts follow it.`);
  }
});
const door = DOOR.leaf.map((leaf, frame) => {
  const img = still.sub(DOOR.left - DOOR.rim, DOOR.top - DOOR.rim, DOOR.width + 2 * DOOR.rim, DOOR.height + 2 * DOOR.rim);
  DOOR.rows.forEach(([first, last], y) => {
    for (let x = first; x <= last; x++) { img.set(x + DOOR.rim, y + DOOR.rim, x < leaf.length ? still.get(DOOR.left + leaf[x], DOOR.top + y) : INK); }
  });
  return { name: `cottage_door_${frame}`, img };
});
write("cottage_door.png", encodePng(packSheet(door, door.length).sheet));
