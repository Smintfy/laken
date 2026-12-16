// The MCP server an outside agent talks to. It holds no board: it lists the tools and relays each
// call of the tab's tools to the tab that steers the board, then reads back what the tab answered.
// It answers draw_guide itself. Server only.
import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import type { CallToolResult, McpHttpHandler, ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { drawGuide } from "../agent/prompt.ts";
import { STEER_TOOLS, STEER_TOOL_NAMES, parseCall } from "./contract.ts";
import type { CallOutcome, Hub } from "./hub.ts";

const INSTRUCTIONS = [
  "Laken is a pixel-art studio on a node board, open in the user's browser.",
  "Every prompt makes new art nodes, and Laken's own model (Claude Opus unless you name another) draws them by writing an art file: you steer it.",
  "You do not draw yourself unless the user explicitly asks you to draw it yourself, or by hand. Only then read draw_guide and use draw.",
  "Each prompt spends the user's credits with the model's provider: Anthropic for Claude, OpenRouter for the others.",
  "Work in a loop: read_board for the nodes and their ids, prompt (it waits for the drawing), look at the previews, then prompt again from the best node, and remove what is not worth keeping.",
  "Use the ids that read_board, prompt, duplicate and draw give.",
  "The user sees every change on their board as it happens, and show points them at nodes.",
].join(" ");

/** Answered here, not by the tab: the guide needs no board, and the docs it carries stay out of the browser's bundle. */
const DRAW_GUIDE = "The guide to the pixel-art DSL that draw writes art files in. You need it only when the user has asked you to draw yourself.";

/** What the agent reads when the tab did not answer, by why. */
const UNANSWERED: Record<Exclude<CallOutcome, { ok: true }>["reason"], (app: string) => string> = {
  "no-tab": (app) => `Laken is not open. Open ${app} in a browser and call this again.`,
  "tab-lost": () => "The Laken tab closed or reloaded before it answered. Call read_board to see what changed.",
  timeout: () => "The Laken tab did not answer in time. Call read_board to see what changed.",
  cancelled: () => "The call was cancelled before the Laken tab answered, but a prompt already sent still runs. Call read_board to see what changed.",
};

function toolResult(outcome: CallOutcome, app: string): CallToolResult {
  if (outcome.ok) {
    const { content, isError } = outcome.result;
    return isError === undefined ? { content } : { content, isError };
  }
  return { content: [{ type: "text", text: UNANSWERED[outcome.reason](app) }], isError: true };
}

/** The MCP endpoint over `hub`: a fresh server per request, with every tool of the contract, then draw_guide. */
export function steerMcpHandler(hub: Hub): McpHttpHandler {
  return createMcpHandler(({ requestInfo }) => {
    const app = requestInfo ? new URL(requestInfo.url).origin : "Laken";
    const server = new McpServer({ name: "laken", version: "0.1.0" }, { instructions: INSTRUCTIONS });
    for (const tool of STEER_TOOL_NAMES) {
      const { description, input, annotations } = STEER_TOOLS[tool];
      // The SDK has parsed `args` with this tool's schema; parseCall parses it again to pair it with its tool.
      server.registerTool(tool, { description, inputSchema: input, annotations }, async (args: unknown, ctx: ServerContext) => toolResult(await hub.call(parseCall({ tool, input: args }), ctx.mcpReq.signal), app));
    }
    server.registerTool("draw_guide", { description: DRAW_GUIDE, inputSchema: z.object({}), annotations: { readOnlyHint: true } }, () => ({ content: [{ type: "text", text: drawGuide() }] }));
    return server;
  }, { responseMode: "sse" });
}
