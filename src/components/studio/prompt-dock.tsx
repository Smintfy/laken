"use client";

import { getBoard, useBoardSnapshot, useRuns } from "@/components/board/use-board";
import { activeNode } from "@/lib/board/store";
import { cn } from "@/lib/utils";
import { ChatComposer } from "./chat-composer";
import { ChatError } from "./chat-error";

/** The composer, aimed at the active node: a prompt makes a new node from it, or a new piece when there is none. */
export function PromptDock({ draft, onDraftChange, className }: { draft: string; onDraftChange: (draft: string) => void; className?: string }) {
  const { runs, store } = getBoard();
  const { doc, view } = useBoardSnapshot();
  const active = activeNode(view);
  const allRuns = useRuns();
  const run = active !== null ? allRuns.get(active) : undefined;
  const target = active !== null ? (doc.nodes[active]?.data.title ?? null) : null;

  return (
    <div className={cn("flex w-full max-w-2xl flex-col gap-2", className)} data-testid="prompt-dock">
      {run?.state.status === "failed" && active !== null && <ChatError text={run.state.error} onDismiss={() => runs.dismiss(active)} />}
      <ChatComposer
        text={draft}
        onTextChange={onDraftChange}
        target={target}
        // On the board the target is only a selection; an open node stays the target.
        onClearTarget={view.mode === "board" ? () => store.select(null) : undefined}
        busy={run?.state.status === "working"}
        onSend={(text) => void runs.prompt(text, active)}
        onStop={() => active !== null && runs.stop(active)}
      />
    </div>
  );
}
