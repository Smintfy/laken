"use client";

import { MessageSquarePlus } from "lucide-react";
import { memo, type Ref, useEffect, useImperativeHandle, useLayoutEffect, useRef } from "react";

import { Hint } from "@/components/editor/hint";
import { Button } from "@/components/ui/button";
import type { StudioStore } from "@/lib/studio/store";
import { cn } from "@/lib/utils";
import { ChatComposer } from "./chat-composer";
import { ChatEmpty } from "./chat-empty";
import { ChatError } from "./chat-error";
import { ChatMessage } from "./chat-message";
import { useStudioChat } from "./use-studio-chat";

/** How close to the bottom still counts as following the conversation. */
const PIN_SLACK = 32;

export type ChatHandle = {
  /** End the conversation and clear it. */
  reset(): void;
};

/** Stays mounted while hidden, so the conversation and its running tools survive a toggle. */
export const ChatPanel = memo(function ChatPanel({ store, open, ref }: { store: StudioStore; open: boolean; ref?: Ref<ChatHandle> }) {
  const chat = useStudioChat(store);
  const { reset } = chat;
  useImperativeHandle(ref, () => ({ reset }), [reset]);
  const busy = chat.status === "submitted" || chat.status === "streaming";
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  const lastRole = chat.messages.at(-1)?.role;

  useEffect(() => {
    const scroll = scrollRef.current;
    const content = contentRef.current;
    if (scroll === null || content === null) return;
    const observer = new ResizeObserver(() => {
      if (pinnedRef.current) scroll.scrollTop = scroll.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (lastRole !== "user") return;
    pinnedRef.current = true;
    const scroll = scrollRef.current;
    if (scroll !== null) scroll.scrollTop = scroll.scrollHeight;
  }, [lastRole, chat.messages.length]);

  const empty = chat.messages.length === 0;

  return (
    <aside className={cn("flex w-[380px] shrink-0 flex-col", !open && "hidden")} data-testid="chat-panel">
      <div className="flex h-9 shrink-0 items-center justify-between pr-2 pl-4">
        <h2 className="text-[13px] font-semibold">Chat</h2>
        <Hint
          label="New chat"
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="New chat"
              disabled={empty && !busy}
              className="text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
              onClick={chat.reset}
            />
          }
        >
          <MessageSquarePlus />
        </Hint>
      </div>

      <div
        ref={scrollRef}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain"
        onScroll={(event) => {
          const el = event.currentTarget;
          pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < PIN_SLACK;
        }}
      >
        <div ref={contentRef} className="flex min-h-full flex-col">
          {empty ? (
            <ChatEmpty onPick={chat.send} disabled={busy} />
          ) : (
            <div className="flex flex-col gap-5 px-4 pt-2 pb-4" data-testid="messages">
              {chat.messages.map((message) => (
                <ChatMessage key={message.id} message={message} />
              ))}
              {chat.status === "submitted" && (
                <span className="animate-pulse text-xs text-muted-foreground">Claude is reading…</span>
              )}
            </div>
          )}
        </div>
      </div>

      {chat.error !== null && <ChatError text={chat.error} onDismiss={chat.clearError} />}
      <ChatComposer busy={busy} onSend={chat.send} onStop={() => void chat.stop()} />
    </aside>
  );
});
