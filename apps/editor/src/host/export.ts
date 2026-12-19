import type { Board } from "../lib/board/board.ts";
import type { SlotPick } from "../lib/board/doc.ts";
import { slotFiles } from "../lib/board/slot-files.ts";
import type { Destination, SlotsExported } from "../lib/live/wire.ts";
import { exportTarget, saveFiles } from "../lib/steer/save.ts";

export async function destination(exportDir: string | undefined): Promise<Destination> {
  const target = await exportTarget(exportDir, undefined);
  return target.ok ? { ok: true, root: target.target.root } : target;
}

export async function exportSlots(board: Board, slots: ReadonlyArray<SlotPick> | null, exportDir: string | undefined): Promise<SlotsExported> {
  const target = await exportTarget(exportDir, undefined);
  if (!target.ok) { return target; }
  const { doc } = board.store.getSnapshot();
  const runs = board.runs.getSnapshot();
  const { files, skipped, written } = await slotFiles(board.client, doc, (id) => runs.get(id)?.state.status === "working", slots ?? undefined);
  if (files.length > 0) {
    const saved = await saveFiles(target.target, files.map((f) => ({ path: f.path, bytes: f.bytes })));
    if (!saved.ok) { return saved; }
  }
  return { ok: true, written: files.length > 0 ? written : 0, folder: doc.exportFolder, skipped };
}
