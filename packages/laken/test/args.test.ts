import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PACKAGE, readCommand } from "../src/args.ts";

test("the name laken init tells people to run with npx is the name in package.json", () => {
  assert.equal(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).name, PACKAGE);
});

test("laken serves on 3217, or on the port -p or PORT names, -p first", () => {
  assert.deepEqual(readCommand([], undefined), { kind: "serve", port: 3217, chosen: false });
  assert.deepEqual(readCommand([], ""), { kind: "serve", port: 3217, chosen: false });
  assert.deepEqual(readCommand([], "4000"), { kind: "serve", port: 4000, chosen: true });
  assert.deepEqual(readCommand(["-p", "4100"], "4000"), { kind: "serve", port: 4100, chosen: true });
  assert.deepEqual(readCommand(["--port=4200"], undefined), { kind: "serve", port: 4200, chosen: true });
});

test("a port that is not one stops laken, and says where it came from", () => {
  assert.deepEqual(readCommand(["-p", "0"], undefined), { kind: "wrong", message: "-p is \"0\", which is not a port from 1 to 65535." });
  assert.deepEqual(readCommand(["-p", "70000"], undefined), { kind: "wrong", message: "-p is \"70000\", which is not a port from 1 to 65535." });
  assert.deepEqual(readCommand([], "80a"), { kind: "wrong", message: "PORT is \"80a\", which is not a port from 1 to 65535." });
});

test("--help and --version answer first, and an unknown option or command is refused", () => {
  assert.deepEqual(readCommand(["-p", "x", "--help"], undefined), { kind: "help" });
  assert.deepEqual(readCommand(["--version"], "x"), { kind: "version" });
  assert.equal(readCommand(["--host", "0.0.0.0"], undefined).kind, "wrong");
  assert.deepEqual(readCommand(["serve"], undefined), { kind: "wrong", message: "There is no command \"serve\". Run laken, or laken init." });
  assert.deepEqual(readCommand(["init", "now"], undefined), { kind: "wrong", message: "Unexpected \"now\"." });
});

test("laken init takes its port as laken does", () => {
  assert.deepEqual(readCommand(["init"], undefined), { kind: "init", port: 3217 });
  assert.deepEqual(readCommand(["init", "-p", "4100"], "4000"), { kind: "init", port: 4100 });
  assert.deepEqual(readCommand(["init"], "4000"), { kind: "init", port: 4000 });
});
