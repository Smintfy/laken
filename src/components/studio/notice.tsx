"use client";

import { CircleAlert, Info, X } from "@/components/icons";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type NoticeValue = { tone: "error" | "info"; text: string };

/** Floats over the stage, unless `className` places it otherwise. */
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
        <Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={onDismiss}>
          <X />
        </Button>
      </AlertAction>
    </Alert>
  );
}
