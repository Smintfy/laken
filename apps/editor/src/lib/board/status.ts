import { DEFAULT_MODEL, MODELS, isModelId } from "../agent/models.ts";
import type { RetryNote, StudioUIMessage } from "../agent/tools.ts";
import type { ArtData, TalkingKind } from "./doc.ts";
import type { RunState } from "./runs.ts";

export interface TurnDigest {
  messages: number;
  model: string;
  reply: string | null;
  prompt: string | null;
}

export type ArtStatus =
  | { kind: "working"; since: number }
  | { kind: "failed"; error: string }
  | { kind: "stopped"; model: string }
  | { kind: "interrupted"; model: string }
  | { kind: "done"; model: string; reply: string }
  | { kind: "unfinished"; model: string }
  | { kind: "unprompted" };

function turnModel(turn: ReadonlyArray<StudioUIMessage>): string {
  const model = turn.findLast((m) => m.role === "user")?.metadata?.model ?? DEFAULT_MODEL;
  return isModelId(model) ? MODELS[model].label : model;
}

function finalReply(turn: ReadonlyArray<StudioUIMessage>): string | null {
  const parts = turn.findLast((m) => m.role === "assistant")?.parts ?? [];
  const reply = parts.slice(parts.findLastIndex((p) => p.type !== "text") + 1).map((p) => (p.type === "text" ? p.text : "")).join("").trim();
  return reply === "" ? null : reply;
}

export function lastPrompt(turn: ReadonlyArray<StudioUIMessage>): string | null {
  const parts = turn.findLast((m) => m.role === "user" && !m.parts.some((p) => p.type === "data-retry"))?.parts ?? [];
  const text = parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n").trim();
  return text === "" ? null : text;
}

export function turnDigest(turn: ReadonlyArray<StudioUIMessage>): TurnDigest {
  return { messages: turn.length, model: turnModel(turn), reply: finalReply(turn), prompt: lastPrompt(turn) };
}

export function artStatus(art: Pick<ArtData, "lastRun" | "turn"> | { lastRun: ArtData["lastRun"]; digest: TurnDigest }, run: RunState | undefined): ArtStatus {
  if (run) { return run.status === "working" ? { kind: "working", since: run.since } : { kind: "failed", error: run.error }; }
  const { lastRun } = art;
  const { messages, model, reply } = "digest" in art ? art.digest : turnDigest(art.turn);
  switch (lastRun?.outcome) {
    case "failed":
      return { kind: "failed", error: lastRun.error };
    case "stopped":
      return { kind: "stopped", model };
    case "running":
      return { kind: "interrupted", model };
    case "done":
    case undefined:
      break;
  }
  if (messages === 0) { return { kind: "unprompted" }; }
  return reply === null ? { kind: "unfinished", model } : { kind: "done", model, reply };
}

export function retryable(status: ArtStatus, kind: TalkingKind): { ok: true; after: RetryNote } | { ok: false; reason: string } {
  switch (status.kind) {
    case "failed":
      return { ok: true, after: { after: "failed", error: status.error } };
    case "stopped":
    case "interrupted":
      return { ok: true, after: { after: status.kind } };
    case "working":
      return { ok: false, reason: "it is still working" };
    case "done":
    case "unfinished":
      return { ok: false, reason: `its run finished; prompt from it to change its ${kind}` };
    case "unprompted":
      return { ok: false, reason: "no prompt made it, so it has no run to retry" };
  }
}
