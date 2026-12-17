import { z } from "zod";
import type { AgentStatus } from "../lib/live/wire.ts";

const CLIENT_INFO = "io.modelcontextprotocol/clientInfo";
const named = z.object({ name: z.string(), title: z.string().optional() }).optional().catch(undefined);
/** Since MCP 2026-07-28 a client may name itself on every request; before, only in initialize. */
const MESSAGE = z.object({
  method: z.string(),
  params: z.object({
    name: z.string().optional().catch(undefined),
    clientInfo: named,
    _meta: z.object({ [CLIENT_INFO]: named }).optional().catch(undefined),
  }).optional().catch(undefined),
});

const KNOWN: ReadonlyArray<readonly [RegExp, string]> = [[/^claude-code\b/i, "Claude Code"], [/^codex/i, "Codex"]];
const known = (text: string) => KNOWN.find(([pattern]) => pattern.test(text))?.[1];

function agentName(info: { name: string; title?: string } | undefined, userAgent: string | null): string | null {
  if (info !== undefined) { return known(info.name) ?? info.title ?? info.name; }
  return userAgent === null ? null : (known(userAgent) ?? null);
}

interface Heard {
  seen: number;
  running: Map<symbol, string>;
}

export class AgentCalls {
  private readonly agents = new Map<string | null, Heard>();
  private readonly changed: () => void;
  private readonly now: () => number;

  constructor(changed: () => void, now: () => number = Date.now) {
    this.changed = changed;
    this.now = now;
  }

  heard(body: unknown, userAgent: string | null = null): () => void {
    const message = MESSAGE.safeParse(body);
    const params = message.success ? message.data.params : undefined;
    const name = agentName(params?._meta?.[CLIENT_INFO] ?? params?.clientInfo, userAgent);
    const agent = this.agents.get(name) ?? { seen: 0, running: new Map<symbol, string>() };
    this.agents.set(name, agent);
    agent.seen = this.now();
    const tool = message.success && message.data.method === "tools/call" ? (params?.name ?? null) : null;
    if (tool === null) {
      this.changed();
      return () => undefined;
    }
    const call = Symbol(tool);
    agent.running.set(call, tool);
    this.changed();
    return () => {
      if (!agent.running.delete(call)) { return; }
      agent.seen = this.now();
      this.changed();
    };
  }

  status(): Omit<AgentStatus, "project"> | null {
    if (this.agents.size === 0) { return null; }
    return { agents: [...this.agents].map(([name, { seen, running }]) => ({ name, seen, working: [...running.values()] })) };
  }
}
