"use client";

import { CircleAlert, Info, X } from "lucide-react";
import { useEffect } from "react";

import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export type NoticeValue = { tone: "error" | "info"; text: string };

const INFO_MS = 6000;

export function Notice({ notice, onDismiss }: { notice: NoticeValue; onDismiss: () => void }) {
  useEffect(() => {
    if (notice.tone !== "info") { return; }
    const timer = setTimeout(onDismiss, INFO_MS);
    return () => clearTimeout(timer);
  }, [notice, onDismiss]);

  const error = notice.tone === "error";
  return (
    <div className="absolute right-4 bottom-36 z-10 w-sm max-w-[calc(100%-2rem)]">
      <Alert variant={error ? "destructive" : "default"} role={error ? "alert" : "status"} data-testid="notice">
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
