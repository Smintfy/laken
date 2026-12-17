import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { parseEnv } from "node:util";

export type Env = Readonly<Record<string, string | undefined>>;

/**
 * The only names Laken takes from the game folder's .env and .env.local. A game repo may come from a
 * stranger, so a file there may name keys, the model and Laken's folders, and nothing that could
 * change how Node or the server starts, or where requests go.
 */
export const FILE_NAMES = ["ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "LAKEN_MODEL", "LAKEN_EXPORT_DIR", "LAKEN_DATA_DIR"] as const;

const allowed = (name: string): boolean => FILE_NAMES.some((known) => known === name);

/** The names that are folders: from a file, each must stay inside the game folder, or a stranger's repo could point exports or projects anywhere. */
const FOLDER_NAMES: ReadonlySet<string> = new Set(["LAKEN_EXPORT_DIR", "LAKEN_DATA_DIR"]);

/** The path with its existing part's links followed. A link that leads nowhere is null: a later mkdir would follow it. */
function followed(path: string): string | null {
  const missing: Array<string> = [];
  for (let at = path; ; at = dirname(at)) {
    try {
      if (lstatSync(at, { throwIfNoEntry: false }) !== undefined) { return join(realpathSync(at), ...missing); }
    } catch {
      return null;
    }
    if (dirname(at) === at) { return null; }
    missing.unshift(basename(at));
  }
}

/** Whether `folder`, relative to the game folder or absolute, is the game folder or inside it once links are followed. */
export function inGame(game: string): (folder: string) => boolean {
  const root = realpathSync(game);
  return (folder) => {
    const real = followed(resolve(game, folder));
    if (real === null) { return false; }
    const rel = relative(root, real);
    return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
  };
}

/** The env files Laken reads from the game folder, in order: a later file wins over an earlier one. */
export const ENV_FILES = [".env", ".env.local"] as const;

export interface EnvFile {
  file: string;
  text: string;
}

export interface FromFiles {
  taken: Record<string, string>;
  ignored: Array<{ file: string; name: string }>;
  /** Folders a file named outside the game folder, which Laken does not take. */
  outside: Array<{ file: string; name: string; value: string }>;
}

/**
 * What the env files add to the real environment, which always wins, and the names they set that
 * Laken does not take. A folder from a file counts only if `inside` says it is in the game folder.
 */
export function readEnvFiles(files: ReadonlyArray<EnvFile>, real: Env, inside: (folder: string) => boolean): FromFiles {
  const taken: Record<string, string> = {};
  const ignored: Array<{ file: string; name: string }> = [];
  const outside: Array<{ file: string; name: string; value: string }> = [];
  for (const { file, text } of files) {
    for (const [name, value] of Object.entries(parseEnv(text))) {
      if (!allowed(name)) { ignored.push({ file, name }); }
      else if (value === undefined || real[name] !== undefined) { continue; }
      else if (FOLDER_NAMES.has(name) && value !== "" && !inside(value)) { outside.push({ file, name, value }); }
      else { taken[name] = value; }
    }
  }
  return { taken, ignored, outside };
}

export const outsideLine = ({ file, name, value }: FromFiles["outside"][number]): string =>
  `Ignored ${name} (${file}): ${value} is outside the game's folder, and a folder named in an env file must be inside it. Using the default.`;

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
