"use client";

import { useMachineReducer } from "glimse/reducer";
import { Folder, TriangleAlert, Upload, X } from "lucide-react";
import { useEffect, useState } from "react";

import { Heading } from "@/components/studio/asset-panel";
import { Notice } from "@/components/studio/notice";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { exportFolderSchema } from "@/lib/board/doc";
import type { ViewDoc } from "@/lib/board/delta";
import type { NodeId } from "@/lib/board/doc";
import { activeNode } from "@/lib/board/view";
import type { Destination as ExportDestination } from "@/lib/live/wire";
import { useFillSlots } from "./add-to-assets";
import { exportSlotsMachine, exportSlotsNotice, readDestination } from "./export-slots";
import { SlotRow } from "./slot-row";
import { checkSlotName } from "./slot-view";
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
 * which writes their files into the folder the user set as LAKEN_EXPORT_DIR. Docked beside the board.
 */
export function AssetsPanel({ onClose }: { onClose: () => void }) {
  const board = getBoard();
  const { doc, view } = useBoardSnapshot();
  const runs = useRuns();
  const destination = useDestination();
  const [exported, dispatchExport] = useMachineReducer(exportSlotsMachine, { status: "idle" }, { input: { link, project: board.store.project } });
  const { fill, dialog } = useFillSlots();
  const notice = exportSlotsNotice(exported);

  const painting = (id: NodeId) => runs.get(id)?.state.status === "working";
  const active = activeNode(view);
  const node = active === null ? undefined : doc.nodes[active];
  const selected = node?.kind === "art" ? node : null;
  const filled = doc.slots.filter((s) => s.fill !== null).length;
  const exporting = exported.status === "exporting";
  const canExport = destination?.ok === true && !exporting;

  return (
    <aside className="flex w-80 shrink-0 flex-col border-l bg-popover" data-testid="assets-panel">
      <div className="flex flex-col gap-2.5 border-b px-3.5 pt-3 pb-3">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <Heading title="Assets" aside={`${filled}/${doc.slots.length}`} />
          </div>
          <Button variant="ghost" size="icon-xs" aria-label="Close Assets" className="-mr-1 text-muted-foreground" onClick={onClose}>
            <X />
          </Button>
        </div>
        <Destination destination={destination} doc={doc} />
      </div>

      <NewSlot doc={doc} />

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
        {doc.slots.length === 0 ? (
          <p className="px-3.5 py-6 text-center text-xs text-balance text-muted-foreground" data-testid="assets-empty">
            No slots yet. Add a name your game loads, or select an art node and choose Add to Assets.
          </p>
        ) : (
          doc.slots.map((slot) => (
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
          ))
        )}
      </div>

      <div className="flex flex-col gap-2.5 border-t px-3.5 py-3">
        <Button className="w-full" data-testid="assets-export-all" disabled={!canExport || filled === 0} onClick={() => dispatchExport({ type: "export", names: null })}>
          {exporting ? <Spinner data-icon="inline-start" /> : <Upload data-icon="inline-start" />}
          Export all
          <span className="font-mono text-xs opacity-70 tabular-nums">{filled}</span>
        </Button>
        {notice !== null && <Notice notice={notice} onDismiss={() => dispatchExport({ type: "dismiss" })} className="w-full shadow-none" />}
      </div>
      {dialog}
    </aside>
  );
}

/** The export folder the server writes into, or why there is none, and the project's folder inside it. */
function Destination({ destination, doc }: { destination: ExportDestination | null; doc: ViewDoc }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-w-0 items-baseline gap-1.5 text-xs" data-testid="assets-destination">
        <span className="shrink-0 text-muted-foreground">Export to</span>
        {destination === null && <Spinner className="size-3 self-center text-muted-foreground" />}
        {destination?.ok === true && (
          // Cut at the start: the end of the path names the game's folder.
          <span className="min-w-0 truncate text-left font-mono text-[11px] [direction:rtl]" title={destination.root}>
            <bdi>{destination.root}</bdi>
          </span>
        )}
      </div>
      {destination?.ok === false && (
        <p className="flex gap-1.5 text-[11px] text-muted-foreground" data-testid="assets-destination-problem">
          <TriangleAlert className="mt-px size-3.5 shrink-0 text-destructive" />
          {destination.problem}
        </p>
      )}
      <FolderField folder={doc.exportFolder} />
    </div>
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
      <InputGroup className="h-[30px] border-border dark:bg-transparent">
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
          className="font-mono text-xs placeholder:font-sans md:text-xs"
          onChange={(event) => setTyped(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") { commit(); }
            if (event.key === "Escape") { setTyped(null); }
          }}
        />
      </InputGroup>
      {!valid && <span className="text-[11px] text-destructive">Use folder names of letters, digits, _, -, . and spaces, joined by /</span>}
    </div>
  );
}

/** A field for the name of a new, empty slot. Enter adds it. */
function NewSlot({ doc }: { doc: ViewDoc }) {
  const { store } = getBoard();
  const [typed, setTyped] = useState("");
  const check = checkSlotName(doc, typed);

  function add() {
    if (!check.ok) { return; }
    store.dispatch({ type: "slot/add", name: check.name });
    setTyped("");
  }

  return (
    <div className="flex flex-col gap-1 border-b px-3.5 py-2.5">
      <InputGroup className="h-[30px] border-border dark:bg-transparent">
        <InputGroupInput
          value={typed}
          placeholder="New slot name"
          aria-label="New slot name"
          aria-invalid={!check.ok && check.why !== null}
          data-testid="slot-new"
          spellCheck={false}
          autoComplete="off"
          className="font-mono text-xs placeholder:font-sans md:text-xs"
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") { add(); }
            if (event.key === "Escape") { setTyped(""); }
          }}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton data-testid="slot-add" disabled={!check.ok} onClick={add}>
            Add
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      {!check.ok && check.why !== null && <span className="text-[11px] text-destructive">{check.why}</span>}
    </div>
  );
}
