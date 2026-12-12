"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { Example } from "./examples-menu";

/** Something about to take the place of the art file. */
export type Replacement = { kind: "example"; example: Example } | { kind: "blank" };

const COPY = {
  example: (r: Extract<Replacement, { kind: "example" }>) => ({
    title: `Open ${r.example.name}?`,
    body: "The example replaces everything in art.px.js. Export what you want to keep first.",
    action: "Replace and open",
  }),
  blank: () => ({
    title: "Start a new canvas?",
    body: "This clears art.px.js and the chat. Export what you want to keep first.",
    action: "Clear and start new",
  }),
};

type ReplaceDialogProps = {
  pending: Replacement | null;
  onConfirm: (replacement: Replacement) => void;
  onCancel: () => void;
};

export function ReplaceDialog({ pending, onConfirm, onCancel }: ReplaceDialogProps) {
  const copy = pending === null ? null : pending.kind === "example" ? COPY.example(pending) : COPY.blank();
  return (
    <AlertDialog open={pending !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent data-testid="replace-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{copy?.title}</AlertDialogTitle>
          <AlertDialogDescription>{copy?.body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction data-testid="confirm-open" onClick={() => pending && onConfirm(pending)}>
            {copy?.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
