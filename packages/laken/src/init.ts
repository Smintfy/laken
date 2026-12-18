import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DEFAULT_PORT, PACKAGE } from "./args.ts";
import { fail, say, warn } from "./say.ts";
import { LAKEN_GITIGNORE, mcpUrl, planMcp } from "./setup.ts";

async function readIfThere(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") { return null; }
    throw error;
  }
}

/** Whether git would track the file: the folder is in a repository that does not ignore it. */
function gitTracks(game: string, file: string): boolean {
  // check-ignore exits 0 for an ignored file, 1 for one git tracks or would, 128 outside a repository.
  return spawnSync("git", ["check-ignore", "-q", "--", file], { cwd: game, stdio: "ignore" }).status === 1;
}

export async function init(game: string, port: number): Promise<number> {
  const mcpFile = join(game, ".mcp.json");
  const plan = planMcp(await readIfThere(mcpFile), port);
  if (plan.kind === "wrong") {
    fail(`Left ${mcpFile} as it is: ${plan.problem}. Fix it and run laken init again, or add this server to its mcpServers yourself: "laken": { "type": "http", "url": "${mcpUrl(port)}" }`);
    return 1;
  }
  const data = join(game, ".laken");
  const ignore = join(data, ".gitignore");
  const made = !existsSync(data);
  await mkdir(data, { recursive: true });
  const ignoreMade = !existsSync(ignore);
  if (ignoreMade) { await writeFile(ignore, LAKEN_GITIGNORE); }
  if (plan.kind === "write") { await writeFile(mcpFile, plan.text); }

  if (made) { say(`Made ${data} for your projects.`); }
  if (ignoreMade) { say(`Wrote ${ignore}: git leaves out the files Laken keeps for this machine only, such as its lock.`); }
  if (plan.kind === "write") { say(`${plan.added ? "Added" : "Updated"} the laken server in ${mcpFile}: ${mcpUrl(port)}`); }
  if (!made && !ignoreMade && plan.kind === "same") { say(`Nothing to change: ${data} and the laken server in ${mcpFile} are set up.`); }
  const serve = port === DEFAULT_PORT ? `npx ${PACKAGE}` : `npx ${PACKAGE} -p ${port}`;
  say(`
Next:
  1. Put your Anthropic API key in ${join(game, ".env.local")}, as ANTHROPIC_API_KEY=..., or an OpenRouter key as OPENROUTER_API_KEY=....
     Without a key, drawing with a model fails. Hand drawing and MCP draw still work.
  2. Run ${serve} in this folder, and open http://127.0.0.1:${port}.
  3. Start your agent in this folder. It finds Laken in .mcp.json.`);
  if (existsSync(join(game, ".env.local")) && gitTracks(game, ".env.local")) {
    warn("git would commit .env.local, which holds your API key. Add .env.local to your .gitignore.");
  }
  return 0;
}
