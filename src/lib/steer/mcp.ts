// The MCP server an outside agent talks to. It holds no board: it lists the tools and relays each
// call of the tab's tools to the tab that steers the board, then reads back what the tab answered.
// It answers draw_guide itself, and writes the files an export or a slots export brings back. Server only.
import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import type { CallToolResult, McpHttpHandler, ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { drawGuide } from "../agent/prompt.ts";
import { STEER_TOOLS, STEER_TOOL_NAMES, parseCall } from "./contract.ts";
import type { SteerCall } from "./contract.ts";
import type { CallOutcome, Hub } from "./hub.ts";
import { exportTarget, saveFiles } from "./save.ts";

const INSTRUCTIONS = [
  "Laken is a pixel-art studio on a node board, open in the user's browser.",
  "Every prompt makes new art nodes, and Laken's own model (Claude Opus unless you name another) draws them by writing an art file: you steer it.",
  "You do not draw yourself unless the user explicitly asks you to draw it yourself, or by hand. Only then read draw_guide and use draw.",
  "Each prompt spends the user's credits with the model's provider: Anthropic for Claude, OpenRouter for the others.",
  "Work in a loop: read_board for the nodes and their ids, prompt (it waits for the drawing), look at the previews, then prompt again from the best node, and remove what is not worth keeping.",
  "Use the ids that read_board, prompt, duplicate and draw give.",
  "Check art without spending credits: look as text or stats, compare two nodes, assets, frames or versions, and validate sizes, palettes, baselines, loops and head jumps.",
  "history lists the earlier versions Laken keeps of a node's art and restores one.",
  "The user sees every change on their board as it happens, and show points them at nodes.",
  "A board can have pages, each its own canvas shown as a tab: read_board lists them, add_page and move_to_page organize them, and new nodes go on the open page unless you name one.",
  "To put art into the user's game, use the project's Assets panel: read_slots lists the named slots the game loads, fill_slot puts a node's asset behind one, and export_slots writes their files into the folder the user set as LAKEN_EXPORT_DIR.",
  "export writes one node's files there.",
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

const refusal = (text: string): CallToolResult => ({ content: [{ type: "text", text }], isError: true });

/** The calls whose files the tab builds and the server writes. */
type ExportCall = Extract<SteerCall, { tool: "export" | "export_slots" }>;

const isExport = (call: SteerCall): call is ExportCall => call.tool === "export" || call.tool === "export_slots";

/**
 * Export: the tab builds the files, since art files run only in the browser, and the server writes
 * them. The export folder is read first, so a call that cannot be written never reaches the tab.
 * A slots export names no dir: the tab puts the project's export folder in front of each path.
 */
async function exportArt(hub: Hub, call: ExportCall, exportDir: string | undefined, signal: AbortSignal, app: string): Promise<CallToolResult> {
  const target = await exportTarget(exportDir, call.tool === "export" ? call.input.dir : undefined);
  if (!target.ok) { return refusal(`Nothing was exported: ${target.problem}`); }
  const outcome = await hub.call(call, signal);
  if (!outcome.ok || outcome.result.isError === true) { return toolResult(outcome, app); }
  const { content, files = [] } = outcome.result;
  const saved = await saveFiles(target.target, files.map((f) => ({ path: f.path, bytes: Buffer.from(f.data, "base64") })));
  const line = saved.ok ? `Wrote ${saved.written.length === 1 ? "1 file" : `${saved.written.length} files`}: ${saved.written.join(", ")}.` : `Nothing was written: ${saved.problem}`;
  return { content: [...content, { type: "text", text: line }], ...(!saved.ok && { isError: true }) };
}

/** What the server is set up with, outside any request. */
export interface SteerOptions {
  /** LAKEN_EXPORT_DIR: the folder export writes into, absolute. Unset, export refuses. */
  exportDir?: string;
}

/** The MCP endpoint over `hub`: a fresh server per request, with every tool of the contract, then draw_guide. */
export function steerMcpHandler(hub: Hub, { exportDir }: SteerOptions = {}): McpHttpHandler {
  return createMcpHandler(({ requestInfo }) => {
    const app = requestInfo ? new URL(requestInfo.url).origin : "Laken";
    const server = new McpServer({ name: "laken", version: "0.1.0" }, { instructions: INSTRUCTIONS });
    for (const tool of STEER_TOOL_NAMES) {
      const { description, input, annotations } = STEER_TOOLS[tool];
      // The SDK has parsed `args` with this tool's schema; parseCall parses it again to pair it with its tool.
      server.registerTool(tool, { description, inputSchema: input, annotations }, async (args: unknown, ctx: ServerContext) => {
        const call = parseCall({ tool, input: args });
        const { signal } = ctx.mcpReq;
        return isExport(call) ? exportArt(hub, call, exportDir, signal, app) : toolResult(await hub.call(call, signal), app);
      });
    }
    server.registerTool("draw_guide", { description: DRAW_GUIDE, inputSchema: z.object({}), annotations: { readOnlyHint: true } }, () => ({ content: [{ type: "text", text: drawGuide() }] }));
    return server;
  }, { responseMode: "sse" });
}
