// The MCP server an outside agent talks to. It lists the tools and runs each call on the host's
// board through steer.ts. It answers draw_guide itself, and writes the files an export or a slots
// export builds. Server only.
import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import type { CallToolResult, McpHttpHandler } from "@modelcontextprotocol/server";
import { z } from "zod";
import { drawGuide } from "../agent/prompt.ts";
import { STEER_TOOLS, STEER_TOOL_NAMES, parseCall } from "./contract.ts";
import type { SteerAnswer, SteerCall } from "./contract.ts";
import { exportTarget, saveFiles } from "./save.ts";
import { steer } from "./steer.ts";
import type { Desk } from "./steer.ts";

const INSTRUCTIONS = [
  "Laken is a pixel-art studio on a node board, running on the user's machine. It needs no browser tab: the user may have one open on the project, or none.",
  "Every prompt makes new art nodes, and Laken's own model (Claude Opus unless you name another) draws them by writing an art file: you steer it.",
  "You do not draw yourself unless the user explicitly asks you to draw it yourself, or by hand. Only then read draw_guide and use draw.",
  "Each prompt spends the user's credits with the model's provider: Anthropic for Claude, OpenRouter for the others.",
  "Work in a loop: read_board for the nodes and their ids, prompt (it waits for the drawing), look at the previews, then prompt again from the best node, and remove what is not worth keeping.",
  "Use the ids that read_board, prompt, duplicate and draw give.",
  "Check art without spending credits: look as text or stats, compare two nodes, assets, frames or versions, and validate sizes, palettes, baselines, loops and head jumps.",
  "history lists the earlier versions Laken keeps of a node's art and restores one.",
  "A tab open on the project shows every change as it happens, and show points it at nodes.",
  "A board can have pages, each its own canvas shown as a tab: read_board lists them, add_page and move_to_page organize them, and new nodes go on the open page unless you name one.",
  "To put art into the user's game, use the project's Assets panel: read_slots lists the named slots the game loads, fill_slot puts a node's asset behind one, and export_slots writes their files into the folder the user set as LAKEN_EXPORT_DIR.",
  "export writes one node's files there.",
].join(" ");

/** draw_guide needs no board, so it is answered here, not through steer. */
const DRAW_GUIDE = "The guide to the pixel-art DSL that draw writes art files in. You need it only when the user has asked you to draw yourself.";

const toolResult = ({ content, isError }: SteerAnswer): CallToolResult => (isError === undefined ? { content } : { content, isError });

const refusal = (text: string): CallToolResult => ({ content: [{ type: "text", text }], isError: true });

/** The calls whose files the MCP server writes. */
type ExportCall = Extract<SteerCall, { tool: "export" | "export_slots" }>;

const isExport = (call: SteerCall): call is ExportCall => call.tool === "export" || call.tool === "export_slots";

/**
 * Export: steer builds the files and this server writes them. The export folder is read first, so
 * a call that cannot be written builds nothing. A slots export names no dir: each path already
 * starts with the project's export folder.
 */
async function exportArt(desk: Desk, call: ExportCall, exportDir: string | undefined): Promise<CallToolResult> {
  const target = await exportTarget(exportDir, call.tool === "export" ? call.input.dir : undefined);
  if (!target.ok) { return refusal(`Nothing was exported: ${target.problem}`); }
  const answer = await steer(desk, call);
  if (answer.isError === true) { return toolResult(answer); }
  const { content, files = [] } = answer;
  const saved = await saveFiles(target.target, files);
  const line = saved.ok ? `Wrote ${saved.written.length === 1 ? "1 file" : `${saved.written.length} files`}: ${saved.written.join(", ")}.` : `Nothing was written: ${saved.problem}`;
  return { content: [...content, { type: "text", text: line }], ...(!saved.ok && { isError: true }) };
}

/** What the server is set up with, outside any request. */
export interface SteerOptions {
  /** LAKEN_EXPORT_DIR: the folder export writes into, absolute. Unset, export refuses. */
  exportDir?: string;
}

/** The MCP endpoint over `desk`: a fresh server per request, with every tool of the contract, then draw_guide. */
export function steerMcpHandler(desk: Desk, { exportDir }: SteerOptions = {}): McpHttpHandler {
  return createMcpHandler(() => {
    const server = new McpServer({ name: "laken", version: "0.1.0" }, { instructions: INSTRUCTIONS });
    for (const tool of STEER_TOOL_NAMES) {
      const { description, input, annotations } = STEER_TOOLS[tool];
      // The SDK has parsed `args` with this tool's schema; parseCall parses it again to pair it with its tool.
      server.registerTool(tool, { description, inputSchema: input, annotations }, async (args: unknown) => {
        const call = parseCall({ tool, input: args });
        return isExport(call) ? exportArt(desk, call, exportDir) : toolResult(await steer(desk, call));
      });
    }
    server.registerTool("draw_guide", { description: DRAW_GUIDE, inputSchema: z.object({}), annotations: { readOnlyHint: true } }, () => ({ content: [{ type: "text", text: drawGuide() }] }));
    return server;
  }, { responseMode: "sse" });
}
