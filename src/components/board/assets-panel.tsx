"use client";

import { useMachineReducer } from "glimse/reducer";
import { useEffect, useState } from "react";

import { Hint } from "@/components/editor/hint";
import { Folder, Plus, TriangleAlert, Upload } from "@/components/icons";
import { Notice } from "@/components/studio/notice";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { exportFolderSchema } from "@/lib/board/doc";
import type { ViewDoc } from "@/lib/board/delta";
import type { NodeId } from "@/lib/board/doc";
import { activeNode } from "@/lib/board/view";
import type { Destination as ExportDestination } from "@/lib/live/wire";
import { useFillSlots } from "./add-to-assets";
import { exportSlotsMachine, exportSlotsNotice, readDestination } from "./export-slots";
import { SlotNameField, SlotRow } from "./slot-row";
import { SlotThumb } from "./slot-thumb";
import { getBoard, link, useBoardSnapshot, useRuns } from "./use-board";

/** Where exports go, read once as the panel opens. Null until the server answers. */
function useDestination(): ExportDestination | null {
  const [destination, setDestination] = useState<ExportDestination | null>(null);
  useEffect(() => {
    let current = true;
    void readDestination(link).then((read) => {
      if (current) { setDestination(read); }
    });
    return () => {
      current = false;
    };
  }, []);
  return destination;
}

/**
 * The project's Assets: one row per slot, the name a game loads and the art behind it, and Export,
 * which writes their files into the folder the user set as LAKEN_EXPORT_DIR. A tab of the sidebar.
 */
export function AssetsPanel() {
  const board = getBoard();
  const { doc, view } = useBoardSnapshot();
  const runs = useRuns();
  const destination = useDestination();
  const [exported, dispatchExport] = useMachineReducer(exportSlotsMachine, { status: "idle" }, { input: { link, project: board.store.project } });
  const { fill, dialog } = useFillSlots();
  const [adding, setAdding] = useState(false);
  const notice = exportSlotsNotice(exported);

  const painting = (id: NodeId) => runs.get(id)?.state.status === "working";
  const active = activeNode(view);
  const node = active === null ? undefined : doc.nodes[active];
  const selected = node?.kind === "art" ? node : null;
  const filled = doc.slots.some((s) => s.fill !== null);
  const exporting = exported.status === "exporting";
  const canExport = destination?.ok === true && !exporting;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="assets-panel">
      <div className="flex h-control shrink-0 items-center px-2">
        <h3 className="flex flex-1 items-center gap-2 px-2">
          Slots
          {doc.slots.length > 0 && <span className="text-faint tabular-nums">{doc.slots.length}</span>}
        </h3>
        <Hint label="New slot" render={<Button variant="ghost" size="icon" aria-label="New slot" data-testid="slot-new-open" className="text-muted-foreground" onClick={() => setAdding(true)} />}>
          <Plus />
        </Hint>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2">
        {adding && (
          <div className="flex items-start gap-2 px-2 py-1">
            <SlotThumb art={null} asset={null} />
            <SlotNameField
              doc={doc}
              label="New slot name"
              testid="slot-new"
              autoFocus
              keepOpen
              onName={(name) => board.store.dispatch({ type: "slot/add", name })}
              onClose={() => setAdding(false)}
            />
          </div>
        )}
        {doc.slots.length === 0 && !adding && (
          <p className="px-2 py-6 text-center text-muted-foreground" data-testid="assets-empty">
            No slots yet
          </p>
        )}
        {doc.slots.map((slot) => (
          <SlotRow
            key={slot.name}
            doc={doc}
            slot={slot}
            painting={painting}
            selected={selected}
            canExport={canExport}
            onExport={() => dispatchExport({ type: "export", names: [slot.name] })}
            onFill={fill}
          />
        ))}
      </div>

      <div className="flex flex-col gap-2 border-t px-4 py-2">
        <div className="flex gap-2">
          <Button className="flex-1" data-testid="assets-export-all" disabled={!canExport || !filled} onClick={() => dispatchExport({ type: "export", names: null })}>
            {exporting ? <Spinner data-icon="inline-start" /> : <Upload data-icon="inline-start" />}
            Export all
          </Button>
          <ExportFolder destination={destination} doc={doc} />
        </div>
        {notice !== null && <Notice notice={notice} onDismiss={() => dispatchExport({ type: "dismiss" })} className="w-full shadow-none" />}
      </div>
      {dialog}
    </div>
  );
}

/** A button that opens the export folder the server writes into, or why there is none, and the project's folder inside it. It warns when there is none. */
function ExportFolder({ destination, doc }: { destination: ExportDestination | null; doc: ViewDoc }) {
  const problem = destination?.ok === false;
  const label = problem ? "Export folder problem" : "Export folder";
  return (
    <Popover>
      <Hint
        label={label}
        render={<PopoverTrigger render={<Button variant="outline" size="icon" aria-label={label} data-testid="assets-folder-open" />} />}
      >
        {problem ? <TriangleAlert className="text-destructive" /> : <Folder />}
      </Hint>
      <PopoverContent side="top" align="end" alignOffset={-16} className="w-72">
        {destination?.ok !== false && (
          <div className="flex min-w-0 items-center" data-testid="assets-destination">
            {destination === null ? (
              <Spinner className="text-muted-foreground" />
            ) : (
              // Cut at the start: the end of the path names the game's folder.
              <span className="min-w-0 truncate text-left [direction:rtl]" title={destination.root}>
                <bdi>{destination.root}</bdi>
              </span>
            )}
          </div>
        )}
        {destination?.ok === false && (
          <p className="wrap-anywhere text-muted-foreground" data-testid="assets-destination-problem">
            {destination.problem}
          </p>
        )}
        <FolderField folder={doc.exportFolder} />
      </PopoverContent>
    </Popover>
  );
}

/** `typed` as a folder inside the export folder: spaces around it, a leading ./ and trailing slashes dropped. */
const folderOf = (typed: string) => typed.trim().replaceAll(/^\.\/+|\/+$/g, "");

/** The project's folder inside the export folder, set on Enter or on leaving the field. A path it cannot be stays in the field, with why. */
function FolderField({ folder }: { folder: string }) {
  const { store } = getBoard();
  // Null while the field shows the project's folder.
  const [typed, setTyped] = useState<string | null>(null);
  const next = typed === null ? folder : folderOf(typed);
  const valid = exportFolderSchema.safeParse(next).success;

  function commit() {
    if (typed === null || !valid) { return; }
    store.dispatch({ type: "export/folder", folder: next });
    store.seal();
    setTyped(null);
  }

  return (
    <div className="flex flex-col gap-1">
      <InputGroup className="inset-ring-border dark:bg-transparent">
        <InputGroupAddon>
          <Folder />
        </InputGroupAddon>
        <InputGroupInput
          value={typed ?? folder}
          placeholder="assets/sprites"
          aria-label="Folder inside the export folder"
          aria-invalid={!valid}
          data-testid="assets-folder"
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => setTyped(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") { commit(); }
            if (event.key === "Escape") { setTyped(null); }
          }}
        />
      </InputGroup>
      {!valid && <span className="text-destructive">Use folder names of letters, digits, _, -, . and spaces, joined by /</span>}
    </div>
  );
}
