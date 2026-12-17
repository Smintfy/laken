import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeKept } from "../../src/lib/board/clip.ts";
import { decodeProject, encodeProject } from "../../src/lib/board/project-file.ts";
import { newProjectId } from "../../src/lib/board/projects.ts";
import { emptyBoard } from "../../src/lib/board/storage.ts";
import type { StoredBoard } from "../../src/lib/board/storage.ts";
import { adopt } from "../../src/lib/live/adopt.ts";
import { legacyProjects } from "../../src/lib/board/storage-idb.ts";
import type { KeptProjects } from "../../src/lib/board/storage-idb.ts";
import { lastPrompt } from "../../src/lib/board/status.ts";
import { LiveRuns, LiveStore, ask } from "../../src/lib/live/client.ts";
import type { Link } from "../../src/lib/live/client.ts";
import { LiveProjects } from "../../src/lib/live/projects.ts";
import type { LiveProjectsSnapshot } from "../../src/lib/live/projects.ts";
import { pause } from "../board/chat.ts";
import { art, componentEdge, style } from "../board/support.ts";
import { inProcessClient } from "../engine/support/in-process.ts";
import { FIRST_PAGE_ID, newNodeId, toPageId } from "../../src/lib/board/doc.ts";
import { toWire } from "../../src/lib/live/wire.ts";
import { AGENT, converged, direct, ready, when, world } from "./world.ts";

const client = inProcessClient().client;
const titles = (snapshot: LiveProjectsSnapshot) => (snapshot.status === "open" ? snapshot.projects.map((p) => p.title) : []);
const shown = (tab: LiveProjects) => {
  const snapshot = tab.getSnapshot();
  return snapshot.status === "open" ? snapshot.current : null;
};
const until = (tab: LiveProjects, done: () => boolean) => when(done, [tab.subscribe]);

test("a tab opens the project its address names, else the agent's; opening one moves the agent there, and the tab follows the agent's open_project", async () => {
  const { host, project } = await world();
  const link = direct(host);
  const { id: garden } = await ask(link, { kind: "create" });
  const first = new LiveProjects(link, { client, wanted: null });
  await until(first, () => shown(first) === project);
  assert.equal(host.desk.projects()?.current, project, "a tab with no project in its address opens the agent's");

  const second = new LiveProjects(link, { client, wanted: garden });
  await until(second, () => shown(second) === garden);
  await second.settled();
  assert.equal(host.desk.projects()?.current, garden, "the agent works where the tab opened");

  const asked = Promise.withResolvers<void>();
  const away = new LiveProjects(link, { client, wanted: garden, follows: () => { asked.resolve(); return false; } });
  await until(away, () => shown(away) === garden);
  await away.settled();
  await host.desk.open(project);
  await until(second, () => shown(second) === project);
  await asked.promise;
  await away.settled();
  assert.equal(shown(away), garden, "a tab that does not follow stays");
  for (const tab of [first, second, away]) { tab.close(); }
  await host.close();
});

test("a tab makes, imports and removes projects: each opens where made, a taken title is numbered, and removing the shown one opens another", async () => {
  const { host, project } = await world();
  const tab = new LiveProjects(direct(host), { client, wanted: null });
  await until(tab, () => shown(tab) === project);

  const made = await tab.create();
  await until(tab, () => shown(tab) === made && titles(tab.getSnapshot()).length === 2);

  const imported = await tab.import(encodeProject({ ...emptyBoard("Garden"), exportFolder: "art" }));
  await until(tab, () => shown(tab) === imported && titles(tab.getSnapshot()).includes("Garden"));
  const again = await tab.import(encodeProject(emptyBoard("Garden")));
  await until(tab, () => titles(tab.getSnapshot()).includes("Garden 2"));
  assert.equal(shown(tab), again);
  await assert.rejects(tab.import("{"), { message: "This file is not a Laken project." });

  await tab.remove(again);
  await until(tab, () => shown(tab) !== again && !titles(tab.getSnapshot()).includes("Garden 2"));
  assert.deepEqual((await host.projects()).map((p) => p.id).toSorted(), [project, made, imported].toSorted());
  tab.close();
  await host.close();
});

test("the project file has what the tab typed a moment ago, and the tab's view of its page", async () => {
  const { host, project } = await world();
  const tab = new LiveProjects(direct(host), { client, wanted: null });
  await until(tab, () => shown(tab) === project);
  const { store } = tab.current();
  store.dispatch({ type: "board/rename", title: "Moss" });
  await ready(store);
  store.setViewport(FIRST_PAGE_ID, { x: 3, y: 4, zoom: 2 });
  const read = decodeProject(await tab.file());
  assert.ok(read.ok);
  assert.deepEqual([read.board.title, read.board.page, read.board.viewports], ["Moss", "page-1", { "page-1": { x: 3, y: 4, zoom: 2 } }]);
  tab.close();
  await host.close();
});

