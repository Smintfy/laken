import { z } from "zod";
import type { FileColors } from "@laken/engine/runtime/protocol";
import { MAX_COLOR_NAME, MAX_PALETTE_COLORS } from "../agent/config.ts";
import type { ArtFields, ArtNode, BoardDoc, NodeId, PaletteNode } from "./doc.ts";
import { revOf, revSchema } from "./revision.ts";
import type { Rev } from "./revision.ts";

export const PALETTE_KEYS = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

export const hexSchema = z.string().regex(/^#[0-9a-f]{6}$/).brand<"Hex">();
export type Hex = z.infer<typeof hexSchema>;

export const paletteColorSchema = z.object({
  key: z.string().length(1).refine((key) => PALETTE_KEYS.includes(key), "a palette key is one of 0-9, a-z and A-Z"),
  hex: hexSchema,
  name: z.string().max(MAX_COLOR_NAME).regex(/^[^\r\n\u2028\u2029]*$/),
});
export type PaletteColor = z.infer<typeof paletteColorSchema>;

export const paletteColorsSchema = z.array(paletteColorSchema).max(MAX_PALETTE_COLORS)
  .refine((colors) => new Set(colors.map((c) => c.key)).size === colors.length, "a palette gives each key once")
  .refine((colors) => new Set(colors.map((c) => c.hex)).size === colors.length, "a palette holds each color once")
  .readonly()
  .brand<"PaletteColors">();
export type PaletteColors = z.infer<typeof paletteColorsSchema>;

export const NO_COLORS: PaletteColors = paletteColorsSchema.parse([]);

const palette = (colors: ReadonlyArray<PaletteColor>): PaletteColors => paletteColorsSchema.parse(colors);

const HEX_IN_TEXT = /#([0-9a-f]{6}|[0-9a-f]{3})(?![0-9a-f])|^[ \t]*([0-9a-f]{6})[ \t]*$/gim;

function hexAt(match: RegExpMatchArray): Hex {
  const digits = (match[1] ?? match[2]).toLowerCase();
  return hexSchema.parse(`#${digits.length === 3 ? digits.replaceAll(/./g, (d) => d + d) : digits}`);
}

export function hexesIn(text: string): Array<Hex> {
  return [...new Set([...text.matchAll(HEX_IN_TEXT)].map(hexAt))];
}

const colorName = (text: string): string => text.replaceAll(/\s+/g, " ").trim().slice(0, MAX_COLOR_NAME).trim();

const wordsAround = (text: string): string => colorName(text.replaceAll(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""));

function added(colors: PaletteColors, adds: ReadonlyArray<{ hex: Hex; name: string }>): { colors: PaletteColors; left: number } {
  const list = [...colors];
  const taken = new Set(list.map((c) => c.key));
  const free = PALETTE_KEYS.split("").filter((key) => !taken.has(key));
  const left = new Set<Hex>();
  for (const { hex, name } of adds) {
    if (list.some((c) => c.hex === hex)) { continue; }
    const key = free.shift();
    if (key === undefined) { left.add(hex); } else { list.push({ key, hex, name }); }
  }
  return { colors: palette(list), left: left.size };
}

export function withColors(colors: PaletteColors, hexes: ReadonlyArray<Hex>): { colors: PaletteColors; left: number } {
  return added(colors, hexes.map((hex) => ({ hex, name: "" })));
}

export function withPasted(colors: PaletteColors, text: string): { colors: PaletteColors; left: number } {
  const adds = text.split(/\r\n|[\r\n\u2028\u2029]/).flatMap((line) => {
    const matches = [...line.matchAll(HEX_IN_TEXT)];
    if (matches.length !== 1) { return matches.map((match) => ({ hex: hexAt(match), name: "" })); }
    const [match] = matches;
    const at = match.index;
    return [{ hex: hexAt(match), name: wordsAround(`${line.slice(0, at)} ${line.slice(at + match[0].length)}`) }];
  });
  return added(colors, adds);
}

export function renamed(colors: PaletteColors, key: string, name: string): PaletteColors {
  return palette(colors.map((c) => (c.key === key ? { ...c, name: colorName(name) } : c)));
}

export function repainted(colors: PaletteColors, key: string, to: Hex): PaletteColors {
  if (colors.some((c) => c.hex === to)) { return colors; }
  return palette(colors.map((c) => (c.key === key ? { ...c, hex: to } : c)));
}

export function without(colors: PaletteColors, key: string): PaletteColors {
  return palette(colors.filter((c) => c.key !== key));
}

type Named = { key: string; hex: string; name: string };

export function sameColors(a: ReadonlyArray<Named> | undefined, b: ReadonlyArray<Named>): boolean {
  return a !== undefined && a.length === b.length && a.every((c, i) => c.key === b[i].key && c.hex === b[i].hex && c.name === b[i].name);
}

export interface ColorCount {
  hex: Hex;
  pixels: number;
}

export const countedSchema = z.object({
  written: z.array(z.object({ hex: hexSchema, pixels: z.number() })).readonly(),
  more: z.number(),
  made: z.number(),
});
export type Counted = z.infer<typeof countedSchema>;

export const artColorsSchema = z.object({ of: revSchema, counted: countedSchema.nullable() });
export type ArtColors = z.infer<typeof artColorsSchema>;

export function countedFrom(file: FileColors): Counted | null {
  if (file.status === "failed") { return null; }
  return countedSchema.parse({ written: file.written.map(({ color, count }) => ({ hex: color, pixels: count })), more: file.more, made: file.made });
}

export function mostUsed(counts: ReadonlyArray<Counted>): Array<Hex> {
  const pixels = new Map<Hex, number>();
  for (const { written } of counts) {
    for (const { hex, pixels: n } of written) { pixels.set(hex, (pixels.get(hex) ?? 0) + n); }
  }
  return [...pixels].toSorted((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([hex]) => hex);
}

export function collected(counts: ReadonlyArray<Counted>): { colors: PaletteColors; left: number } {
  return withColors(NO_COLORS, mostUsed(counts));
}

export function rewritten(colors: PaletteColors, list: ReadonlyArray<{ hex: Hex; name?: string }>): PaletteColors {
  const given = list.filter((c, i) => list.findIndex((other) => other.hex === c.hex) === i);
  const kept = new Map(colors.filter((c) => given.some((g) => g.hex === c.hex)).map((c) => [c.hex, c]));
  const free = PALETTE_KEYS.split("").filter((key) => ![...kept.values()].some((c) => c.key === key));
  return palette(given.map(({ hex, name }) => {
    const was = kept.get(hex);
    const key = was?.key ?? free.shift();
    if (key === undefined) { throw new Error(`a palette holds ${MAX_PALETTE_COLORS} colors`); }
    return { key, hex, name: name === undefined ? (was?.name ?? "") : colorName(name) };
  }));
}

export function linkedPalette<A extends ArtFields>(doc: BoardDoc<A>, id: NodeId): PaletteNode | null {
  const edge = doc.edges.find((e) => e.to.node === id && e.to.port === "palette");
  const node = edge && doc.nodes[edge.from.node];
  return node?.kind === "palette" ? node : null;
}

export function linkedArt<A extends ArtFields>(doc: BoardDoc<A>, id: NodeId): Array<ArtNode<A>> {
  return doc.edges.flatMap((e) => {
    const node = e.from.node === id && e.to.port === "palette" ? doc.nodes[e.to.node] : undefined;
    return node?.kind === "art" ? [node] : [];
  });
}

export type PaletteCheck =
  | { kind: "unlinked" }
  | { kind: "counting"; palette: NodeId }
  | { kind: "unreadable"; palette: NodeId }
  | { kind: "checked"; palette: NodeId; off: ReadonlyArray<ColorCount>; inside: number; more: number; made: number };

const revs = new WeakMap<ArtFields, Rev>();

export function sourceRev(data: ArtFields): Rev {
  let rev = revs.get(data);
  if (rev === undefined) {
    rev = revOf(data.source);
    revs.set(data, rev);
  }
  return rev;
}

export function paletteCheck<A extends ArtFields>(doc: BoardDoc<A>, id: NodeId): PaletteCheck {
  const art = doc.nodes[id];
  const palette = art?.kind === "art" ? linkedPalette(doc, id) : null;
  if (art?.kind !== "art" || palette === null) { return { kind: "unlinked" }; }
  const { colors } = art.data;
  if (colors === null || colors.of !== sourceRev(art.data)) { return { kind: "counting", palette: palette.id }; }
  if (colors.counted === null) { return { kind: "unreadable", palette: palette.id }; }
  const has = new Set<string>(palette.data.colors.map((c) => c.hex));
  const { written, more, made } = colors.counted;
  const off = written.filter((c) => !has.has(c.hex));
  return { kind: "checked", palette: palette.id, off, inside: written.length - off.length, more, made };
}

export function startsFromPalette(startSource: string, palette: PaletteNode | null): boolean {
  return palette !== null && palette.data.colors.length > 0 && startSource === "";
}
