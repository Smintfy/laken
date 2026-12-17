"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Copy, Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ProjectEntry, ProjectId } from "@/lib/board/projects";
import type { AgentStatus } from "@/lib/live/wire";
import { ConnectDialog, copyText, mcpAddress } from "./connect-dialog";
import { PaintingDots } from "./painting-dots";
import { useProjects } from "./use-board";

function ago(then: number, now: number): string {
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) { return "just now"; }
  if (minutes < 60) { return `${minutes} min ago`; }
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
}

/** "Connect MCP" opens the steps to add Laken to an agent until one has called Laken since its server started; then "MCP connected" opens a menu with when it last called. Sits in the status bar. */
export function AgentStatus() {
  const projects = useProjects();
  const [connecting, setConnecting] = useState(false);
  // When the menu opened: the time since the last call reads from then, so rendering stays pure.
  const [now, setNow] = useState(0);
  if (projects.status !== "open") { return null; }
  const { agent } = projects;
  const working = agent?.agents.some((a) => a.working.length > 0) ?? false;

  return (
    <>
      {agent === null ? (
        <Button variant="ghost" size="sm" data-testid="agent-status" data-agent="none" className="gap-2 text-muted-foreground" onClick={() => setConnecting(true)}>
          <span className="size-2 border border-muted-foreground" aria-hidden />
          Connect MCP
        </Button>
      ) : (
        <DropdownMenu onOpenChange={(open) => { if (open) { setNow(Date.now()); } }}>
          <DropdownMenuTrigger
            render={<Button variant="ghost" size="sm" data-testid="agent-status" data-agent={working ? "working" : "idle"} className="gap-2 text-muted-foreground" />}
          >
            {working ? <PaintingDots /> : <span className="size-2 bg-muted-foreground ring-1 ring-ink" aria-hidden />}
            MCP connected
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="end" className="w-72">
            <div className="flex flex-col gap-1 px-2 py-1 text-muted-foreground" data-testid="agent-detail">
              <Seen agent={agent} now={now} projects={projects.projects} current={projects.current} />
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuItem data-testid="agent-copy-url" onClick={() => void copyText(mcpAddress()).then((done) => { if (done) { toast.success("Copied", { description: mcpAddress() }); } })}>
              <Copy />
              Copy MCP address
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="agent-connect-another" onClick={() => setConnecting(true)}>
              <Plus />
              Connect another agent…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <ConnectDialog open={connecting} onOpenChange={setConnecting} />
    </>
  );
}

function Seen({ agent, now, projects, current }: { agent: AgentStatus; now: number; projects: ReadonlyArray<ProjectEntry>; current: ProjectId }) {
  const running = agent.agents.flatMap((a) => a.working);
  const last = Math.max(...agent.agents.map((a) => a.seen));
  // Named only when it is not the project this tab shows.
  const elsewhere = agent.project === current ? undefined : projects.find((p) => p.id === agent.project)?.title;
  return (
    <>
      <span>{running.length > 0 ? `Running ${running.join(", ")}` : `Last call ${ago(last, now)}`}</span>
      {elsewhere !== undefined && <span>Works in {elsewhere}</span>}
      {agent.agents.map((a) => (
        <span key={a.name ?? ""} className="flex items-center gap-2 text-foreground" data-testid="agent-row">
          {a.working.length > 0 ? <PaintingDots /> : <span className="size-1.5 bg-muted-foreground" aria-hidden />}
          {a.name ?? "An agent"} connected
        </span>
      ))}
    </>
  );
}
