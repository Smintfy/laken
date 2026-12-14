"use client";

import { CircleAlert, KeyRound, X } from "lucide-react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

const SETUP_HINT = /ANTHROPIC_API_KEY/;

/** A missing API key is a setup step, not a failure, so it reads as one. */
export function ChatError({ text, onDismiss }: { text: string; onDismiss: () => void }) {
  const setup = SETUP_HINT.test(text);

  return (
    <Alert variant={setup ? "default" : "destructive"} data-testid="chat-error">
      {setup ? <KeyRound /> : <CircleAlert />}
      <AlertTitle>{setup ? "Connect Claude to start drawing" : "Claude ran into a problem"}</AlertTitle>
      <AlertDescription className="[overflow-wrap:anywhere]">{text}</AlertDescription>
      <AlertAction>
        <Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={onDismiss}>
          <X />
        </Button>
      </AlertAction>
    </Alert>
  );
}
