// How an assistant message is laid out: Claude's working (reasoning, tool calls and the text between
// them) apart from the answer it ends on. Plain functions over message parts, so tests can load them.
import type { StudioUIMessage } from "../../lib/agent/tools.ts";

export type Part = StudioUIMessage["parts"][number];
export type Block = { kind: "text"; key: number; text: string } | { kind: "trace"; key: number; parts: Array<Part> };

/** Text parts stand alone; each run of reasoning and tool parts between them is one Trace. */
export function blocks(parts: ReadonlyArray<Part>): Array<Block> {
  const out: Array<Block> = [];
  parts.forEach((part, index) => {
    if (part.type === "text") {
      if (part.text.trim() !== "") { out.push({ kind: "text", key: index, text: part.text }); }
      return;
    }
    const last = out.at(-1);
    if (last?.kind === "trace") { last.parts.push(part); }
    else { out.push({ kind: "trace", key: index, parts: [part] }); }
  });
  return out;
}

export type FoldedSteps = {
  /** Everything up to and including the last part that is not text. */
  steps: Array<Part>;
  /** Tool calls, and reasoning that is streaming or has something to show. */
  stepCount: number;
  /** The text parts the message ends on: Claude's answer. */
  reply: Array<Part>;
};

const isStep = (part: Part) =>
  part.type.startsWith("tool-") || (part.type === "reasoning" && (part.state === "streaming" || part.text.trim() !== ""));

/** Splits a message after its last part that is not text. */
export function foldSteps(parts: ReadonlyArray<Part>): FoldedSteps {
  const split = parts.findLastIndex((part) => part.type !== "text") + 1;
  const steps = parts.slice(0, split);
  return { steps, stepCount: steps.filter(isStep).length, reply: parts.slice(split) };
}
