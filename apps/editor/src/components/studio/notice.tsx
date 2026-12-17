"use client";

import { CircleAlert, Info, X } from "@laken/ui/components/icons";
import { Alert, AlertAction, AlertDescription } from "@laken/ui/components/ui/alert";
import { Button } from "@laken/ui/components/ui/button";
import { cn } from "@laken/ui/lib/utils";

export type NoticeValue = { tone: "error" | "info"; text: string };

export function Notice({ notice, onDismiss, className }: { notice: NoticeValue; onDismiss: () => void; className?: string }) {
  const error = notice.tone === "error";
  return (
    <Alert
      variant={error ? "destructive" : "default"}
      role={error ? "alert" : "status"}
      data-testid="notice"
      className={cn("pointer-events-auto w-sm max-w-full border-0 shadow-island", className)}
    >
      {error ? <CircleAlert /> : <Info />}
      <AlertDescription>{notice.text}</AlertDescription>
      <AlertAction>
        <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={onDismiss}>
          <X />
        </Button>
      </AlertAction>
    </Alert>
  );
}
