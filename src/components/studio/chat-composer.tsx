"use client";

import { ArrowUp, Square } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";

type ChatComposerProps = {
  busy: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
};

export function ChatComposer({ busy, onSend, onStop }: ChatComposerProps) {
  const [text, setText] = useState("");
  const ready = text.trim() !== "" && !busy;

  function submit() {
    if (!ready) return;
    onSend(text.trim());
    setText("");
  }

  return (
    <form
      className="mx-3 mb-3 flex flex-col rounded-xl border bg-background shadow-[0_1px_2px_rgb(0_0_0/0.04)] transition-shadow focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <textarea
        value={text}
        rows={2}
        aria-label="Message Claude"
        data-testid="composer"
        placeholder="Describe what to draw or change…"
        className="field-sizing-content max-h-48 min-h-16 w-full resize-none bg-transparent px-3 pt-2.5 text-sm leading-6 outline-none placeholder:text-muted-foreground"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit();
          }
        }}
      />
      <div className="flex items-center justify-between gap-2 pr-2 pb-2 pl-3">
        <span className="truncate text-[11px] text-muted-foreground/80">Enter to send · Shift+Enter for a new line</span>
        {busy ? (
          <Button type="button" size="icon-sm" aria-label="Stop" data-testid="stop" className="rounded-full" onClick={onStop}>
            <Square className="size-3 fill-current" />
          </Button>
        ) : (
          <Button
            type="submit"
            size="icon-sm"
            aria-label="Send"
            data-testid="send"
            disabled={!ready}
            className="rounded-full bg-brand text-brand-foreground hover:bg-brand/90"
          >
            <ArrowUp />
          </Button>
        )}
      </div>
    </form>
  );
}
