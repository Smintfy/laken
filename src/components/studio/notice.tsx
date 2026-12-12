"use client";

import { CircleAlert, Info, X } from "lucide-react";
import { useEffect } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type NoticeValue = { tone: "error" | "info"; text: string };

const INFO_MS = 6000;

export function Notice({ notice, onDismiss }: { notice: NoticeValue; onDismiss: () => void }) {
  useEffect(() => {
    if (notice.tone !== "info") return;
    const timer = setTimeout(onDismiss, INFO_MS);
    return () => clearTimeout(timer);
  }, [notice, onDismiss]);

  const Icon = notice.tone === "error" ? CircleAlert : Info;
  return (
    <div
      role={notice.tone === "error" ? "alert" : "status"}
      data-testid="notice"
      className="absolute right-4 bottom-36 z-10 flex max-w-sm items-start gap-2.5 rounded-xl border bg-background p-3 pr-2 text-[13px] shadow-[0_1px_2px_rgb(0_0_0/0.04),0_8px_24px_-8px_rgb(0_0_0/0.16)] animate-in fade-in-0 slide-in-from-bottom-2"
    >
      <Icon className={cn("mt-0.5 size-4 shrink-0", notice.tone === "error" ? "text-destructive" : "text-brand")} />
      <p className="flex-1 leading-5">{notice.text}</p>
      <Button variant="ghost" size="icon-xs" aria-label="Dismiss" className="text-muted-foreground" onClick={onDismiss}>
        <X />
      </Button>
    </div>
  );
}