test("a browser's projects move to the host under their ids, an empty one never named stays behind, and none moves twice", async () => {
  const { host, project } = await world();
  const link = direct(host);
  const kept = new Map([
    [newProjectId(), emptyBoard("Untitled")],
    [newProjectId(), { ...emptyBoard("Garden"), exportFolder: "art" }],
    [newProjectId(), emptyBoard("Untitled 2")],
  ]);
  const browser: KeptProjects = {
    list: async () => [...kept].map(([id, board]) => ({ id, title: board.title })),
    load: async (id) => kept.get(id) ?? null,
  };
  assert.equal(await adopt(link, browser), 2);
  const [, garden, second] = [...kept.keys()];
  assert.deepEqual((await host.projects()).map(({ id, title }) => [id, title]), [[garden, "Garden"], [project, "Untitled"], [second, "Untitled 2"]]);
  assert.equal(await adopt(link, browser), 0, "a second tab moves nothing");
  await ask(link, { kind: "remove", project: garden });
  assert.equal(await adopt(link, browser), 0, "a project removed on the host does not come back");
  await host.close();
});

test("nodes copied in one project paste whole into another, conversation included, even once deleted; a copy the host no longer has is refused, and the tab tells its page", async () => {
  const { host, project, room, engine } = await world();
  const link = direct(host);
  const tab = new LiveStore(link, "a", project);
  await ready(tab);
  const [made] = new LiveRuns(tab).prompt(null, { text: "a slime" });
  await converged(room, engine, [tab]);
  const original = room.board.store.getSnapshot().doc.nodes[made];
  const text = tab.copy([made]);
  tab.remove([made]);
  await tab.settled();
  assert.deepEqual(Object.keys(room.board.store.getSnapshot().doc.nodes), []);

  const { id: garden } = await ask(link, { kind: "create" });
  const there = new LiveStore(link, "b", garden);
  await ready(there);
  const [copy] = there.paste(text) ?? [];
  await there.settled();
  const node = (await host.room(garden)).board.store.getSnapshot().doc.nodes[copy];
  assert.equal(node?.kind === "art" && lastPrompt(node.data.turn), "a slime");
  assert.deepEqual(node?.kind === "art" && node.data.turn, original?.kind === "art" && original.data.turn, "the whole turn, as it was before the delete");

  const told: Array<string> = [];
  const stop = there.subscribe(() => told.push(...there.refusals()));
  there.paste(encodeKept({ clip: crypto.randomUUID(), ids: [made] }));
  await there.settled();
  stop();
  assert.deepEqual(told, ["The copied nodes are gone. Copy them again."], "a listener is told, as the page that shows it is");
  await Promise.all([tab.close(), there.close()]);
  await host.close();
});

