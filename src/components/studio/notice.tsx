"use client";

import { CircleAlert, Info, X } from "lucide-react";

import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export type NoticeValue = { tone: "error" | "info"; text: string };

export function Notice({ notice, onDismiss }: { notice: NoticeValue; onDismiss: () => void }) {
  const error = notice.tone === "error";
  return (
    <Alert
      variant={error ? "destructive" : "default"}
      role={error ? "alert" : "status"}
      data-testid="notice"
      className="pointer-events-auto w-sm max-w-full shadow-island"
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
