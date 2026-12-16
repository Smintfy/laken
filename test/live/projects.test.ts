import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeProject, encodeProject } from "../../src/lib/board/project-file.ts";
import { newProjectId } from "../../src/lib/board/projects.ts";
import { emptyBoard } from "../../src/lib/board/storage.ts";
import { adopt } from "../../src/lib/live/adopt.ts";
import type { KeptProjects } from "../../src/lib/live/adopt.ts";
import { ask } from "../../src/lib/live/client.ts";
import { LiveProjects } from "../../src/lib/live/projects.ts";
import type { LiveProjectsSnapshot } from "../../src/lib/live/projects.ts";
import { inProcessClient } from "../engine/support/in-process.ts";
import { direct, when, world } from "./world.ts";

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

test("the project file has what the tab typed a moment ago, and the tab's viewport", async () => {
  const { host, project } = await world();
  const tab = new LiveProjects(direct(host), { client, wanted: null });
  await until(tab, () => shown(tab) === project);
  const { store } = tab.current();
  store.dispatch({ type: "board/rename", title: "Moss" });
  store.setViewport({ x: 3, y: 4, zoom: 2 });
  const read = decodeProject(await tab.file());
  assert.ok(read.ok);
  assert.deepEqual([read.board.title, read.board.viewport], ["Moss", { x: 3, y: 4, zoom: 2 }]);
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
