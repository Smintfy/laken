import { isDeepStrictEqual } from "node:util";

/**
 * What .laken/ holds only while Laken runs on this machine: the lock the running server holds, the
 * temporary files of a write, the journal of a write in progress, which project and part of a board
 * this person has open, which browser projects this machine moved to disk, and deleted projects.
 * The projects themselves, with their nodes, conversations and slots, are the game's to commit.
 */
export const LAKEN_GITIGNORE = `# Laken's files for this machine only. Written by laken init.
/owner.json
/desk.json
/adopted.json
/trash/
view.json
journal.json
*.tmp
`;

export const mcpUrl = (port: number): string => `http://127.0.0.1:${port}/api/mcp`;

export type McpPlan =
  | { kind: "same" }
  | { kind: "write"; text: string; added: boolean }
  | { kind: "wrong"; problem: string };

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null && !Array.isArray(value);

function indentOf(text: string): string {
  return /^([ \t]+)"/m.exec(text)?.[1] ?? "  ";
}

/**
 * .mcp.json with Laken's server added or brought up to date. Every other server and setting stays as
 * it is, and a file that already has this entry is left as written.
 */
export function planMcp(text: string | null, port: number): McpPlan {
  const entry = { type: "http", url: mcpUrl(port) };
  if (text === null) { return { kind: "write", text: `${JSON.stringify({ mcpServers: { laken: entry } }, null, 2)}\n`, added: true }; }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { kind: "wrong", problem: `it is not valid JSON (${error instanceof Error ? error.message : String(error)})` };
  }
  if (!isObject(parsed)) { return { kind: "wrong", problem: "it does not hold a JSON object" }; }
  const servers: unknown = "mcpServers" in parsed ? parsed.mcpServers : {};
  if (!isObject(servers)) { return { kind: "wrong", problem: "its mcpServers is not an object" }; }
  if ("laken" in servers && isDeepStrictEqual(servers.laken, entry)) { return { kind: "same" }; }
  const next = { ...parsed, mcpServers: { ...servers, laken: entry } };
  return { kind: "write", text: `${JSON.stringify(next, null, indentOf(text))}${text.endsWith("\n") ? "\n" : ""}`, added: !("laken" in servers) };
}
