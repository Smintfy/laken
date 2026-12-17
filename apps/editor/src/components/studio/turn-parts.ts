import type { StudioUIMessage } from "../../lib/agent/tools.ts";

export type Part = StudioUIMessage["parts"][number];
export type Block = { kind: "text"; key: number; text: string } | { kind: "trace"; key: number; parts: Array<Part> };

export function blocks(parts: ReadonlyArray<Part>): Array<Block> {
  const out: Array<Block> = [];
  parts.forEach((part, index) => {
    const last = out.at(-1);
    if (part.type === "text") {
      if (last?.kind === "text") { last.text += part.text; }
      else if (part.text.trim() !== "") { out.push({ kind: "text", key: index, text: part.text }); }
      return;
    }
    if (last?.kind === "trace") { last.parts.push(part); }
    else { out.push({ kind: "trace", key: index, parts: [part] }); }
  });
  return out;
}

export type FoldedSteps = {
  steps: Array<Part>;
  stepCount: number;
  reply: Array<Part>;
};

const isStep = (part: Part) =>
  part.type.startsWith("tool-") || part.type === "dynamic-tool" || (part.type === "reasoning" && (part.state === "streaming" || part.text.trim() !== ""));

export function foldSteps(parts: ReadonlyArray<Part>): FoldedSteps {
  const split = parts.findLastIndex((part) => part.type !== "text") + 1;
  const steps = parts.slice(0, split);
  return { steps, stepCount: steps.filter(isStep).length, reply: parts.slice(split) };
}

export type RefusedCall = { toolName: string; errorText: string };

type LoosePart = { type: string; state?: string; toolName?: string; errorText?: string };

export function refusedCall(part: LoosePart): RefusedCall | undefined {
  if (part.state !== "output-error" || part.errorText === undefined) { return undefined; }
  const toolName = part.type === "dynamic-tool" ? part.toolName : part.type.startsWith("tool-") ? part.type.slice("tool-".length) : undefined;
  return toolName === undefined ? undefined : { toolName, errorText: part.errorText };
}
