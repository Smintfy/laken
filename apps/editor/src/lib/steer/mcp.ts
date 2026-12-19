import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import type { CallToolResult, McpHttpHandler } from "@modelcontextprotocol/server";
import { z } from "zod";
import { drawGuide } from "../agent/prompt.ts";
import { GUIDE_TOOL, STEER_TOOLS, STEER_TOOL_NAMES, parseCall } from "./contract.ts";
import type { SteerAnswer, SteerCall } from "./contract.ts";
import { exportTarget, saveFiles } from "./save.ts";
import { steer } from "./steer.ts";
import type { Desk } from "./steer.ts";

const INSTRUCTIONS = [
  "Laken is a studio for a game's pixel art and sound effects, on a node board, running on the user's machine. It needs no browser tab: the user may have one open on the project, or none.",
  "Every prompt makes new nodes, art or sounds, and Laken's own model (Claude Opus unless you name another) makes them, art by writing an art file and a sound by writing its definition: you steer it. For a new piece it decides from the prompt whether the user wants a picture or a sound, unless kind says which.",
  "You do not draw yourself unless the user explicitly asks you to draw it yourself, or by hand. Only then read draw_guide and use draw.",
  "Each prompt spends the user's credits with the model's provider: Anthropic for Claude, OpenRouter for the others.",
  "write_sound writes a sound yourself, with no model call, as a JSON definition Laken renders once and keeps in a sound node. Read sound_guide before your first. Make art for what the game shows and a sound for what it plays.",
  "Work in a loop: read_board for the nodes and their ids, prompt (it waits for the drawing), look at the previews, then prompt again from the best node, and remove what is not worth keeping.",
  "A node whose run failed, was stopped or was cut off keeps its art or sound and its conversation: retry continues it in place.",
  "Use the ids that read_board, prompt, duplicate, draw and write_sound give.",
  "Check art without spending credits: look as text or stats, compare two nodes, assets, frames or versions, and validate sizes, palettes, baselines, loops and head jumps.",
  "history lists the earlier versions Laken keeps of a node's art and restores one.",
  "A palette node holds the colors to draw with: write_palette makes one, a prompt from it starts the art with its colors, and link_palette checks existing art against it.",
  "A tab open on the project shows every change as it happens, and show points it at nodes.",
  "A board can have pages, each its own canvas shown as a tab: read_board lists them, add_page and move_to_page organize them, and new nodes go on the open page unless you name one.",
  "To put art into the user's game, use the project's Assets panel: read_slots lists the named slots the game loads, fill_slot puts a node's asset behind one, and export_slots writes their files into the folder the user set as LAKEN_EXPORT_DIR.",
  "export writes one node's files there.",
].join(" ");

const DRAW_GUIDE = "The guide to the pixel-art DSL that draw writes art files in. You need it only when the user has asked you to draw yourself.";

const toolResult = ({ content, isError }: SteerAnswer): CallToolResult => (isError === undefined ? { content } : { content, isError });

const refusal = (text: string): CallToolResult => ({ content: [{ type: "text", text }], isError: true });

type ExportCall = Extract<SteerCall, { tool: "export" | "export_slots" }>;

async function exportArt(desk: Desk, call: ExportCall, dir: string | undefined, exportDir: string | undefined): Promise<CallToolResult> {
  const target = await exportTarget(exportDir, dir);
  if (!target.ok) { return refusal(`Nothing was exported: ${target.problem}`); }
  const answer = await steer(desk, call);
  if (answer.isError === true) { return toolResult(answer); }
  const { content, files = [] } = answer;
  const saved = await saveFiles(target.target, files);
  const line = saved.ok ? `Wrote ${saved.written.length === 1 ? "1 file" : `${saved.written.length} files`}: ${saved.written.join(", ")}.` : `Nothing was written: ${saved.problem}`;
  return { content: [...content, { type: "text", text: line }], ...(!saved.ok && { isError: true }) };
}

export interface SteerOptions {
  /** LAKEN_EXPORT_DIR: the folder export writes into, absolute. Unset, export refuses. */
  exportDir?: string;
}

export function steerMcpHandler(desk: Desk, { exportDir }: SteerOptions = {}): McpHttpHandler {
  return createMcpHandler(() => {
    const server = new McpServer({ name: "laken", version: "0.1.0" }, { instructions: INSTRUCTIONS });
    for (const tool of STEER_TOOL_NAMES) {
      const { description, input, annotations } = STEER_TOOLS[tool];
      server.registerTool(tool, { description, inputSchema: input, annotations }, async (args: unknown) => {
        const call = parseCall({ tool, input: args });
        switch (call.tool) {
          case "export": return exportArt(desk, call, call.input.dir, exportDir);
          case "export_slots": return exportArt(desk, call, undefined, exportDir);
          default: return toolResult(await steer(desk, call));
        }
      });
    }
    server.registerTool(GUIDE_TOOL, { description: DRAW_GUIDE, inputSchema: z.object({}), annotations: { readOnlyHint: true } }, () => ({ content: [{ type: "text", text: drawGuide() }] }));
    return server;
  }, { responseMode: "sse" });
}
