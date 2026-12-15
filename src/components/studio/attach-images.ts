import { defineReducerMachine } from "glimse/reducer";

import { MAX_ATTACHMENTS } from "@/lib/agent/config";
import { prepareReference } from "@/lib/agent/reference";
import type { ReferenceImage } from "@/lib/agent/tools";

export const FULL = `A prompt can carry up to ${MAX_ATTACHMENTS} images.`;

/** While images are prepared, `overflow` says some were left out because the prompt had no room for them. */
export type AttachState =
  | { status: "idle" }
  | { status: "attaching"; files: ReadonlyArray<File>; overflow: boolean }
  | { status: "failed"; error: string };

export type AttachEvent =
  | { type: "attach"; files: ReadonlyArray<File>; room: number }
  | { type: "full" }
  | { type: "prepared"; error: string | null }
  | { type: "dismiss" };

/** The message the composer shows above the prompt, if any. */
export function attachError(state: AttachState): string | null {
  if (state.status === "failed") { return state.error; }
  return state.status === "attaching" && state.overflow ? FULL : null;
}

const attach = (_state: AttachState, { files, room }: Extract<AttachEvent, { type: "attach" }>): AttachState => {
  const taken = files.slice(0, Math.max(0, room));
  const overflow = taken.length < files.length;
  if (taken.length > 0) { return { status: "attaching", files: taken, overflow }; }
  return overflow ? { status: "failed", error: FULL } : { status: "idle" };
};

const full = (): AttachState => ({ status: "failed", error: FULL });

export const attachImagesMachine = defineReducerMachine<AttachState, AttachEvent, { add: (references: ReadonlyArray<ReferenceImage>) => void }>()({
  id: "attach-images",
  discriminant: "status",
  states: {
    idle: { on: { attach, full } },
    attaching: {
      on: {
        full: (state) => ({ ...state, overflow: true }),
        dismiss: (state) => ({ ...state, overflow: false }),
        prepared: (state, { error }) => {
          if (error !== null) { return { status: "failed", error }; }
          return state.overflow ? { status: "failed", error: FULL } : { status: "idle" };
        },
      },
      effect: ({ files }, send, draft) => {
        void Promise.allSettled(files.map((file) => prepareReference(file, file.name))).then((results) => {
          const failed = results.find((result) => result.status === "rejected");
          // Not dropped when the composer unmounts first, such as when a node opens: the draft outlives it.
          draft().add(results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : [])));
          send({ type: "prepared", error: failed ? (failed.reason instanceof Error ? failed.reason.message : String(failed.reason)) : null });
        });
      },
    },
    failed: {
      on: {
        attach,
        full,
        dismiss: () => ({ status: "idle" }),
      },
    },
  },
});
