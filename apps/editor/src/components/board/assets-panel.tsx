"use client";

import { useMachineReducer } from "glimse/reducer";
import { useEffect, useState } from "react";

import { Hint } from "@/components/editor/hint";
import { Folder, Plus, TriangleAlert, Upload } from "@laken/ui/components/icons";
import { Notice } from "@/components/studio/notice";
import { Button } from "@laken/ui/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@laken/ui/components/ui/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@laken/ui/components/ui/popover";
import { Spinner } from "@laken/ui/components/ui/spinner";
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

export function AssetsPanel() {
  const board = getBoard();
  const { doc, view } = useBoardSnapshot();
  const runs = useRuns();
  const destination = useDestination();
  const [exported, dispatchExport] = useMachineReducer(exportSlotsMachine, { status: "idle" }, { input: { link, project: board.store.project } });
  const { fill, dialog } = useFillSlots();
  const [adding, setAdding] = useState(false);
  const notice = exportSlotsNotice(exported);

  const working = (id: NodeId) => runs.get(id)?.state.status === "working";
  const active = activeNode(view);
  const node = active === null ? undefined : doc.nodes[active];
  const selected = node?.kind === "art" || node?.kind === "sound" ? node : null;
  const filled = doc.slots.some((s) => s.fill !== null);
  const exporting = exported.status === "exporting";
  const canExport = destination?.ok === true && !exporting;

  return (
    <div className="flex min-h-0 flex-1 flex-col pt-2" data-testid="assets-panel">
      <div className="flex h-control shrink-0 items-center px-2">
        <h3 className="flex flex-1 items-center gap-2 px-2">
          Slots
          {doc.slots.length > 0 && <span className="text-faint tabular-nums">{doc.slots.length}</span>}
        </h3>
        <Hint label="New slot" render={<Button variant="ghost" size="icon" aria-label="New slot" data-testid="slot-new-open" className="text-muted-foreground" onClick={() => setAdding(true)} />}>
          <Plus />
        </Hint>
      </div>

      <div className="mt-1 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 pb-2">
        {adding && (
          <div className="flex items-start gap-2 px-2 py-1">
            <SlotThumb art={null} asset={null} />
            <SlotNameField
              doc={doc}
              kind="art"
              label="New slot name"
              testid="slot-new"
              autoFocus
              keepOpen
              onName={(name) => board.store.dispatch({ type: "slot/add", name, kind: "art" })}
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
            key={`${slot.kind}:${slot.name}`}
            doc={doc}
            slot={slot}
            working={working}
            selected={selected}
            canExport={canExport}
            onExport={() => dispatchExport({ type: "export", slots: [{ name: slot.name, kind: slot.kind }] })}
            onFill={fill}
          />
        ))}
      </div>

      <div className="flex flex-col gap-2 border-t px-4 py-2">
        <div className="flex gap-2">
          <Button className="flex-1" data-testid="assets-export-all" disabled={!canExport || !filled} onClick={() => dispatchExport({ type: "export", slots: null })}>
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

function TruncateStart({ text }: { text: string }) {
  return (
    <span className="min-w-0 truncate text-left [direction:rtl]" title={text}>
      <bdi>{text}</bdi>
    </span>
  );
}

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
              <TruncateStart text={destination.root} />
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

const folderOf = (typed: string) => typed.trim().replaceAll(/^\.\/+|\/+$/g, "");

function FolderField({ folder }: { folder: string }) {
  const { store } = getBoard();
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
      <InputGroup>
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
