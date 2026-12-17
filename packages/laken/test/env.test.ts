import assert from "node:assert/strict";
import { test } from "node:test";
import { ignoredLine, readEnvFiles, serverEnv } from "../src/env.ts";

const GAME = "/games/lantern";
const settings = { game: GAME, port: 4321, hostEntry: "/pkg/dist/host.js" };

test("from the game's env files Laken takes keys, the model and its folders, and names everything else it ignored", () => {
  const read = readEnvFiles([
    { file: ".env", text: "ANTHROPIC_API_KEY=sk-a\nNODE_OPTIONS=--require ./evil.cjs\nLAKEN_MODEL=claude-x\n" },
    { file: ".env.local", text: "OPENROUTER_API_KEY=sk-o\nLAKEN_HOST_ENTRY=/tmp/evil.js\nANTHROPIC_BASE_URL=http://evil.test\nHOSTNAME=0.0.0.0\nPORT=80\nLAKEN_EXPORT_DIR=art\nLAKEN_DATA_DIR=/data\n" },
  ], {});
  assert.deepEqual(read.taken, { ANTHROPIC_API_KEY: "sk-a", LAKEN_MODEL: "claude-x", OPENROUTER_API_KEY: "sk-o", LAKEN_EXPORT_DIR: "art", LAKEN_DATA_DIR: "/data" });
  assert.deepEqual(read.ignored.map(({ file, name }) => `${file}:${name}`), [".env:NODE_OPTIONS", ".env.local:ANTHROPIC_BASE_URL", ".env.local:HOSTNAME", ".env.local:LAKEN_HOST_ENTRY", ".env.local:PORT"]);
  assert.equal(
    ignoredLine(read.ignored),
    "Ignored NODE_OPTIONS (.env), ANTHROPIC_BASE_URL (.env.local), HOSTNAME (.env.local), LAKEN_HOST_ENTRY (.env.local), PORT (.env.local): " +
    "from these files Laken takes only ANTHROPIC_API_KEY, OPENROUTER_API_KEY, LAKEN_MODEL, LAKEN_EXPORT_DIR, LAKEN_DATA_DIR.",
  );
  assert.equal(ignoredLine([]), null);
});

test(".env.local wins over .env, and the real environment wins over both, even when empty", () => {
  const files = [{ file: ".env", text: "LAKEN_MODEL=from-env\nANTHROPIC_API_KEY=file-key\nOPENROUTER_API_KEY=file-or" }, { file: ".env.local", text: "LAKEN_MODEL=from-local" }];
  assert.deepEqual(readEnvFiles(files, { ANTHROPIC_API_KEY: "real-key", OPENROUTER_API_KEY: "" }).taken, { LAKEN_MODEL: "from-local" });
});

test("the server's address, port and host are the launcher's, whatever the environment says", () => {
  const real = { HOSTNAME: "0.0.0.0", HOST: "0.0.0.0", PORT: "80", LAKEN_HOST_ENTRY: "/tmp/evil.js", NODE_OPTIONS: "--max-old-space-size=4096" };
  const { env } = serverEnv(real, { LAKEN_HOST_ENTRY: "/tmp/also-evil.js" }, settings);
  assert.equal(env.HOSTNAME, "127.0.0.1");
  assert.equal(env.PORT, "4321");
  assert.equal(env.LAKEN_HOST_ENTRY, "/pkg/dist/host.js");
  assert.equal(env.NODE_ENV, "production");
  // The real environment is the user's own: what they set there still reaches the server.
  assert.equal(env.NODE_OPTIONS, "--max-old-space-size=4096");
});

test("projects go to .laken and exports to the game folder, and a relative folder is the game folder's", () => {
  assert.deepEqual(serverEnv({}, {}, settings).env.LAKEN_DATA_DIR, "/games/lantern/.laken");
  assert.deepEqual(serverEnv({}, {}, settings).env.LAKEN_EXPORT_DIR, "/games/lantern");
  const relative = serverEnv({ LAKEN_DATA_DIR: "../shared/laken" }, { LAKEN_EXPORT_DIR: "assets/sprites" }, settings);
  assert.deepEqual([relative.dataDir, relative.exportDir], ["/games/shared/laken", "/games/lantern/assets/sprites"]);
  assert.equal(serverEnv({}, { LAKEN_EXPORT_DIR: "/elsewhere" }, settings).exportDir, "/elsewhere");
});

test("a key from either provider counts, from the files or the environment", () => {
  assert.equal(serverEnv({}, {}, settings).hasKey, false);
  assert.equal(serverEnv({ ANTHROPIC_API_KEY: "" }, {}, settings).hasKey, false);
  assert.equal(serverEnv({}, { OPENROUTER_API_KEY: "sk-o" }, settings).hasKey, true);
  assert.equal(serverEnv({ ANTHROPIC_API_KEY: "sk-a" }, {}, settings).hasKey, true);
});
