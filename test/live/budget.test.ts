// A browser keeps six connections to Laken for all its tabs. A tab holds one stream while it shows,
// with the history it shows on that same stream, and none while it is hidden.
import assert from "node:assert/strict";
import { test } from "node:test";
import { LiveProjects } from "../../src/lib/live/projects.ts";
import { LiveRuns, LiveStore } from "../../src/lib/live/client.ts";
import type { Link } from "../../src/lib/live/client.ts";
import type { TurnWatch } from "../../src/lib/live/turn.ts";
import { inProcessClient } from "../engine/support/in-process.ts";
import { direct, ready, when, world } from "./world.ts";

/** A tab's link that counts the event streams the tab asks for, and those it holds open. */
function counted(link: Link) {
  let asked = 0;
  let open = 0;
  const listeners = new Set<() => void>();
  const tell = () => { for (const listener of listeners) { listener(); } };
  const counting: Link = async (path, init) => {
    if (path.startsWith("/stream")) { asked++; }
    const response = await link(path, init);
    if (response.headers.get("content-type") !== "text/event-stream" || response.body === null) { return response; }
    open++;
    tell();
    let ended = false;
    const end = () => {
      if (ended) { return; }
      ended = true;
      open--;
      tell();
    };
    // TypeScript's DOM types lack a transformer's cancel, so the transformer is not a literal.
    const watching = { flush: end, cancel: end };
    return new Response(response.body.pipeThrough(new TransformStream(watching)), response);
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  return { link: counting, asked: () => asked, open: () => open, subscribe };
}

const said = (watch: TurnWatch) => watch.getSnapshot().messages.flatMap((message) => message.parts.flatMap((part) => (part.type === "text" ? [`${message.role}: ${part.text}`] : [])));

test("a hidden tab holds no stream, and once shown again it has what changed meanwhile", async () => {
  const { host, project } = await world();
  const streams = counted(direct(host));
  const tab = new LiveStore(streams.link, "a", project);
  const other = new LiveStore(direct(host), "b", project);
  await Promise.all([ready(tab), ready(other)]);
  assert.equal(streams.open(), 1);

  tab.setVisible(false);
  await when(() => streams.open() === 0, [streams.subscribe]);
  other.dispatch({ type: "board/rename", title: "Garden" });
  await other.settled();
  tab.setVisible(true);
  await when(() => tab.getSnapshot().doc.title === "Garden", [tab.subscribe]);
  assert.equal(streams.open(), 1);
  await Promise.all([tab.close(), other.close()]);
  await host.close();
});

test("the history a tab shows comes on its one stream, follows the node it shows, and comes whole after the tab was hidden", async () => {
  const { host, project } = await world();
  const streams = counted(direct(host));
  const tab = new LiveStore(streams.link, "a", project);
  await ready(tab);
  const runs = new LiveRuns(tab);
  const [slime] = runs.prompt(null, { text: "a slime" });
  const [frog] = runs.prompt(null, { text: "a frog" });
  await tab.settled();

  const first = tab.watchTurn(slime);
  await when(() => said(first).includes(`assistant: Drew ${slime}.`), [first.subscribe]);
  assert.equal(streams.open(), 1, "the history shares the tab's stream");

  first.close();
  const second = tab.watchTurn(frog);
  await when(() => said(second).includes(`assistant: Drew ${frog}.`), [second.subscribe]);
  assert.deepEqual(said(second), ["user: a frog", `assistant: Drew ${frog}.`], "the frog's turn, nothing of the slime's");
  assert.equal(streams.open(), 1);

  tab.setVisible(false);
  await when(() => streams.open() === 0, [streams.subscribe]);
  let told = 0;
  second.subscribe(() => { told++; });
  tab.setVisible(true);
  await when(() => told > 0, [second.subscribe]);
  assert.deepEqual(said(second), ["user: a frog", `assistant: Drew ${frog}.`], "sent whole on the new stream");
  assert.equal(streams.open(), 1);
  second.close();
  await tab.close();
  await host.close();
});

test("a tab hidden before its project opens holds no stream until it shows", async () => {
  const { host, project } = await world();
  const streams = counted(direct(host));
  const tab = new LiveProjects(streams.link, { client: inProcessClient().client, wanted: project });
  tab.setVisible(false);
  await when(() => tab.getSnapshot().status === "open", [tab.subscribe]);
  assert.equal(streams.asked(), 0, "not even for a moment");
  tab.setVisible(true);
  await ready(tab.current().store);
  assert.equal(streams.open(), 1);
  tab.close();
  await host.close();
});
