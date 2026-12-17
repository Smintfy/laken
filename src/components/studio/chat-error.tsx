"use client";

import { CircleAlert, Key, X } from "@/components/icons";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

/** The title for the route's message about each missing API key. */
const SETUP: ReadonlyArray<{ key: string; title: string }> = [
  { key: "ANTHROPIC_API_KEY", title: "Connect Claude to start drawing" },
  { key: "OPENROUTER_API_KEY", title: "Connect OpenRouter to start drawing" },
];

/** A missing API key is a setup step, not a failure, so it reads as one. */
export function ChatError({ text, onDismiss }: { text: string; onDismiss: () => void }) {
  const setup = SETUP.find(({ key }) => text.includes(key));

  return (
    <Alert variant={setup ? "default" : "destructive"} data-testid="chat-error" className="border-0 shadow-island">
      {setup ? <Key /> : <CircleAlert />}
      <AlertTitle>{setup ? setup.title : "The model ran into a problem"}</AlertTitle>
      <AlertDescription className="[overflow-wrap:anywhere]">{text}</AlertDescription>
      <AlertAction>
        <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={onDismiss}>
          <X />
        </Button>
      </AlertAction>
    </Alert>
  );
}
