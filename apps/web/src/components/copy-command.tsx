"use client";

import { useEffect, useRef, useState } from "react";

import { Island } from "@laken/ui/components/island";
import { Button } from "@laken/ui/components/ui/button";
import { Input } from "@laken/ui/components/ui/input";

/** A command set in a composer, with a button that copies it. */
export function CopyCommand({ command }: { command: string }) {
  const field = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) { return; }
    const timeout = setTimeout(() => setCopied(false), 1200);
    return () => clearTimeout(timeout);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
    } catch {
      // The browser refused the clipboard: select the command so the visitor can copy it by hand.
      field.current?.select();
    }
  };

  return (
    <Island className="mt-5 max-w-134 gap-3 p-3">
      <Input ref={field} readOnly defaultValue={command} aria-label="Command" className="h-control-lg flex-1 truncate px-3 text-foreground" onFocus={(event) => event.currentTarget.select()} />
      {/* The width of "Copied", so the command beside the button keeps its size when the label changes. */}
      <Button size="lg" className="w-16" onClick={() => void copy()}>{copied ? "Copied" : "Copy"}</Button>
    </Island>
  );
}
