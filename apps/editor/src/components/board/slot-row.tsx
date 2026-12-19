"use client";

import { useRef, useState } from "react";
import type { Ref } from "react";

import { Crosshair, Ellipsis, Eraser, Loader, PackagePlus, Pencil, Play, Stop, Trash, Upload } from "@laken/ui/components/icons";
import { Hint } from "@/components/editor/hint";
import { Button } from "@laken/ui/components/ui/button";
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
} from "@laken/ui/components/ui/dropdown-menu";
import { InputGroup, InputGroupInput } from "@laken/ui/components/ui/input-group";
import type { CardForm, ViewDoc } from "@/lib/board/delta";
import type { ArtNode, NodeId, Slot, SlotKind, SlotName, SoundNode, TakeFields } from "@/lib/board/doc";
import { fillTarget, slotHeld } from "@/lib/board/slots";
import { NamesNote, soundNotReady, useExportedNames } from "./add-to-assets";
import { PaintingDots } from "./painting-dots";
import { SlotThumb, SoundThumb } from "./slot-thumb";
import { SLOT_MARK, checkSlotName, slotFill } from "./slot-view";
import type { Fill } from "./slot-view";
import { cardPlayback } from "./sound-playback";
import type { CardPlayback } from "./sound-playback";
import { useSoundPlayer } from "./sound-player";
import { getBoard } from "./use-board";
import { useRenameFromMenu } from "./use-rename-from-menu";

/** A node selected on the board that can fill a slot. */
export type Filler = ArtNode<CardForm> | SoundNode<CardForm>;

type SlotRowProps = {
  doc: ViewDoc;
  slot: Slot<TakeFields>;
  working: (id: NodeId) => boolean;
  selected: Filler | null;
  canExport: boolean;
  onExport: () => void;
  onFill: (fills: ReadonlyArray<Fill>) => void;
};

const ACTIONS =
  "flex w-0 shrink-0 overflow-hidden focus-within:overflow-visible group-hover/slot:w-auto group-focus-within/slot:w-auto group-has-[[data-popup-open]]/slot:w-auto [@media(hover:none)]:w-auto";
const MARK = "flex shrink-0 items-center text-muted-foreground group-hover/slot:hidden group-focus-within/slot:hidden group-has-[[data-popup-open]]/slot:hidden [@media(hover:none)]:hidden";

const PLAY_LABEL: Record<CardPlayback["status"], string> = { idle: "Play", loading: "Loading", playing: "Stop", failed: "Play" };
const PLAY_ICON = { idle: Play, loading: Loader, playing: Stop, failed: Play } as const;

