import type { EngineClientApi } from "@laken/engine/runtime/client";
import type { OutputFile } from "@laken/engine/runtime/outputs";
import type { BuildState, EngineBuild } from "@laken/engine/runtime/protocol";
import type { BoardDoc, NodeId, Slot } from "./doc.ts";
import { soundLength } from "./sound-facts.ts";
import { findSlot, sameSlotName, slotHeld } from "./slots.ts";

export interface SlotFiles {
  files: Array<OutputFile>;
  lines: Array<string>;
  skipped: Array<{ slot: string; why: string }>;
}

export function exportedNames(build: EngineBuild | BuildState): Array<string> {
  return build.status === "loaded" ? [...build.assets.filter((a) => !a.part).map((a) => a.name), ...build.sheets.map((s) => s.name)] : [];
}

/** The files the slots write: an art slot its asset's files named after the slot, a sound slot its stored WAV as `<slot>.wav`, byte for byte. */
export async function slotFiles(client: Pick<EngineClientApi, "build" | "exportFiles">, doc: BoardDoc, working: (id: NodeId) => boolean, names?: ReadonlyArray<string>): Promise<SlotFiles> {
  const out: SlotFiles = { files: [], lines: [], skipped: [] };
  for (const name of new Set(names?.filter((n) => !findSlot(doc, n)))) { out.skipped.push({ slot: name, why: "is not in Assets" }); }
  const chosen = names === undefined ? doc.slots : doc.slots.filter((slot) => names.some((name) => sameSlotName(name, slot.name)));
  const prefix = doc.exportFolder === "" ? "" : `${doc.exportFolder}/`;

  const filesOf = async ({ name, fill }: Slot): Promise<{ files: Array<OutputFile>; lines: Array<string> } | string> => {
    if (fill === null) { return "is empty"; }
    const held = slotHeld(doc, fill);
    if (held === null) { return fill.kind === "art" ? "has lost its art" : "has lost its sound"; }
    if (held.node && working(held.node.id)) { return held.kind === "art" ? "is still painting" : "is still working"; }
    if (held.kind === "sound") {
      if (held.take === null) { return "holds no sound yet"; }
      return { files: [{ path: `${prefix}${name}.wav`, bytes: held.take.wav }], lines: [`sound ${name}.wav ${soundLength(held.take.facts.seconds)}`] };
    }
    if (fill.kind !== "art") { return "has lost its art"; }
    const art = held;
    const build = await client.build(art.source);
    if (build.status === "failed") { return `did not build: ${build.error.message}`; }
    if (!exportedNames(build).includes(fill.asset)) { return `names ${fill.asset}, which its art no longer exports`; }
    const game = await client.exportFiles(art.source, [fill.asset], fill.asset === name ? undefined : new Map([[fill.asset, name]]));
    if (game.errors.length > 0) { return `did not build: ${game.errors.map((e) => e.message).join("; ")}`; }
    return { files: game.files.map((f) => ({ ...f, path: `${prefix}${f.path}` })), lines: game.lines };
  };

  const writers = new Map<string, string>();
  const clash = (files: ReadonlyArray<OutputFile>) => {
    const taken = files.find((f) => writers.has(f.path.toLowerCase()));
    return taken ? `writes ${taken.path}, which ${writers.get(taken.path.toLowerCase())} writes too` : null;
  };
  for (const slot of chosen) {
    const { name } = slot;
    const made = await filesOf(slot);
    if (typeof made === "string") {
      out.skipped.push({ slot: name, why: made });
      continue;
    }
    const why = clash(made.files);
    if (why !== null) {
      out.skipped.push({ slot: name, why });
      continue;
    }
    for (const file of made.files) { writers.set(file.path.toLowerCase(), name); }
    out.files.push(...made.files);
    out.lines.push(...made.lines);
  }
  return out;
}
