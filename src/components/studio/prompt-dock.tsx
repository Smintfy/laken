"use client";

import type { Dispatch, SetStateAction } from "react";

import { getBoard, useBoardSnapshot, useRuns } from "@/components/board/use-board";
import { promptAttachments } from "@/lib/board/attach";
import type { ArtCard } from "@/lib/board/delta";
import type { BoardNode } from "@/lib/board/doc";
import { promptPage } from "@/lib/board/pages";
import { activeNode } from "@/lib/board/view";
import { cn } from "@/lib/utils";
import { ChatComposer } from "./chat-composer";
import type { PromptDraft } from "./chat-composer";
import { ChatError } from "./chat-error";
import { useModelCatalog } from "./use-models";

type PromptDockProps = { draft: PromptDraft; onDraftChange: Dispatch<SetStateAction<PromptDraft>>; className?: string };

const shown = (node: BoardNode<ArtCard>) => ({
  title: node.data.title,
  kind: node.kind === "art" && node.data.component ? ("component" as const) : node.kind,
  png: node.kind === "art" ? (node.data.preview?.png ?? null) : null,
});

/**
 * The composer, aimed at the active node: a prompt makes a new node from it, or a new piece when
 * there is none. Several selected nodes hold it.
 */
export function PromptDock({ draft, onDraftChange, className }: PromptDockProps) {
  const { runs, store } = getBoard();
  const snapshot = useBoardSnapshot();
  const { doc, view } = snapshot;
  const active = activeNode(view);
  const allRuns = useRuns();
  const models = useModelCatalog();
  const run = active !== null ? allRuns.get(active) : undefined;
  const node = active !== null ? doc.nodes[active] : undefined;
  const held = view.mode === "board" && view.selected.length > 1;
  const target = held ? { kind: "selection" as const, count: view.selected.length } : node ? shown(node) : null;
  const attached = promptAttachments(doc, active, draft.attached, promptPage(snapshot, active)).map((n) => ({ id: n.id, ...shown(n) }));

  return (
    <div className={cn("flex w-full max-w-160 flex-col gap-2", className)} data-testid="prompt-dock">
      {run?.state.status === "failed" && active !== null && <ChatError text={run.state.error} onDismiss={() => runs.dismiss(active)} />}
      <ChatComposer
        draft={draft}
        onDraftChange={onDraftChange}
        target={target}
        attached={attached}
        // On the board the target is only a selection; an open node stays the target.
        onClearTarget={view.mode === "board" ? () => store.select([]) : undefined}
        models={models}
        busy={run?.state.status === "working"}
        onSend={(prompt) => void runs.prompt(active, prompt)}
        onStop={() => active !== null && runs.stop(active)}
      />
    </div>
  );
}
