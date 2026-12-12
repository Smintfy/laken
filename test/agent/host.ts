import type { StudioHost } from "../../src/lib/agent/execute.ts";
import { PxlCallError } from "../../src/lib/pxl/runtime/client.ts";
import { Session, errInfo } from "../../src/lib/pxl/runtime/session.ts";

/** A studio without a UI: one in-process engine session and the source it last built. */
export function testHost(initial = "") {
  const session = new Session();
  const state = { source: initial, seen: [] as string[], builds: 0 };
  const asyncCall = <A extends unknown[], R>(fn: (...args: A) => R) => async (...args: A): Promise<R> => {
    try { return fn(...args); } catch (e) { throw new PxlCallError(errInfo(e)); }
  };
  const host: StudioHost = {
    file: "art.px.js",
    getSource: () => state.source,
    applySource: async (source) => {
      await new Promise((r) => setTimeout(r, 1));
      state.source = source;
      state.builds++;
      return session.build(source);
    },
    markSeen: (source) => { state.seen.push(source); },
    engine: {
      preview: asyncCall((name: string) => session.preview(name)),
      ascii: asyncCall((...args: Parameters<Session["ascii"]>) => session.ascii(...args)),
    },
  };
  if (initial) session.build(initial);
  return { host, state };
}
