import { parseArgs } from "node:util";
import type { ParseArgsConfig } from "node:util";

/** The package's name on npm, which is what npx takes. The command it installs is `laken`. */
export const PACKAGE = "@smintfy/laken";

export const DEFAULT_PORT = 3217;

/** The environment variable that sets the port when -p is not given. */
export const PORT_VARIABLE = "PORT";

export const OPTIONS = {
  port: { type: "string", short: "p" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
} as const satisfies NonNullable<ParseArgsConfig["options"]>;

export type Command =
  | { kind: "serve"; port: number; chosen: boolean }
  | { kind: "init"; port: number }
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "wrong"; message: string };

export const HELP = `Usage:
  laken [-p <port>]         serve the editor on 127.0.0.1
  laken init [-p <port>]    make .laken/ and add Laken to .mcp.json

Run both from your game's folder.

Options:
  -p, --port <port>   the port (default ${DEFAULT_PORT}, or ${PORT_VARIABLE} from the environment)
  -h, --help          show this help
  -v, --version       show Laken's version
`;

function readPort(text: string, from: string): number | string {
  const port = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  return Number.isInteger(port) && port >= 1 && port <= 65_535 ? port : `${from} is ${JSON.stringify(text)}, which is not a port from 1 to 65535.`;
}

/** The command line, with PORT_VARIABLE from the environment when -p is not given. */
export function readCommand(args: ReadonlyArray<string>, envPort: string | undefined): Command {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      options: OPTIONS,
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    return { kind: "wrong", message: error instanceof Error ? error.message : String(error) };
  }
  const { values, positionals } = parsed;
  if (values.help === true) { return { kind: "help" }; }
  if (values.version === true) { return { kind: "version" }; }
  const [name, ...extra] = positionals;
  if (name !== undefined && name !== "init") { return { kind: "wrong", message: `There is no command ${JSON.stringify(name)}. Run laken, or laken init.` }; }
  if (extra.length > 0) { return { kind: "wrong", message: `Unexpected ${JSON.stringify(extra[0])}.` }; }
  const asked = values.port !== undefined ? { text: values.port, from: "-p" } : envPort !== undefined && envPort !== "" ? { text: envPort, from: PORT_VARIABLE } : null;
  const port = asked === null ? DEFAULT_PORT : readPort(asked.text, asked.from);
  if (typeof port === "string") { return { kind: "wrong", message: port }; }
  return name === "init" ? { kind: "init", port } : { kind: "serve", port, chosen: asked !== null };
}
