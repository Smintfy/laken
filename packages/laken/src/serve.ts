import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { portHolder, portTaken } from "@laken/editor/port";
import { ENV_FILES, ignoredLine, inGame, outsideLine, readEnvFiles, serverEnv } from "./env.ts";
import type { EnvFile } from "./env.ts";
import { fail, say, warn } from "./say.ts";

/** Where the package keeps what the launcher starts. */
export interface Layout {
  server: string;
  host: string;
}

const HOST_EXIT_MS = 10_000;

async function envFiles(game: string): Promise<Array<EnvFile>> {
  const read = await Promise.all(ENV_FILES.map(async (file) => {
    try {
      return [{ file, text: await readFile(join(game, file), "utf8") }];
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") { return []; }
      throw error;
    }
  }));
  return read.flat();
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * The host this server started, from the lock it holds on the data folder. Only a lock taken since the
 * server started, by a host it reaches on this port, is ours: another Laken may hold the folder.
 */
async function ourHost(dataDir: string, port: number, since: number): Promise<number | null> {
  try {
    const owner: unknown = JSON.parse(await readFile(join(dataDir, "owner.json"), "utf8"));
    if (typeof owner !== "object" || owner === null || !("pid" in owner) || !("url" in owner) || !("started" in owner)) { return null; }
    const { pid, url, started } = owner;
    if (typeof pid !== "number" || typeof url !== "string" || typeof started !== "number" || started < since) { return null; }
    return URL.canParse(url) && new URL(url).port === String(port) && alive(pid) ? pid : null;
  } catch {
    return null;
  }
}

/** Waits for the host to let go of the data folder, which it does when its server goes, and ends it if it does not. */
async function hostGone(dataDir: string, port: number, since: number): Promise<void> {
  const until = Date.now() + HOST_EXIT_MS;
  for (let pid = await ourHost(dataDir, port, since); pid !== null; pid = await ourHost(dataDir, port, since)) {
    if (Date.now() > until) {
      warn(`Laken's host (process ${pid}) did not stop in ${HOST_EXIT_MS / 1000} s, so it was killed. Its lock stays in ${dataDir}, and the next start takes it over.`);
      process.kill(pid, "SIGKILL");
      return;
    }
    await new Promise((resolve) => { setTimeout(resolve, 100); });
  }
}

export async function serve(game: string, port: number, chosen: boolean, layout: Layout, version: string): Promise<number> {
  const { taken, ignored, outside } = readEnvFiles(await envFiles(game), process.env, inGame(game));
  const ignoring = ignoredLine(ignored);
  if (ignoring !== null) { warn(ignoring); }
  for (const folder of outside) { warn(outsideLine(folder)); }
  const holder = await portHolder(port);
  if (holder !== null) {
    fail(portTaken(port, holder, chosen));
    return 1;
  }
  const { env, dataDir, exportDir, hasKey } = serverEnv(process.env, taken, { game, port, hostEntry: layout.host });
  const address = `http://127.0.0.1:${port}`;
  say(`Laken ${version}`);
  say(`  Editor:   ${address}`);
  say(`  MCP:      ${address}/api/mcp`);
  say(`  Projects: ${dataDir}`);
  say(`  Exports:  ${exportDir}`);
  if (!hasKey) { warn(`No ANTHROPIC_API_KEY or OPENROUTER_API_KEY is set, so drawing with a model will fail. Hand drawing and MCP draw still work. Put a key in ${join(game, ".env.local")}.`); }

  const since = Date.now();
  const server = spawn(process.execPath, [layout.server], { cwd: dirname(layout.server), env, stdio: "inherit" });
  let stopping = false;
  const stop = () => {
    stopping = true;
    if (server.exitCode === null && server.signalCode === null) { server.kill("SIGTERM"); }
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) { process.on(signal, stop); }
  const code = await new Promise<number>((resolve) => {
    server.once("error", (error) => {
      fail(`Laken's server did not start: ${error.message}`);
      resolve(1);
    });
    server.once("exit", (exitCode) => resolve(exitCode ?? 1));
  });
  await hostGone(dataDir, port, since);
  if (stopping) {
    say("Laken stopped.");
    return 0;
  }
  return code;
}
