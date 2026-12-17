"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { Check, Copy } from "@laken/ui/components/icons";
import { Hint } from "@/components/editor/hint";
import { Button } from "@laken/ui/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogClose, DialogTitle } from "@laken/ui/components/ui/dialog";
import { Segmented, SegmentedItem } from "@laken/ui/components/segmented";
import { cn } from "@laken/ui/lib/utils";
import { useProjects } from "./use-board";

export const mcpAddress = () => `${window.location.origin}/api/mcp`;

export function copyText(text: string): Promise<boolean> {
  return navigator.clipboard.writeText(text).then(
    () => true,
    () => {
      toast.error("Could not copy", { description: text });
      return false;
    },
  );
}

interface AgentSetup {
  name: string;
  command: (url: string) => string;
  start: string;
}

const AGENTS: ReadonlyArray<AgentSetup> = [
  {
    name: "Claude Code",
    command: (url) => `claude mcp add --scope user --transport http laken ${url}`,
    start: "Start a new Claude Code session. It loads its MCP servers when it starts.",
  },
  {
    name: "Codex",
    command: (url) => `codex mcp add laken --url ${url}`,
    start: "Start a new Codex session. It loads its MCP servers when it starts.",
  },
];

const EXAMPLES = ["Read my Laken board and tell me what is on it.", "Use Laken to make a 16×16 slime sprite, then show it to me."];

export function ConnectDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [agent, setPicked] = useState(AGENTS[0]);
  const url = open ? mcpAddress() : "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-2xl" data-testid="connect-dialog">
        <div className="border-b p-4 pr-12">
          <DialogTitle className="text-base leading-normal">Connect your agent</DialogTitle>
        </div>
        <div className="flex flex-col gap-6 p-4">
          <Segmented
            aria-label="Agent"
            value={[agent.name]}
            className="self-start"
            onValueChange={(value) => {
              const next = AGENTS.find((a) => a.name === value[0]);
              if (next !== undefined) { setPicked(next); }
            }}
          >
            {AGENTS.map((a) => (
              <SegmentedItem key={a.name} value={a.name} data-testid="connect-agent" className="flex-none px-3">
                {a.name}
              </SegmentedItem>
            ))}
          </Segmented>
          <ol className="flex flex-col gap-6">
            <Step n={1} title={`Add Laken to ${agent.name}`}>
              <span className="text-muted-foreground">Run this in a terminal:</span>
              <Snippet text={agent.command(url)} />
            </Step>
            <Step n={2} title="Start a new session">
              <span className="text-muted-foreground">{agent.start}</span>
              <Heard name={agent.name} />
            </Step>
            <Step n={3} title="Try a first prompt">
              <span className="text-muted-foreground">Ask your agent:</span>
              {EXAMPLES.map((text) => <Snippet key={text} text={text} />)}
            </Step>
          </ol>
        </div>
        <DialogFooter className="m-0 rounded-none">
          <DialogClose render={<Button data-testid="connect-done" />}>Done</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex size-6 shrink-0 items-center justify-center bevel bg-secondary tabular-nums" aria-hidden>{n}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <span className="leading-6">{title}</span>
        {children}
      </div>
    </li>
  );
}

function Snippet({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) { return; }
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className="flex items-start gap-2 well bg-well py-1 pr-1 pl-3">
      <code className="min-w-0 flex-1 py-1 font-mono whitespace-pre-wrap wrap-break-word">{text}</code>
      <Hint label={copied ? "Copied" : "Copy"} side="top" render={<Button variant="ghost" size="icon" aria-label="Copy" data-testid="connect-copy" className="text-muted-foreground" onClick={() => void copyText(text).then(setCopied)} />}>
        {copied ? <Check /> : <Copy />}
      </Hint>
    </div>
  );
}

function Heard({ name }: { name: string }) {
  const projects = useProjects();
  const heard = projects.status === "open" && (projects.agent?.agents.some((a) => a.name === name) ?? false);
  return (
    <span className={cn("flex items-center gap-2", heard ? "text-foreground" : "text-muted-foreground")} data-testid="connect-heard" data-heard={heard}>
      <span className={heard ? "size-2 bg-foreground" : "size-2 border border-muted-foreground motion-safe:animate-blink"} aria-hidden />
      {heard ? `${name} is connected.` : `Waiting for ${name}…`}
    </span>
  );
}
