import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportDestination, exportWrite } from "../../src/lib/steer/export-route.ts";

const RESTART = "Set LAKEN_EXPORT_DIR in .env.local to the absolute path of the game's folder, then restart Laken.";

/** A fresh export folder for one test, as its real path, removed after. */
function folder(t: { after: (fn: () => void) => void }): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "laken-export-route-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** The headers a Laken page of this server sends from fetch. */
const TAB = { host: "localhost:3001", "sec-fetch-site": "same-origin" };

const get = (headers: Record<string, string> = TAB) => new Request("http://localhost:3001/api/export", { headers });
const post = (body: unknown, headers: Record<string, string> = { ...TAB, origin: "http://localhost:3001" }) =>
  new Request("http://localhost:3001/api/export", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });

/** A response as the panel reads it: its status and its JSON. */
const answer = async (response: Response): Promise<[number, unknown]> => [response.status, await response.json()];

const base64 = (text: string) => Buffer.from(text).toString("base64");

test("GET gives the export folder as it is on disk, or why there is none", async (t) => {
  const root = folder(t);
  assert.deepEqual(await answer(await exportDestination(get(), root)), [200, { ok: true, root }]);
  assert.deepEqual(await answer(await exportDestination(get(), undefined)), [200, { ok: false, problem: `no export folder is set. ${RESTART}` }]);
});

test("only a Laken page of this server is answered: another host, another origin, or no same-origin fetch is refused", async (t) => {
  const root = folder(t);
  assert.equal((await exportDestination(get({ ...TAB, host: "evil.test" }), root)).status, 403);
  assert.equal((await exportDestination(get({ host: "localhost:3001" }), root)).status, 403);
  const files = { files: [{ path: "desk.png", data: base64("desk") }] };
  assert.equal((await exportWrite(post(files, { ...TAB, origin: "http://localhost:5173" }), root)).status, 403);
  assert.equal((await exportWrite(post(files, { host: "localhost:3001", origin: "http://localhost:3001", "sec-fetch-site": "same-site" }), root)).status, 403);
  assert.deepEqual(readdirSync(root), []);
});

test("POST writes the files a page built at their paths inside the export folder, and names what it wrote", async (t) => {
  const root = folder(t);
  const files = [{ path: "assets/desk.png", data: base64("desk") }, { path: "assets/worker_walk.lua", data: base64("return {}") }];
  assert.deepEqual(await answer(await exportWrite(post({ files }), root)), [200, { ok: true, written: [join(root, "assets", "desk.png"), join(root, "assets", "worker_walk.lua")] }]);
  assert.equal(readFileSync(join(root, "assets", "worker_walk.lua"), "utf8"), "return {}");
});

test("POST writes nothing with no export folder set or a path that leads out of it, and says why; a body that is not files is a 400", async (t) => {
  const root = folder(t);
  assert.deepEqual(await answer(await exportWrite(post({ files: [{ path: "desk.png", data: base64("desk") }] }), undefined)), [200, { ok: false, problem: `no export folder is set. ${RESTART}` }]);
  const out = await answer(await exportWrite(post({ files: [{ path: "desk.png", data: base64("desk") }, { path: "../desk.png", data: base64("desk") }] }), root));
  assert.deepEqual(out, [200, { ok: false, problem: `"../desk.png" is not a file name Laken writes: names are letters, digits, _, -, . and spaces. Rename that asset or sheet, or leave it out with assets.` }]);
  const malformed = { ok: false, problem: "send the files to write as { files: [{ path, data }] }, each data in base64." };
  for (const body of ["{not json", { files: [{ path: "desk.png", data: "not base64!" }] }, { file: [] }]) {
    assert.deepEqual(await answer(await exportWrite(post(body), root)), [400, malformed], JSON.stringify(body));
  }
  assert.deepEqual(readdirSync(root), []);
});
