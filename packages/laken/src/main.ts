import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { HELP, PORT_VARIABLE, readCommand } from "./args.ts";
import { init } from "./init.ts";
import { fail, say } from "./say.ts";
import { serve } from "./serve.ts";

// The game's folder, read before anything else runs. Nothing after this reads the current folder.
const game = process.cwd();
const root = dirname(import.meta.dirname);
const layout = { server: join(root, "server/apps/editor/server.js"), host: join(root, "dist/host.js") };

function version(): string {
  const manifest: unknown = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  return typeof manifest === "object" && manifest !== null && "version" in manifest && typeof manifest.version === "string" ? manifest.version : "unknown";
}

async function main(): Promise<number> {
  const command = readCommand(process.argv.slice(2), process.env[PORT_VARIABLE]);
  switch (command.kind) {
    case "help":
      say(HELP);
      return 0;
    case "version":
      say(version());
      return 0;
    case "wrong":
      fail(`${command.message} Run laken --help for the options.`);
      return 1;
    case "init":
      return init(game, command.port);
    case "serve":
      return serve(game, command.port, command.chosen, layout, version());
  }
}

// No top-level await: bin/laken.cjs loads this module with require.
void main().then((code) => process.exit(code), (error: unknown) => {
  fail(error instanceof Error ? (error.stack ?? error.message) : String(error));
  process.exit(1);
});
