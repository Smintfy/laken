import { newNodeId } from "./doc.ts";
import type { BoardDoc, Form, NodeId, SoundNode, TalkingKind } from "./doc.ts";

export const PROMPT_KINDS = ["art", "sound"] as const satisfies ReadonlyArray<TalkingKind>;
export type PromptKind = (typeof PROMPT_KINDS)[number];

/**
 * What a prompt makes. Art from art, a component or a palette, or with art or a palette brought in or
 * reference images attached. A sound from a sound, filling it in place when it is blank. A new piece,
 * from nothing or a style, is what `kind` says, or undecided: art nodes whose model may turn them into
 * sounds.
 */
export type PromptPlan =
  | { made: "art"; undecided: boolean }
  | { made: "sound"; fill: NodeId | null };

export interface PromptAsk {
  kind?: PromptKind;
  attached?: ReadonlyArray<NodeId>;
  references?: number;
}

const article = (kind: string) => (kind === "art" ? "an art node" : `a ${kind}`);

/** The plan for a prompt sent from `from`, or why it cannot be sent. `blank` reads a sound as blank in the doc's form. */
export function planPrompt<F extends Form>(doc: BoardDoc<F>, from: NodeId | null, { kind, attached = [], references = 0 }: PromptAsk, blank: (node: SoundNode<F>) => boolean): PromptPlan | { problem: string } {
  const parent = from === null ? undefined : doc.nodes[from];
  const brings = attached.flatMap((id) => doc.nodes[id]?.kind ?? []);
  const forSound = (made: PromptPlan): PromptPlan | { problem: string } => {
    if (references > 0) { return { problem: "a prompt for a sound takes no reference images" }; }
    return made;
  };
  switch (parent?.kind) {
    case "sound":
      if (kind === "art") { return { problem: `a prompt from ${article("sound")} makes a sound, not art` }; }
      return forSound({ made: "sound", fill: blank(parent) ? parent.id : null });
    case "art":
    case "palette":
      if (kind === "sound") { return { problem: `a prompt from ${article(parent.kind)} makes art. Send a prompt for a sound from a sound, a style or nothing` }; }
      return { made: "art", undecided: false };
    case "style":
    case undefined:
      if (kind === "sound") { return forSound({ made: "sound", fill: null }); }
      return { made: "art", undecided: kind === undefined && references === 0 && brings.every((k) => k === "style") };
  }
}

/** The ids of a prompt's nodes, as the tab names them and the host checks them: a blank sound it fills takes the first. */
export function promptIds(plan: PromptPlan, variations: number, fresh: () => NodeId = newNodeId): Array<NodeId> {
  const filled = plan.made === "sound" ? plan.fill : null;
  return filled === null ? Array.from({ length: variations }, fresh) : [filled, ...Array.from({ length: variations - 1 }, fresh)];
}
