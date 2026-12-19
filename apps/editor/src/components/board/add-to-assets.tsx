"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { messageOf } from "@laken/engine/core/errors";

import { Download, PackagePlus } from "@laken/ui/components/icons";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@laken/ui/components/ui/alert-dialog";
import { Hint } from "@/components/editor/hint";
import { Button } from "@laken/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@laken/ui/components/ui/dropdown-menu";
import { Spinner } from "@laken/ui/components/ui/spinner";
import type { CardForm } from "@/lib/board/delta";
import type { ArtNode, SoundNode } from "@/lib/board/doc";
import { exportedNames } from "@/lib/board/slot-files";
import { soundSlotName } from "@/lib/board/slots";
import { download } from "../download";
import { ADD_LABEL, addChoices, fillOf, nameList, replaceQuestion, soundChoice } from "./slot-view";
import type { Fill } from "./slot-view";
import { getBoard, useBoardSnapshot, useRuns } from "./use-board";

export type ExportedNames = { status: "building" } | { status: "failed" } | { status: "built"; names: Array<string> };

export function useExportedNames(source: string): ExportedNames {
  const [built, setBuilt] = useState<{ source: string; names: Array<string> | null } | null>(null);
  useEffect(() => {
    let current = true;
    void getBoard().client.build(source).then((build) => {
      if (current) { setBuilt({ source, names: build.status === "loaded" ? exportedNames(build) : null }); }
    });
    return () => {
      current = false;
    };
  }, [source]);
  if (built?.source !== source) { return { status: "building" }; }
  return built.names === null ? { status: "failed" } : { status: "built", names: built.names };
}

const NO_NAMES: Record<ExportedNames["status"], string> = { building: "Building its art", failed: "Its art does not build", built: "Its art has no assets yet" };

export function NamesNote({ names }: { names: ExportedNames }) {
  return (
    <div className="flex items-center gap-2 px-2 py-1 text-muted-foreground">
      {names.status === "building" && <Spinner />}
      {NO_NAMES[names.status]}
    </div>
  );
}

type Asking = { fills: ReadonlyArray<Fill>; title: string; text: string; open: boolean };

// Render `dialog` outside any menu: a menu's content unmounts as it closes.
export function useFillSlots(filled?: (fills: ReadonlyArray<Fill>) => void): { fill: (fills: ReadonlyArray<Fill>) => void; dialog: ReactNode } {
  const [asking, setAsking] = useState<Asking | null>(null);

  function put(fills: ReadonlyArray<Fill>) {
    try {
      getBoard().store.fillSlots(fills);
      filled?.(fills);
    } catch (error) {
      toast.error(`Could not add to Assets: ${messageOf(error)}`);
    }
  }

  function fill(fills: ReadonlyArray<Fill>) {
    const question = replaceQuestion(getBoard().store.getSnapshot().doc, fills);
    if (question === null) { put(fills); }
    else { setAsking({ fills, ...question, open: true }); }
  }

  const close = () => setAsking((a) => a && { ...a, open: false });
  const dialog = (
    <AlertDialog
      open={asking?.open ?? false}
      onOpenChange={(open) => {
        if (!open) { close(); }
      }}
      onOpenChangeComplete={(open) => {
        if (!open) { setAsking(null); }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{asking?.title}</AlertDialogTitle>
          <AlertDialogDescription>{asking?.text}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            data-testid="replace-confirm"
            onClick={() => {
              if (asking) { put(asking.fills); }
              close();
            }}
          >
            Replace
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { fill, dialog };
}

function sayAdded(fills: ReadonlyArray<Fill>) {
  toast.success(`Added ${nameList(fills.map((f) => f.name))} to Assets`);
}

export function AddToAssets({ node }: { node: ArtNode<CardForm> | SoundNode<CardForm> }) {
  const { fill, dialog } = useFillSlots(sayAdded);
  return (
    <>
      <DropdownMenu>
        <Hint label="Add to Assets" side="top" render={<DropdownMenuTrigger data-testid="node-add-assets" render={<Button variant="ghost" size="icon" className="text-muted-foreground" aria-label="Add to Assets" />} />}>
          <PackagePlus />
        </Hint>
        <DropdownMenuContent align="start" className="w-60">
          {node.kind === "art" ? <AddItems node={node} onAdd={fill} /> : <AddSoundItem node={node} onAdd={fill} />}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog}
    </>
  );
}

/** Why a sound cannot fill a slot yet, in a menu's few words, or null. */
export function soundNotReady(node: SoundNode<CardForm>, working: boolean): string | null {
  if (working) { return "Still working"; }
  return node.data.take === null ? "No sound yet" : null;
}

function AddSoundItem({ node, onAdd }: { node: SoundNode<CardForm>; onAdd: (fills: ReadonlyArray<Fill>) => void }) {
  const { doc } = useBoardSnapshot();
  const runs = useRuns();
  const { slot, does } = soundChoice(doc, node);
  const why = soundNotReady(node, runs.get(node.id)?.state.status === "working");
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>Add to Assets</DropdownMenuLabel>
      <DropdownMenuItem data-testid="add-asset-item" data-asset={slot} disabled={why !== null || does === "added"} onClick={() => onAdd([{ name: slot, node: node.id }])}>
        <span className="min-w-0 truncate">{slot}.wav</span>
        <DropdownMenuShortcut className="tracking-normal">{why ?? ADD_LABEL[does]}</DropdownMenuShortcut>
      </DropdownMenuItem>
    </DropdownMenuGroup>
  );
}

/** Saves a sound's WAV from the browser, named as Add to Assets names it. */
export async function saveWav(take: string, title: string): Promise<void> {
  try {
    const { wav } = await getBoard().store.soundOf(take);
    download(new Blob([new Uint8Array(wav)], { type: "audio/wav" }), `${soundSlotName(title)}.wav`);
  } catch (error) {
    toast.error(`Could not save the sound: ${messageOf(error)}`);
  }
}

export function DownloadSound({ node }: { node: SoundNode<CardForm> }) {
  const { take, title } = node.data;
  return (
    <Hint
      label="Save .wav"
      side="top"
      render={<Button variant="ghost" size="icon" className="text-muted-foreground" aria-label="Save .wav" data-testid="node-save-wav" disabled={take === null} onClick={() => take && void saveWav(take.id, title)} />}
    >
      <Download />
    </Hint>
  );
}

function AddItems({ node, onAdd }: { node: ArtNode<CardForm>; onAdd: (fills: ReadonlyArray<Fill>) => void }) {
  const { doc } = useBoardSnapshot();
  const names = useExportedNames(node.data.source);
  if (names.status !== "built" || names.names.length === 0) { return <NamesNote names={names} />; }
  const choices = addChoices(doc, node.id, names.names);
  const fills = choices.flatMap((c) => fillOf(c, node.id) ?? []);
  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel>Add to Assets</DropdownMenuLabel>
        {choices.map((choice) => {
          const one = fillOf(choice, node.id);
          return (
            <DropdownMenuItem key={choice.asset} data-testid="add-asset-item" data-asset={choice.asset} disabled={one === null} onClick={() => one && onAdd([one])}>
              <span className="min-w-0 truncate">{choice.asset}</span>
              <DropdownMenuShortcut className="tracking-normal">{ADD_LABEL[choice.does]}</DropdownMenuShortcut>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuGroup>
      {fills.length >= 2 && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem data-testid="add-asset-all" onClick={() => onAdd(fills)}>
            Add all
            <DropdownMenuShortcut className="tracking-normal">{fills.length}</DropdownMenuShortcut>
          </DropdownMenuItem>
        </>
      )}
    </>
  );
}
