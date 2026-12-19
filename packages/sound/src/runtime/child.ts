import { parseSoundDefinition } from "../core/schema.ts";
import type { SoundDefinition } from "../core/schema.ts";
import type { SoundRender } from "../core/stats.ts";
import type { ChildHello, RenderCall, RenderReply } from "./protocol.ts";

const send = process.send?.bind(process);
if (send === undefined) { throw new Error("the sound child must be started with an IPC channel"); }

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const has = (scope: "fs.write" | "net" | "child" | "worker") => process.permission?.has(scope) ?? true;
/** A Node without the net permission answers has("net") with false and still opens sockets; such a Node has no --allow-net flag. */
const guardsNet = process.allowedNodeEnvironmentFlags.has("--allow-net");

async function answer(render: (definition: SoundDefinition) => Promise<SoundRender>, { id, definition }: RenderCall): Promise<RenderReply> {
  const parsed = parseSoundDefinition(definition);
  if (!parsed.ok) { return { id, ok: false, error: { message: "the sound definition is not valid", problems: parsed.problems } }; }
  try {
    return { id, ok: true, value: await render(parsed.definition) };
  } catch (error) {
    return { id, ok: false, error: { message: `the sound could not be rendered: ${messageOf(error)}`, problems: [] } };
  }
}

// Loaded here rather than imported, so a missing or refused addon is told to the host instead of killing the child silently.
const render = await import("./render.ts").then(
  (module) => module.renderSound,
  (error: unknown) => {
    send({ ready: false, error: messageOf(error) } satisfies ChildHello, () => process.exit(1));
    return null;
  },
);

if (render !== null) {
  send({ ready: true, locked: guardsNet && !has("fs.write") && !has("net") && !has("child") && !has("worker") } satisfies ChildHello);
  process.on("message", (call: RenderCall) => { void answer(render, call).then((reply) => send(reply)); });
}