export function SlotRow({ doc, slot, working, selected, canExport, onExport, onFill }: SlotRowProps) {
  const { store } = getBoard();
  const player = useSoundPlayer();
  const [renaming, setRenaming] = useState(false);
  const renameFromMenu = useRenameFromMenu();
  const { name, kind, fill } = slot;
  const held = fill && slotHeld(doc, fill);
  const node = held?.node ?? null;
  const take = held?.kind === "sound" ? held.take : null;
  const playback = fill !== null && take !== null ? cardPlayback(player.state, fill.node, take.id) : ({ status: "idle" } as const);
  const play = () => { if (fill !== null && take !== null) { player.toggle(fill.node, take.id); } };
  const playLabel = playback.status === "failed" ? playback.error : `${PLAY_LABEL[playback.status]} ${name}`;
  const PlayIcon = PLAY_ICON[playback.status];
  const thumb = kind === "art" ? <SlotThumb art={held?.kind === "art" ? held : null} asset={fill?.kind === "art" ? fill.asset : null} /> : <SoundThumb take={take} playback={playback} />;
  const fillable = selected !== null && fillTarget(doc, name, selected.kind) === slot;
  const { status, from } = slotFill(doc, slot, working);
  const mark = SLOT_MARK[status];
  const label = (
    <>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {mark !== null && (
        <span className={MARK} data-testid="slot-mark">
          {status === "painting" || status === "working" ? (
            <>
              <PaintingDots />
              <span className="sr-only">{mark}</span>
            </>
          ) : (
            mark
          )}
        </span>
      )}
    </>
  );

  return (
    <div data-testid="slot-row" data-slot={name} data-kind={kind} className="group/slot flex items-center hover:bg-accent">
      {renaming ? (
        <div className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1">
          {thumb}
          <SlotNameField
            ref={renameFromMenu.field}
            doc={doc}
            kind={kind}
            self={slot}
            label={`New name for ${name}`}
            testid="slot-rename-field"
            onName={(to) => store.dispatch({ type: "slot/rename", name, kind, to })}
            onClose={() => setRenaming(false)}
          />
        </div>
      ) : kind === "sound" ? (
        <div className="flex min-w-0 flex-1 items-center gap-2 py-1 pl-2">
          <button
            type="button"
            className="group/thumb shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
            aria-label={playLabel}
            title={playLabel}
            data-testid="slot-play-thumb"
            data-playback={playback.status}
            disabled={take === null}
            onClick={play}
          >
            {thumb}
          </button>
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-2 self-stretch pr-2 text-left outline-none focus-visible:bg-accent disabled:cursor-default"
            disabled={node === null}
            title={from ?? undefined}
            onClick={() => node && store.show([node.id])}
          >
            {label}
          </button>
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
          {label}
        </button>
      )}
      <div className={ACTIONS}>
        {kind === "sound" && (
          <Hint
            label={playLabel}
            side="left"
            render={
              <Button
                variant="ghost"
                size="icon"
                aria-label={playLabel}
                data-testid="slot-play"
                data-playback={playback.status}
                className={playback.status === "failed" ? "text-destructive" : "text-muted-foreground"}
                disabled={take === null}
                onClick={play}
              />
            }
          >
            <PlayIcon />
          </Hint>
        )}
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
        <DropdownMenu {...renameFromMenu.menu}>
          <DropdownMenuTrigger aria-label={`More for ${name}`} data-testid="slot-more" render={<Button variant="ghost" size="icon" className="text-muted-foreground" />}>
            <Ellipsis />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52" finalFocus={renameFromMenu.finalFocus}>
            <DropdownMenuItem disabled={node === null} onClick={() => node && store.show([node.id])}>
              <Crosshair />
              Show on board
            </DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger disabled={!fillable} data-testid="slot-fill">
                <PackagePlus />
                Fill from selection
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-52">{selected && fillable && <FillItems slot={slot} node={selected} working={working(selected.id)} onFill={onFill} />}</DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuItem
              data-testid="slot-rename"
              onClick={() => {
                renameFromMenu.askToRename();
                setRenaming(true);
              }}
            >
              <Pencil />
              Rename
            </DropdownMenuItem>
            {fill !== null && (
              <DropdownMenuItem data-testid="slot-clear" onClick={() => store.dispatch({ type: "slot/clear", name, kind })}>
                <Eraser />
                Clear
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" data-testid="slot-remove" onClick={() => store.dispatch({ type: "slot/remove", name, kind })}>
              <Trash />
              Remove slot
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

function FillItems({ slot, node, working, onFill }: { slot: Slot<TakeFields>; node: Filler; working: boolean; onFill: (fills: ReadonlyArray<Fill>) => void }) {
  return node.kind === "art" ? <FillArtItems slot={slot} node={node} onFill={onFill} /> : <FillSoundItem slot={slot} node={node} working={working} onFill={onFill} />;
}

function FillSoundItem({ slot, node, working, onFill }: { slot: Slot<TakeFields>; node: SoundNode<CardForm>; working: boolean; onFill: (fills: ReadonlyArray<Fill>) => void }) {
  const holds = slot.fill?.node === node.id;
  const why = soundNotReady(node, working);
  return (
    <DropdownMenuItem data-testid="fill-sound-item" disabled={holds || why !== null} onClick={() => onFill([{ name: slot.name, node: node.id }])}>
      <span className="min-w-0 truncate">{node.data.title}</span>
      <DropdownMenuShortcut className="tracking-normal">{holds ? "In slot" : (why ?? ".wav")}</DropdownMenuShortcut>
    </DropdownMenuItem>
  );
}

function FillArtItems({ slot, node, onFill }: { slot: Slot<TakeFields>; node: ArtNode<CardForm>; onFill: (fills: ReadonlyArray<Fill>) => void }) {
  const names = useExportedNames(node.data.source);
  if (names.status !== "built" || names.names.length === 0) { return <NamesNote names={names} />; }
  return names.names.map((asset) => {
    const holds = slot.fill?.node === node.id && slot.fill.kind === "art" && slot.fill.asset === asset;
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
  kind: SlotKind;
  self?: Slot<TakeFields>;
  label: string;
  testid: string;
  autoFocus?: boolean;
  keepOpen?: boolean;
  onName: (name: SlotName) => void;
  onClose: () => void;
};

export function SlotNameField({ ref, doc, kind, self, label, testid, autoFocus, keepOpen, onName, onClose }: SlotNameFieldProps) {
  const [typed, setTyped] = useState<string>(self?.name ?? "");
  const closed = useRef(false);
  const check = checkSlotName(doc, typed, kind, self);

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
