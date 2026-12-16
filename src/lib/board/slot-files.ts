// The game files of the Assets panel's slots, built in the tab, where art files run. The server
// writes them into the folder the user set as LAKEN_EXPORT_DIR.
import type { EngineClientApi } from "../engine/runtime/client.ts";
import type { OutputFile } from "../engine/runtime/outputs.ts";
import type { EngineBuild } from "../engine/runtime/protocol.ts";
import type { BoardDoc, NodeId, Slot } from "./doc.ts";
import { findSlot, sameSlotName, slotArt } from "./slots.ts";

export interface SlotFiles {
  /** Paths inside LAKEN_EXPORT_DIR: the project's export folder, then the slot's files. */
  files: Array<OutputFile>;
  /** One line per file group written, as exportFiles gives them. */
  lines: Array<string>;
  /** Each slot that wrote nothing, and why, in words that follow its name: empty, its node still painting, not a slot, the asset gone from the art, build errors, a file another slot writes. */
  skipped: Array<{ slot: string; why: string }>;
}

/** Whether `build` exports `name`: an asset that is not a part, or a sheet. */
function exports(build: EngineBuild, name: string): boolean {
  return build.status === "loaded" && (build.assets.some((a) => a.name === name && !a.part) || build.sheets.some((s) => s.name === name));
}

/**
 * The game files of the slots named, or of every slot. Each slot's files are named after the
 * slot, and the later of two slots that would write one path, case ignored, writes nothing.
 */
export async function slotFiles(client: Pick<EngineClientApi, "build" | "exportFiles">, doc: BoardDoc, painting: (id: NodeId) => boolean, names?: ReadonlyArray<string>): Promise<SlotFiles> {
  const out: SlotFiles = { files: [], lines: [], skipped: [] };
  for (const name of new Set(names?.filter((n) => !findSlot(doc, n)))) { out.skipped.push({ slot: name, why: "is not in Assets" }); }
  const chosen = names === undefined ? doc.slots : doc.slots.filter((slot) => names.some((name) => sameSlotName(name, slot.name)));
  const prefix = doc.exportFolder === "" ? "" : `${doc.exportFolder}/`;

  /** The files of `slot`, or why it has none. */
  const filesOf = async ({ name, fill }: Slot): Promise<{ files: Array<OutputFile>; lines: Array<string> } | string> => {
    if (fill === null) { return "is empty"; }
    const art = slotArt(doc, fill);
    if (art === null) { return "has lost its art"; }
    if (art.node && painting(art.node.id)) { return "is still painting"; }
    const build = await client.build(art.source);
    if (build.status === "failed") { return `did not build: ${build.error.message}`; }
    if (!exports(build, fill.asset)) { return `names ${fill.asset}, which its art no longer exports`; }
    const game = await client.exportFiles(art.source, [fill.asset], fill.asset === name ? undefined : new Map([[fill.asset, name]]));
    if (game.errors.length > 0) { return `did not build: ${game.errors.map((e) => e.message).join("; ")}`; }
    return { files: game.files.map((f) => ({ ...f, path: `${prefix}${f.path}` })), lines: game.lines };
  };

  /** The slot that writes each path, by the path in lower case. */
  const writers = new Map<string, string>();
  /** Why `files` may not be written: a path an earlier slot writes. Null when there is none. */
  const clash = (files: ReadonlyArray<OutputFile>) => {
    const taken = files.find((f) => writers.has(f.path.toLowerCase()));
    return taken ? `writes ${taken.path}, which ${writers.get(taken.path.toLowerCase())} writes too` : null;
  };
  for (const slot of chosen) {
    const { name } = slot;
    // One slot at a time: the engine keeps only the last few files it built, and all at once every
    // check would be queued before any export, which would then build each file again.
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
