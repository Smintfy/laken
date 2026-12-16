// Where an art node stands, as the board's card and an outside agent both read it: from its run in
// this tab, the record of its last run, and its turn.
import { DEFAULT_MODEL, MODELS, isModelId } from "../agent/models.ts";
import type { StudioUIMessage } from "../agent/tools.ts";
import type { ArtData } from "./doc.ts";
import type { RunState } from "./runs.ts";

/** `model` names the model that answered, as the composer's menu does. */
export type ArtStatus =
  /** `since` is when the model started, in epoch milliseconds. */
  | { kind: "working"; since: number }
  | { kind: "failed"; error: string }
  /** Stopped before the model answered. */
  | { kind: "stopped"; model: string }
  /** The tab closed or reloaded while the model worked, which cut the run off. */
  | { kind: "interrupted"; model: string }
  | { kind: "done"; model: string; reply: string }
  /** The run ended with no answer at the end of the turn, or the node was saved before Laken kept how runs end. */
  | { kind: "unfinished"; model: string }
  /** Made by hand: no prompt made it. */
  | { kind: "unprompted" };

/**
 * The model a turn was sent to, by its menu label; by the id it was stored under when Laken no
 * longer offers that model. A prompt from before Laken offered a choice went to Claude.
 */
function turnModel(turn: ReadonlyArray<StudioUIMessage>): string {
  const model = turn.findLast((m) => m.role === "user")?.metadata?.model ?? DEFAULT_MODEL;
  return isModelId(model) ? MODELS[model].label : model;
}

/** The text the model ends its turn on: the text parts after its last tool call or other step. Null when there are none. */
function finalReply(turn: ReadonlyArray<StudioUIMessage>): string | null {
  const parts = turn.findLast((m) => m.role === "assistant")?.parts ?? [];
  const reply = parts.slice(parts.findLastIndex((p) => p.type !== "text") + 1).map((p) => (p.type === "text" ? p.text : "")).join("").trim();
  return reply === "" ? null : reply;
}

/** `run` is the state of the node's run in this tab, if any. Without one, a record saying the model is still running means the run was cut off. */
export function artStatus(art: ArtData, run: RunState | undefined): ArtStatus {
  if (run) { return run.status === "working" ? { kind: "working", since: run.since } : { kind: "failed", error: run.error }; }
  const { lastRun, turn } = art;
  switch (lastRun?.outcome) {
    case "failed":
      return { kind: "failed", error: lastRun.error };
    case "stopped":
      return { kind: "stopped", model: turnModel(turn) };
    case "running":
      return { kind: "interrupted", model: turnModel(turn) };
    case "done":
    case undefined:
      break;
  }
  if (turn.length === 0) { return { kind: "unprompted" }; }
  const reply = finalReply(turn);
  const model = turnModel(turn);
  return reply === null ? { kind: "unfinished", model } : { kind: "done", model, reply };
}
