"use client";

import { CircleAlert, Key, RotateCw, X } from "@laken/ui/components/icons";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@laken/ui/components/ui/alert";
import { Button } from "@laken/ui/components/ui/button";
import { Hint } from "@/components/editor/hint";

const SETUP: ReadonlyArray<{ key: string; title: string }> = [
  { key: "ANTHROPIC_API_KEY", title: "Connect Claude to start drawing" },
  { key: "OPENROUTER_API_KEY", title: "Connect OpenRouter to start drawing" },
];

export function ChatError({ text, onRetry, onDismiss }: { text: string; onRetry: () => void; onDismiss: () => void }) {
  const setup = SETUP.find(({ key }) => text.includes(key));

  return (
    <Alert variant={setup ? "default" : "destructive"} data-testid="chat-error" className="border-0 shadow-island">
      {setup ? <Key /> : <CircleAlert />}
      <AlertTitle>{setup ? setup.title : "The model ran into a problem"}</AlertTitle>
      <AlertDescription className="[overflow-wrap:anywhere]">{text}</AlertDescription>
      <AlertAction className="flex gap-1">
        <Hint label="Retry" side="top" render={<Button variant="ghost" size="icon-sm" aria-label="Retry" data-testid="chat-retry" onClick={onRetry} />}>
          <RotateCw />
        </Hint>
        <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={onDismiss}>
          <X />
        </Button>
      </AlertAction>
    </Alert>
  );
}
