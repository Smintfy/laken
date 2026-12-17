import { resolve } from "node:path";
import { parseEnv } from "node:util";

export type Env = Readonly<Record<string, string | undefined>>;

/**
 * The only names Laken takes from the game folder's .env and .env.local. A game repo may come from a
 * stranger, so a file there may name keys, the model and Laken's folders, and nothing that could
 * change how Node or the server starts, or where requests go.
 */
export const FILE_NAMES = ["ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "LAKEN_MODEL", "LAKEN_EXPORT_DIR", "LAKEN_DATA_DIR"] as const;

const allowed = (name: string): boolean => FILE_NAMES.some((known) => known === name);

/** The env files Laken reads from the game folder, in order: a later file wins over an earlier one. */
export const ENV_FILES = [".env", ".env.local"] as const;

export interface EnvFile {
  file: string;
  text: string;
}

export interface FromFiles {
  taken: Record<string, string>;
  ignored: Array<{ file: string; name: string }>;
}

/** What the env files add to the real environment, which always wins, and the names they set that Laken does not take. */
export function readEnvFiles(files: ReadonlyArray<EnvFile>, real: Env): FromFiles {
  const taken: Record<string, string> = {};
  const ignored: Array<{ file: string; name: string }> = [];
  for (const { file, text } of files) {
    for (const [name, value] of Object.entries(parseEnv(text))) {
      if (!allowed(name)) { ignored.push({ file, name }); }
      else if (value !== undefined && real[name] === undefined) { taken[name] = value; }
    }
  }
  return { taken, ignored };
}

export function ignoredLine(ignored: FromFiles["ignored"]): string | null {
  if (ignored.length === 0) { return null; }
  const listed = ignored.map(({ file, name }) => `${name} (${file})`).join(", ");
  return `Ignored ${listed}: from these files Laken takes only ${FILE_NAMES.join(", ")}.`;
}

export interface Served {
  env: Record<string, string | undefined>;
  dataDir: string;
  exportDir: string;
  hasKey: boolean;
}

/**
 * The server's environment. The values the launcher sets itself come last, so neither the files nor
 * the real environment can change the host it forks, its address or its port.
 */
export function serverEnv(real: Env, fromFiles: Record<string, string>, { game, port, hostEntry }: { game: string; port: number; hostEntry: string }): Served {
  const merged = { ...real, ...fromFiles };
  const dataDir = resolve(game, merged.LAKEN_DATA_DIR || ".laken");
  const exportDir = resolve(game, merged.LAKEN_EXPORT_DIR || ".");
  return {
    env: {
      ...merged,
      LAKEN_DATA_DIR: dataDir,
      LAKEN_EXPORT_DIR: exportDir,
      LAKEN_HOST_ENTRY: hostEntry,
      HOSTNAME: "127.0.0.1",
      PORT: String(port),
      NODE_ENV: "production",
      NEXT_TELEMETRY_DISABLED: "1",
    },
    dataDir,
    exportDir,
    hasKey: Boolean(merged.ANTHROPIC_API_KEY || merged.OPENROUTER_API_KEY),
  };
}
