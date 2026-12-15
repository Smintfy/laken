"use client";

import { useChat } from "@ai-sdk/react";

import { useBoardSnapshot, useRuns } from "@/components/board/use-board";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { Spinner } from "@/components/ui/spinner";
import { promptModel } from "@/lib/agent/messages";
import { MODELS } from "@/lib/agent/models";
import type { StudioUIMessage } from "@/lib/agent/tools";
import type { NodeId } from "@/lib/board/doc";
import type { Run } from "@/lib/board/runs";
import { cn } from "@/lib/utils";
import { ChatMessage } from "./chat-message";

type MessagesProps = {
  messages: ReadonlyArray<StudioUIMessage>;
  /** Claude has the prompt and has not answered yet. */
  reading: boolean;
  /** Claude is still at work on the last assistant message. */
  working: boolean;
  className?: string;
};

function Messages({ messages, reading, working, className }: MessagesProps) {
  const last = messages.findLastIndex((message) => message.role === "assistant");
  return (
    // Stays at the prompt, also while Claude streams: following the end would scroll the prompt and the steps line away.
    <MessageScrollerProvider defaultScrollPosition="start">
      <MessageScroller data-testid="node-history">
        <MessageScrollerViewport className={className}>
          <MessageScrollerContent>
            {messages.map((message, index) => (
              <MessageScrollerItem key={message.id} messageId={message.id} scrollAnchor={message.role === "user"}>
                <ChatMessage message={message} working={working && index === last} />
              </MessageScrollerItem>
            ))}
            {reading && (
              <MessageScrollerItem messageId="pending">
                <span className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Spinner />
                  {MODELS[promptModel(messages)].label} is reading…
                </span>
              </MessageScrollerItem>
            )}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton />
      </MessageScroller>
    </MessageScrollerProvider>
  );
}

function LiveTurn({ run, className }: { run: Run; className?: string }) {
  const { messages, status } = useChat({ chat: run.chat });
  return (
    <Messages
      messages={messages.slice(run.turnStart)}
      reading={status === "submitted"}
      working={run.state.status === "working"}
      className={className}
    />
  );
}

/** The turn that made a node: its prompt and Claude's reply, live while Claude works on it. `className` sizes and pads the history's box. */
export function NodeHistory({ id, className }: { id: NodeId; className?: string }) {
  const run = useRuns().get(id);
  const node = useBoardSnapshot().doc.nodes[id];
  const turn = node?.kind === "art" ? node.data.turn : [];

  if (run) { return <LiveTurn run={run} className={className} />; }
  if (turn.length === 0) {
    return (
      <p className={cn("text-sm text-muted-foreground", className)} data-testid="history-empty">
        No history. A prompt makes a new node from this one.
      </p>
    );
  }
  return <Messages messages={turn} reading={false} working={false} className={className} />;
}
