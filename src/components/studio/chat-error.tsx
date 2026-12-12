"use client";

import { CircleAlert, KeyRound, X } from "lucide-react";

import { Button } from "@/components/ui/button";

const SETUP_HINT = /ANTHROPIC_API_KEY/;

/** A missing API key is a setup step, not a failure, so it reads as one. */
export function ChatError({ text, onDismiss }: { text: string; onDismiss: () => void }) {
  const setup = SETUP_HINT.test(text);

  return (
    <div
      role="alert"
      data-testid="chat-error"
      className="mx-3 mb-2 flex items-start gap-2.5 rounded-xl border bg-background p-3 pr-2 shadow-[0_1px_2px_rgb(0_0_0/0.04)]"
    >
      <span
        className={
          setup
            ? "flex size-7 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand"
            : "flex size-7 shrink-0 items-center justify-center rounded-lg bg-destructive/10 text-destructive"
        }
      >
        {setup ? <KeyRound className="size-3.5" /> : <CircleAlert className="size-3.5" />}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[13px] font-medium">{setup ? "Connect Claude to start drawing" : "Claude ran into a problem"}</span>
        <p className="text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">{text}</p>
      </div>
      <Button variant="ghost" size="icon-xs" aria-label="Dismiss" className="text-muted-foreground" onClick={onDismiss}>
        <X />
      </Button>
    </div>
  );
}
