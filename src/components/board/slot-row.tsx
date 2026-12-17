"use client";

import { useRef, useState } from "react";
import type { Ref } from "react";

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
import type { ArtNode, NodeId, Slot, SlotName } from "@/lib/board/doc";
import { slotArt } from "@/lib/board/slots";
import { NamesNote, useExportedNames } from "./add-to-assets";
import { PaintingDots } from "./painting-dots";
import { SlotThumb } from "./slot-thumb";
import { SLOT_MARK, checkSlotName, slotFill } from "./slot-view";
import type { Fill } from "./slot-view";
import { getBoard } from "./use-board";

type SlotRowProps = {
  doc: ViewDoc;
  slot: Slot;
  painting: (id: NodeId) => boolean;
  selected: ArtNode<ArtCard> | null;
  canExport: boolean;
  onExport: () => void;
  onFill: (fills: ReadonlyArray<Fill>) => void;
};

const ACTIONS =
  "flex w-0 shrink-0 overflow-hidden focus-within:overflow-visible group-hover/slot:w-auto group-focus-within/slot:w-auto group-has-[[data-popup-open]]/slot:w-auto [@media(hover:none)]:w-auto";
const MARK = "flex shrink-0 items-center text-muted-foreground group-hover/slot:hidden group-focus-within/slot:hidden group-has-[[data-popup-open]]/slot:hidden [@media(hover:none)]:hidden";

export function SlotRow({ doc, slot, painting, selected, canExport, onExport, onFill }: SlotRowProps) {
  const { store } = getBoard();
  const [renaming, setRenaming] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const renameNext = useRef(false);
  const { name, fill } = slot;
  const art = fill && slotArt(doc, fill);
  const node = art?.node ?? null;
  const thumb = <SlotThumb art={art} asset={fill?.asset ?? null} />;
  const { status, from } = slotFill(doc, slot, painting);
  const mark = SLOT_MARK[status];

  return (
    <div data-testid="slot-row" data-slot={name} className="group/slot flex items-center hover:bg-accent">
      {renaming ? (
        <div className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1">
          {thumb}
          <SlotNameField
            ref={field}
            doc={doc}
            self={slot}
            label={`New name for ${name}`}
            testid="slot-rename-field"
            onName={(to) => store.dispatch({ type: "slot/rename", name, to })}
            onClose={() => setRenaming(false)}
          />
        </div>
      ) : (
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1 text-left outline-none focus-visible:bg-accent disabled:cursor-default"
          disabled={node === null}
          title={from ?? undefined}
          onClick={() => node && store.show([node.id])}
        >
          {thumb}
          <span className="min-w-0 flex-1 truncate">{name}</span>
          {mark !== null && (
            <span className={MARK} data-testid="slot-mark">
              {status === "painting" ? (
                <>
                  <PaintingDots />
                  <span className="sr-only">{mark}</span>
                </>
              ) : (
                mark
              )}
            </span>
          )}
        </button>
      )}
      <div className={ACTIONS}>
        <Hint
          label={`Export ${name}`}
          side="left"
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Export ${name}`}
              data-testid="slot-export"
              className="text-muted-foreground"
              disabled={!canExport || fill === null}
              onClick={onExport}
            />
          }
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
          <DropdownMenuTrigger aria-label={`More for ${name}`} data-testid="slot-more" render={<Button variant="ghost" size="icon" className="text-muted-foreground" />}>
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
    </div>
  );
}

function FillItems({ slot, node, onFill }: { slot: Slot; node: ArtNode<ArtCard>; onFill: (fills: ReadonlyArray<Fill>) => void }) {
  const names = useExportedNames(node.data.source);
  if (names.status !== "built" || names.names.length === 0) { return <NamesNote names={names} />; }
  return names.names.map((asset) => {
    const holds = slot.fill?.node === node.id && slot.fill.asset === asset;
    return (
      <DropdownMenuItem key={asset} data-testid="fill-asset-item" data-asset={asset} disabled={holds} onClick={() => onFill([{ name: slot.name, node: node.id, asset }])}>
        <span className="min-w-0 truncate">{asset}</span>
        {holds && <DropdownMenuShortcut className="tracking-normal">In slot</DropdownMenuShortcut>}
      </DropdownMenuItem>
    );
  });
}

type SlotNameFieldProps = {
  ref?: Ref<HTMLInputElement>;
  doc: ViewDoc;
  self?: Slot;
  label: string;
  testid: string;
  autoFocus?: boolean;
  keepOpen?: boolean;
  onName: (name: SlotName) => void;
  onClose: () => void;
};

export function SlotNameField({ ref, doc, self, label, testid, autoFocus, keepOpen, onName, onClose }: SlotNameFieldProps) {
  const [typed, setTyped] = useState<string>(self?.name ?? "");
  const closed = useRef(false);
  const check = checkSlotName(doc, typed, self);

  function close(take: boolean) {
    if (closed.current) { return; }
    closed.current = true;
    if (take && check.ok) { onName(check.name); }
    onClose();
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <InputGroup>
        <InputGroupInput
          ref={ref}
          autoFocus={autoFocus}
          value={typed}
          placeholder={self ? undefined : "Slot name"}
          aria-label={label}
          aria-invalid={!check.ok && check.why !== null}
          data-testid={testid}
          spellCheck={false}
          autoComplete="off"
          className="px-2"
          onChange={(event) => setTyped(event.target.value)}
          onBlur={() => close(true)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && check.ok && keepOpen) {
              onName(check.name);
              setTyped("");
            } else if (event.key === "Enter" && check.ok) {
              close(true);
            }
            if (event.key === "Escape") { close(false); }
          }}
        />
      </InputGroup>
      {!check.ok && check.why !== null && <span className="text-destructive">{check.why}</span>}
    </div>
  );
}
