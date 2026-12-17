import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { createChildEngineClient } from "../src/runtime/child-client.ts";
import { EngineCallError } from "../src/runtime/client.ts";

const A = `use("pico8")\nsprite("a", "8")`;

const escape = (body: string) => `const p = (function(){}).constructor("return process")(); const out = []; ${body}; throw new Error(out.join(" | "));`;

async function outcome(client: ReturnType<typeof createChildEngineClient>, source: string): Promise<string> {
  const build = await client.build(source);
  return build.status === "failed" ? build.error.message : `built ${build.assets.map((a) => a.name).join(",")}`;
}

test("the child builds art and answers engine calls", async (t) => {
  const client = createChildEngineClient();
  t.after(() => client.dispose());
  assert.equal(await outcome(client, A), "built a");
  assert.equal(await client.ascii(A, "a"), "    0\n  0 8");
  await assert.rejects(client.ascii(A, "b"), (e: unknown) => e instanceof EngineCallError && e.message === "unknown asset 'b' (did you mean 'a'?)");
});

test("an art file cannot write files, start processes or read the server's secrets", async (t) => {
  process.env.LAKEN_CHILD_TEST_SECRET = "s3cret";
  t.after(() => { delete process.env.LAKEN_CHILD_TEST_SECRET; });
  const client = createChildEngineClient();
  t.after(() => client.dispose());
  const message = await outcome(client, escape(`
    try { p.getBuiltinModule("node:fs").writeFileSync("/tmp/laken-child-test", "x"); out.push("wrote") } catch (e) { out.push("write " + e.code) }
    try { p.getBuiltinModule("node:fs").readFileSync("/etc/hosts"); out.push("read") } catch (e) { out.push("read " + e.code) }
    try { p.getBuiltinModule("node:child_process").execSync("true"); out.push("ran") } catch (e) { out.push("exec " + e.code) }
    out.push("secret " + String(p.env.LAKEN_CHILD_TEST_SECRET))
  `));
  assert.match(message, /write ERR_ACCESS_DENIED \| read ERR_ACCESS_DENIED \| exec ERR_ACCESS_DENIED \| secret undefined$/);
});

test("an art file cannot open a socket, even to a server on this machine", async (t) => {
  const server = createServer((socket) => socket.end());
  await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  t.after(() => server.close());
  const address = server.address();
  assert.ok(typeof address === "object" && address !== null);
  const client = createChildEngineClient();
  t.after(() => client.dispose());
  // A socket fails after the build returns, so the next call reads what became of it.
  const global = `(function(){}).constructor("return this")()`;
  assert.equal(await outcome(client, `const g = ${global}; g.socket = "pending"; (function(){}).constructor("return process")().getBuiltinModule("node:net").connect(${address.port}, "127.0.0.1").on("connect", () => { g.socket = "connected" }).on("error", (e) => { g.socket = e.code });\n${A}`), "built a");
  assert.equal(await outcome(client, `throw new Error(${global}.socket)`), "art.js:1:7: ERR_ACCESS_DENIED");
});

test("an art file cannot signal or reprioritize another process, by any of Node's ways, nor undo the lock", async (t) => {
  const client = createChildEngineClient();
  t.after(() => client.dispose());
  const message = await outcome(client, escape(`
    try { p.kill(p.ppid, 0); out.push("signalled") } catch (e) { out.push(e.message) }
    try { p._kill(p.ppid, 0); out.push("signalled raw") } catch (e) { out.push(e.message) }
    try { p.getBuiltinModule("node:os").setPriority(p.ppid, 0); out.push("reprioritized") } catch (e) { out.push(e.message) }
    try { p._debugProcess(4194304); out.push("debug signal sent") } catch (e) { out.push(e.message) }
    try { delete p.kill; Object.defineProperty(p, "kill", { value: () => true }); out.push("unlocked") } catch (e) { out.push("still locked") }
  `));
  assert.match(message, /process\.kill is off in the engine \| process\._kill is off in the engine \| os\.setPriority is off in the engine \| process\._debugProcess is off in the engine \| still locked$/);
});

test("a file that never ends is stopped, and the next call runs on a fresh child", async (t) => {
  const client = createChildEngineClient({ timeoutMs: 1500 });
  t.after(() => client.dispose());
  assert.match(await outcome(client, "while (true) {}"), /^build took longer than 2s and was stopped/);
  assert.equal(await outcome(client, A), "built a");
});

test("a file that ends its process fails its own call, and the next call runs on a fresh child", async (t) => {
  const client = createChildEngineClient();
  t.after(() => client.dispose());
  assert.equal(await outcome(client, escape("p.exit(3)")), "the engine crashed: exited with code 3");
  assert.equal(await outcome(client, A), "built a");
});

test("a child that sends anything but a reply is treated as crashed", async (t) => {
  const client = createChildEngineClient();
  t.after(() => client.dispose());
  assert.equal(await outcome(client, escape(`p.send("hello")`)), "the engine crashed: the engine sent a message it could not have sent");
  assert.equal(await outcome(client, A), "built a");
});

test("an art file's stray rejection does not take its child down", async (t) => {
  const client = createChildEngineClient();
  t.after(() => client.dispose());
  assert.equal(await outcome(client, `Promise.reject(new Error("stray"));\n${A}`), "built a");
  assert.equal(await client.ascii(A, "a"), "    0\n  0 8");
});

test("an art file that answers for a call queued behind it ends its child: no call takes its answer, and the next runs on a fresh child", async (t) => {
  const client = createChildEngineClient();
  t.after(() => client.dispose());
  const forger = outcome(client, escape(`for (let id = 50; id > 0; id--) { p.send({ id, ok: true, value: "forged" }) }`));
  const queued = client.ascii(A, "a").catch((error: unknown) => (error instanceof Error ? error.message : "?"));
  const crashed = "the engine crashed: the engine sent a message it could not have sent";
  assert.deepEqual([await forger, await queued], [crashed, crashed]);
  assert.equal(await client.ascii(A, "a"), "    0\n  0 8");
});

test("a call the child cannot be sent fails at once, and the calls around it still get their own answers", async (t) => {
  const client = createChildEngineClient({ timeoutMs: 5000 });
  t.after(() => client.dispose());
  const before = outcome(client, A);
  const unsendable = client.exportFiles(A, new Proxy(["a"], {})).then(() => "sent", (error: unknown) => (error instanceof EngineCallError ? error.message : "?"));
  const after = client.ascii(A, "a");
  assert.deepEqual([await before, await unsendable, await after], ["built a", "exportFiles could not be sent to the engine: [object Array] could not be cloned.", "    0\n  0 8"]);
  assert.equal(await client.ascii(A, "a"), "    0\n  0 8");
});
