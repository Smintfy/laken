import { EMPTY_BOARD, SLOT_KINDS, toEdgeId, toPageId, toSlotName } from "../../src/lib/board/doc.ts";
import type { BoardDoc, NodeId, PageId } from "../../src/lib/board/doc.ts";
import { reduce } from "../../src/lib/board/reduce.ts";
import type { BoardAction } from "../../src/lib/board/reduce.ts";
import { hexSchema, withColors, NO_COLORS } from "../../src/lib/board/palette.ts";
import { revOf } from "../../src/lib/board/revision.ts";
import { art, baseEdge, id, palette, say, sound, style, take, talk } from "./support.ts";

export function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d_2b_79_f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function anyAction(doc: BoardDoc, next: () => number, n: number): BoardAction {
  const pick = <T>(items: ReadonlyArray<T>): T => items[Math.floor(next() * items.length)];
  const ids = Object.values(doc.nodes).map((node) => node.id);
  const arts = ids.filter((nid) => doc.nodes[nid].kind === "art");
  const some = (): NodeId => (ids.length > 0 ? pick(ids) : id("none"));
  const someArt = (): NodeId => (arts.length > 0 ? pick(arts) : id("none"));
  const name = toSlotName(pick(["hero", "Hero", "tiles", "door"]));
  const somePage = (): PageId => pick(doc.pages).id;
  const later = doc.pages.slice(1);
  switch (pick(["add", "add", "child", "style", "move", "title", "source", "turn", "versions", "preview", "text", "remove", "edge", "unedge", "rename", "folder", "slot", "fill", "fillSound", "fillSound", "clear", "unslot", "reslot", "page", "repage", "unpage", "topage", "component", "palette", "link", "colors", "counted", "sound", "take", "retitle"])) {
    case "add": return { type: "node/add", node: art(`a${n}`, {}, undefined, somePage()) };
    case "child": {
      const parent = someArt();
      return { type: "node/add", node: art(`c${n}`, {}, undefined, doc.nodes[parent]?.page), edges: [baseEdge(parent, `c${n}`)] };
    }
    case "style": return { type: "node/add", node: style(`s${n}`, {}, undefined, somePage()) };
    case "page": return { type: "page/add", page: { id: toPageId(`p${n}`), title: `Page ${n}` } };
    case "repage": return { type: "page/rename", id: somePage(), title: `renamed ${n}` };
    case "unpage": return { type: "page/remove", id: later.length > 0 ? pick(later).id : toPageId("none") };
    case "topage": return { type: "node/page", page: somePage(), nodes: [some(), some()].map((nid) => ({ id: nid, position: { x: n, y: n } })) };
    case "component": return { type: "art/component", id: someArt(), component: next() < 0.7 };
    case "move": return { type: "node/move", id: some(), position: { x: Math.round(next() * 900), y: Math.round(next() * 900) } };
    case "title": return { type: "art/patch", id: someArt(), patch: { title: `t${n}` } };
    case "source": return { type: "art/patch", id: someArt(), patch: { source: `art ${n}`, wrote: { by: "model", at: n } } };
    case "turn": return { type: "art/patch", id: someArt(), patch: { turn: [...talk(`x${n}`), say("assistant", `reply ${n}`, `r${n}`)] } };
    case "versions": return { type: "art/patch", id: someArt(), patch: { versions: [{ source: `old ${n}`, by: "user", at: n }] } };
    case "preview": return { type: "art/patch", id: someArt(), patch: { preview: { asset: "a", w: 1, h: 1, png: new Uint8Array([n % 256]) }, built: { assets: 1, errors: 0 } } };
    case "text": {
      const styles = ids.filter((nid) => doc.nodes[nid].kind === "style");
      return { type: "style/patch", id: styles.length > 0 ? pick(styles) : id("none"), patch: { text: `look ${n}` } };
    }
    case "palette": return { type: "node/add", node: palette(`p${n}`, {}, undefined, somePage()) };
    case "link": {
      const palettes = ids.filter((nid) => doc.nodes[nid].kind === "palette");
      const from = palettes.length > 0 ? pick(palettes) : id("none");
      const near = arts.filter((nid) => doc.nodes[nid].page === doc.nodes[from]?.page);
      return { type: "edge/add", edge: { id: toEdgeId(`l${n}`), from: { node: from, port: "palette" }, to: { node: near.length > 0 ? pick(near) : id("none"), port: "palette" } } };
    }
    case "colors": {
      const palettes = ids.filter((nid) => doc.nodes[nid].kind === "palette");
      const hex = hexSchema.parse(`#${(n * 2_654_435).toString(16).padStart(6, "0").slice(-6)}`);
      return { type: "palette/patch", id: palettes.length > 0 ? pick(palettes) : id("none"), patch: { colors: withColors(NO_COLORS, [hex]).colors, title: `colors ${n}` } };
    }
    case "counted": return { type: "art/patch", id: someArt(), patch: { colors: { of: revOf(`art ${n}`), counted: next() < 0.3 ? null : { written: [{ hex: hexSchema.parse("#1b1630"), pixels: n }], more: 0, made: n % 3 } } } };
    case "sound": return { type: "node/add", node: sound(`n${n}`, next() < 0.5 ? {} : { take: take(`k${n}`, undefined, new Uint8Array([n % 256, 1])) }, undefined, somePage()) };
    case "take": {
      const sounds = ids.filter((nid) => doc.nodes[nid].kind === "sound");
      return { type: "sound/take", id: sounds.length > 0 ? pick(sounds) : id("none"), take: take(`k${n}`, undefined, new Uint8Array([n % 256, 2, 3])) };
    }
    case "retitle": {
      const sounds = ids.filter((nid) => doc.nodes[nid].kind === "sound");
      return { type: "sound/rename", id: sounds.length > 0 ? pick(sounds) : id("none"), title: `heard ${n}` };
    }
    case "remove": return { type: "node/remove", id: some() };
    case "edge": return { type: "edge/add", edge: { id: toEdgeId(`e${n}`), from: { node: someArt(), port: "art" }, to: { node: someArt(), port: "uses" } } };
    case "unedge": return { type: "edge/remove", id: doc.edges.length > 0 ? pick(doc.edges).id : toEdgeId("none") };
    case "rename": return { type: "board/rename", title: `board ${n}` };
    case "folder": return { type: "export/folder", folder: pick(["", "assets", "assets/sprites"]) };
    case "slot": return { type: "slot/add", name, kind: pick(SLOT_KINDS) };
    case "fill": return { type: "slot/fill", name, node: someArt(), asset: "a" };
    case "fillSound": {
      const heard = ids.filter((nid) => { const node = doc.nodes[nid]; return node.kind === "sound" && node.data.take !== null; });
      return { type: "slot/fill", name, node: heard.length > 0 ? pick(heard) : id("none") };
    }
    case "clear": return { type: "slot/clear", name, kind: pick(SLOT_KINDS) };
    case "unslot": return { type: "slot/remove", name, kind: pick(SLOT_KINDS) };
    default: return { type: "slot/rename", name, kind: pick(SLOT_KINDS), to: toSlotName(`${name}2`) };
  }
}

export function session(seed: number, steps: number): Array<BoardDoc> {
  const next = random(seed);
  const docs: Array<BoardDoc> = [EMPTY_BOARD];
  let doc = EMPTY_BOARD;
  for (let n = 0; n < steps; n++) {
    if (docs.length > 3 && next() < 0.08) {
      doc = docs[Math.floor(next() * docs.length)];
      docs.push(doc);
      continue;
    }
    try {
      doc = reduce(doc, anyAction(doc, next, n));
    } catch {
      continue;
    }
    docs.push(doc);
  }
  return docs;
}
