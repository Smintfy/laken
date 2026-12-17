// The Assets panel's export, done by the host: it builds the slots' game files with its own engine
// and writes them into the folder the user set as LAKEN_EXPORT_DIR, through the same checks as an
// outside agent's export.
import type { Board } from "../lib/board/board.ts";
import type { SlotName } from "../lib/board/doc.ts";
import { slotFiles } from "../lib/board/slot-files.ts";
import { sameSlotName } from "../lib/board/slots.ts";
import type { Destination, SlotsExported } from "../lib/live/wire.ts";
import { exportTarget, saveFiles } from "../lib/steer/save.ts";

/** Where the panel's exports go: the export folder as it is on disk, or why there is none. */
export async function destination(exportDir: string | undefined): Promise<Destination> {
  const target = await exportTarget(exportDir, undefined);
  return target.ok ? { ok: true, root: target.target.root } : target;
}

/** Writes the files of the slots `names`, or of every slot, of `board`. A slot whose node is painting is skipped. */
export async function exportSlots(board: Board, names: ReadonlyArray<SlotName> | null, exportDir: string | undefined): Promise<SlotsExported> {
  const target = await exportTarget(exportDir, undefined);
  if (!target.ok) { return target; }
  const { doc } = board.store.getSnapshot();
  const runs = board.runs.getSnapshot();
  const { files, skipped } = await slotFiles(board.client, doc, (id) => runs.get(id)?.state.status === "working", names ?? undefined);
  const chosen = names === null ? doc.slots : doc.slots.filter((slot) => names.some((name) => sameSlotName(name, slot.name)));
  const written = chosen.filter((slot) => !skipped.some((s) => s.slot === slot.name)).length;
  if (files.length > 0) {
    const saved = await saveFiles(target.target, files.map((f) => ({ path: f.path, bytes: f.bytes })));
    if (!saved.ok) { return saved; }
  }
  return { ok: true, written: files.length > 0 ? written : 0, folder: doc.exportFolder, skipped };
}
