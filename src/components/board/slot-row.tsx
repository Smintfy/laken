"use client";

import { useRef, useState } from "react";
import type { RefObject } from "react";

import { Crosshair, Ellipsis, Eraser, PackagePlus, Pencil, Trash, Upload } from "@/components/icons";
import { Hint } from "@/components/editor/hint";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InputGroup, InputGroupInput } from "@/components/ui/input-group";
import type { ArtCard, ViewDoc } from "@/lib/board/delta";
import type { ArtNode, NodeId, Slot } from "@/lib/board/doc";
import { slotArt } from "@/lib/board/slots";
import { NamesNote, useExportedNames } from "./add-to-assets";
import { SlotThumb } from "./slot-thumb";
import { checkSlotName, slotLine } from "./slot-view";
import type { Fill } from "./slot-view";
import { getBoard } from "./use-board";

type SlotRowProps = {
  doc: ViewDoc;
  slot: Slot;
  painting: (id: NodeId) => boolean;
  /** The one art node selected on the board, which Fill from selection takes art from. */
  selected: ArtNode<ArtCard> | null;
  /** The destination is there and no export runs. */
  canExport: boolean;
  onExport: () => void;
  /** Fills the slot, asking first when it holds other art. */
  onFill: (fills: ReadonlyArray<Fill>) => void;
};

/** One slot of the Assets panel: its art and name, what fills it, Export, and a menu of the rest. A click shows its node on the board. */
export function SlotRow({ doc, slot, painting, selected, canExport, onExport, onFill }: SlotRowProps) {
  const { store } = getBoard();
  const [renaming, setRenaming] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  // Rename closes the menu into the name field, so the menu sends focus nowhere when it is gone.
  const renameNext = useRef(false);
  const { name, fill } = slot;
  const art = fill && slotArt(doc, fill);
  const node = art?.node ?? null;
  const thumb = <SlotThumb art={art} asset={fill?.asset ?? null} />;

  return (
    <div data-testid="slot-row" data-slot={name} className="flex items-center gap-0.5 pr-2 hover:bg-muted/50">
      {renaming ? (
        <div className="flex min-w-0 flex-1 items-center gap-2.5 py-1.5 pl-3.5">
          {thumb}
          <RenameField doc={doc} slot={slot} field={field} onDone={() => setRenaming(false)} />
        </div>
      ) : (
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2.5 py-1.5 pl-3.5 text-left outline-none focus-visible:bg-muted disabled:cursor-default"
          disabled={node === null}
          title={node ? "Show on board" : undefined}
          onClick={() => node && store.show([node.id])}
        >
          {thumb}
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate font-mono text-xs font-medium">{name}</span>
            <span className="truncate text-[11px] text-muted-foreground" data-testid="slot-line">
              {slotLine(doc, slot, painting)}
            </span>
          </span>
        </button>
      )}
      <Hint
        label={`Export ${name}`}
        side="left"
        render={<Button variant="ghost" size="icon-xs" aria-label={`Export ${name}`} data-testid="slot-export" className="text-muted-foreground" disabled={!canExport || fill === null} onClick={onExport} />}
      >
        <Upload />
      </Hint>
      <DropdownMenu
        onOpenChange={(open) => {
          if (open) { renameNext.current = false; }
        }}
        onOpenChangeComplete={(open) => {
          if (open || !renameNext.current) { return; }
          field.current?.focus();
          field.current?.select();
        }}
      >
        <DropdownMenuTrigger aria-label={`More for ${name}`} data-testid="slot-more" render={<Button variant="ghost" size="icon-xs" className="text-muted-foreground" />}>
          <Ellipsis />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52" finalFocus={() => !renameNext.current}>
          <DropdownMenuItem disabled={node === null} onClick={() => node && store.show([node.id])}>
            <Crosshair />
            Show on board
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger disabled={selected === null} data-testid="slot-fill">
              <PackagePlus />
              Fill from selection
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-52">{selected && <FillItems slot={slot} node={selected} onFill={onFill} />}</DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem
            data-testid="slot-rename"
            onClick={() => {
              renameNext.current = true;
              setRenaming(true);
            }}
          >
            <Pencil />
            Rename
          </DropdownMenuItem>
          {fill !== null && (
            <DropdownMenuItem data-testid="slot-clear" onClick={() => store.dispatch({ type: "slot/clear", name })}>
              <Eraser />
              Clear
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" data-testid="slot-remove" onClick={() => store.dispatch({ type: "slot/remove", name })}>
            <Trash />
            Remove slot
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** The selected node's assets and sheets, any of which can fill the slot. */
function FillItems({ slot, node, onFill }: { slot: Slot; node: ArtNode<ArtCard>; onFill: (fills: ReadonlyArray<Fill>) => void }) {
  const names = useExportedNames(node.data.source);
  if (names.status !== "built" || names.names.length === 0) { return <NamesNote names={names} />; }
  return names.names.map((asset) => {
    const holds = slot.fill?.node === node.id && slot.fill.asset === asset;
    return (
      <DropdownMenuItem key={asset} data-testid="fill-asset-item" data-asset={asset} disabled={holds} onClick={() => onFill([{ name: slot.name, node: node.id, asset }])}>
        <span className="min-w-0 truncate font-mono text-xs">{asset}</span>
        {holds && <DropdownMenuShortcut className="tracking-normal">In slot</DropdownMenuShortcut>}
      </DropdownMenuItem>
    );
  });
}

/** The slot's name as a field. Enter or leaving it renames the slot; Escape, or leaving it with a name it cannot have, keeps the name. */
function RenameField({ doc, slot, field, onDone }: { doc: ViewDoc; slot: Slot; field: RefObject<HTMLInputElement | null>; onDone: () => void }) {
  const { store } = getBoard();
  const [typed, setTyped] = useState<string>(slot.name);
  // Leaving the field after Enter or Escape ends nothing more.
  const ended = useRef(false);
  const check = checkSlotName(doc, typed, slot);

  function end(rename: boolean) {
    if (ended.current) { return; }
    ended.current = true;
    if (rename && check.ok) { store.dispatch({ type: "slot/rename", name: slot.name, to: check.name }); }
    onDone();
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <InputGroup className="h-7 border-border dark:bg-transparent">
        <InputGroupInput
          ref={field}
          value={typed}
          aria-label={`New name for ${slot.name}`}
          aria-invalid={!check.ok && check.why !== null}
          data-testid="slot-rename-field"
          spellCheck={false}
          autoComplete="off"
          className="px-2 font-mono text-xs md:text-xs"
          onChange={(event) => setTyped(event.target.value)}
          onBlur={() => end(check.ok)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && check.ok) { end(true); }
            if (event.key === "Escape") { end(false); }
          }}
        />
      </InputGroup>
      {!check.ok && check.why !== null && <span className="text-[11px] text-destructive">{check.why}</span>}
    </div>
  );
}
