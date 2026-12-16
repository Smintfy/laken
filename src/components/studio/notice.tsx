"use client";

import { CircleAlert, Info, X } from "lucide-react";

import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export type NoticeValue = { tone: "error" | "info"; text: string };

export function Notice({ notice, onDismiss }: { notice: NoticeValue; onDismiss: () => void }) {
  const error = notice.tone === "error";
  return (
    // Under the islands at the top of the stage, clear of the controls at its bottom.
    <div className="absolute top-17 left-1/2 z-10 w-sm max-w-[calc(100%-2rem)] -translate-x-1/2">
      <Alert variant={error ? "destructive" : "default"} role={error ? "alert" : "status"} data-testid="notice" className="shadow-island">
        {error ? <CircleAlert /> : <Info />}
        <AlertDescription>{notice.text}</AlertDescription>
        <AlertAction>
          <Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={onDismiss}>
            <X />
          </Button>
        </AlertAction>
      </Alert>
    </div>
  );
}