test("a project removed while a tab still edits it stays gone: its ops are refused during the removal and after, and its stream says it is gone", async () => {
  const going = Promise.withResolvers<void>();
  const go = Promise.withResolvers<void>();
  const { host } = await world({ wrap: (folders) => ({ ...folders, remove: async (id) => { going.resolve(); await go.promise; await folders.remove(id); } }) });
  const link = direct(host);
  const { id: garden } = await ask(link, { kind: "create" });
  await host.room(garden);
  const presence = { page: AGENT.page, view: AGENT.view, sight: AGENT.sight, viewport: null };
  const edit = (seq: number) => host.fetch(new Request("http://laken.test/ops", { method: "POST", body: toWire({ session: "tab", project: garden, epoch: host.epoch, presence, ops: [{ seq, at: presence, kind: "addStyle", id: newNodeId() }] }) }));

  const removed = ask(link, { kind: "remove", project: garden });
  await going.promise;
  const during = await edit(1);
  go.resolve();
  await removed;
  const later = await edit(2);
  assert.deepEqual([during.status, later.status], [404, 404]);

  const stream = await host.fetch(new Request(`http://laken.test/stream?project=${garden}`));
  const reader = stream.body?.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  while (reader && (text.match(/\n\n/g) ?? []).length < 3) { text += (await reader.read()).value ?? ""; }
  await reader?.cancel();
  const types = [...text.matchAll(/"type":"(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(types.slice(0, 3), ["hello", "projects", "gone"]);
  await host.close();
});

test("a project made while another is removed does not bring the removed one back", async () => {
  const going = Promise.withResolvers<void>();
  const go = Promise.withResolvers<void>();
  const { host } = await world({ wrap: (folders) => ({ ...folders, remove: async (id) => { going.resolve(); await go.promise; await folders.remove(id); } }) });
  const link = direct(host);
  const { id: garden } = await ask(link, { kind: "create" });
  await host.room(garden);
  const removed = ask(link, { kind: "remove", project: garden });
  await going.promise;
  await ask(link, { kind: "create" });
  const tab = new LiveStore(link, "late", garden);
  await when(() => tab.getSnapshot().gone || tab.getSnapshot().ready, [tab.subscribe]);
  assert.equal(tab.getSnapshot().gone, true, "a tab that opens it meanwhile hears it is gone");
  go.resolve();
  await removed;
  assert.equal((await host.projects()).some((p) => p.id === garden), false);
  await tab.close();
  await host.close();
});

test("a tab whose project was removed finishes flushing what it wrote after, rather than waiting for good", async () => {
  const { host } = await world();
  const link = direct(host);
  const { id: garden } = await ask(link, { kind: "create" });
  const tab = new LiveStore(link, "a", garden);
  await ready(tab);
  await ask(link, { kind: "remove", project: garden });
  await when(() => tab.getSnapshot().gone, [tab.subscribe]);
  tab.dispatch({ type: "board/rename", title: "late" });
  const flushed = tab.flush().then(() => "flushed");
  assert.equal(await Promise.race([flushed, pause(1000).then(() => "still waiting")]), "flushed");
  await tab.close();
  await host.close();
});

test("a project a browser kept with two pages and a component moves to the host with both, and a tab opens it on the page it was left on", async () => {
  const { host } = await world();
  const link = direct(host);
  const NPCS = toPageId("npcs");
  const view = { x: 40, y: -8, zoom: 1.5 };
  const town: StoredBoard = {
    ...emptyBoard("Town"),
    pages: [{ id: FIRST_PAGE_ID, title: "Tiles" }, { id: NPCS, title: "NPCs" }], page: NPCS, viewports: { [NPCS]: view },
    nodes: [art("grass"), art("knight", { component: true, source: `sprite("knight", "8")` }, { x: 0, y: 0 }, NPCS), art("red_knight", { title: "red knight" }, { x: 336, y: 0 }, NPCS), style("look", {}, { x: 0, y: 360 }, NPCS)],
    edges: [componentEdge("knight", "red_knight")],
  };
  const id = newProjectId();
  const browser: KeptProjects = { list: async () => [{ id, title: town.title }], load: async () => town };
  assert.equal(await adopt(link, browser), 1);

  const { doc, page, viewports } = (await host.room(id)).board.store.getSnapshot();
  const nodes = Object.values(doc.nodes);
  assert.deepEqual(doc.pages, town.pages);
  const kept = new Map(nodes.map((node) => [node.data.title, [node.page, node.kind === "art" ? node.data.component : node.kind]]));
  assert.deepEqual(Object.fromEntries(kept), { grass: ["page-1", false], knight: ["npcs", true], "red knight": ["npcs", false], look: ["npcs", "style"] });
  const named = (title: string) => nodes.find((node) => node.data.title === title)?.id;
  assert.deepEqual(doc.edges.map((edge) => [edge.from.node, edge.to.node, edge.to.port]), [[named("knight"), named("red knight"), "component"]]);
  assert.deepEqual([page, viewports], ["npcs", { npcs: view }]);

  const tab = new LiveStore(link, "a", id);
  await ready(tab);
  const shown = tab.getSnapshot();
  const knight = shown.doc.nodes[named("knight") ?? assert.fail("no knight")];
  assert.deepEqual([shown.doc.pages, shown.page, shown.viewports, knight.kind === "art" && knight.data.component], [town.pages, "npcs", { npcs: view }, true]);
  await tab.close();
  await host.close();
});

test("two tabs that move the same single-file board at once make one project of it", async () => {
  const { host } = await world();
  const link = direct(host);
  const text = JSON.stringify({ title: "Slime", source: `sprite("a", "8")` });
  const kept = await Promise.all([legacyProjects(text), legacyProjects(text)]);
  const moved = await Promise.all(kept.map((projects) => (projects === null ? -1 : adopt(link, projects))));
  assert.deepEqual([moved.toSorted((a, b) => a - b), (await host.projects()).length], [[0, 1], 2]);
  await host.close();
});

test("two quick switches tell the host in order, so the agent ends where the tab did", async () => {
  const { host, project } = await world();
  const { id: garden } = await ask(direct(host), { kind: "create" });
  let opens = 0;
  const asks: Array<Promise<unknown>> = [];
  const link: Link = async (path, init) => {
    const delayed = path === "/ask" && String(init?.body).includes(`"kind":"open"`) && opens++ === 1;
    const answer = (delayed ? pause(50) : Promise.resolve()).then(() => direct(host)(path, init));
    if (path === "/ask") { asks.push(answer); }
    return answer;
  };
  const tab = new LiveProjects(link, { client, wanted: project });
  await until(tab, () => shown(tab) === project);
  await tab.settled();
  tab.switchTo(garden);
  tab.switchTo(project);
  await tab.settled();
  await Promise.all(asks);
  assert.equal(host.desk.projects()?.current, project);
  tab.close();
  await host.close();
});
