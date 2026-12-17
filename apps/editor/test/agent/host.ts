import { EngineCallError } from "@laken/engine/runtime/client";
import { Engine } from "@laken/engine/runtime/engine";
import type { PreviewOptions } from "@laken/engine/runtime/protocol";
import { errInfo } from "@laken/engine/runtime/session";
import type { References, StudioHost } from "../../src/lib/agent/execute.ts";
import { EMPTY_BASELINE, trackChanges } from "../../src/lib/studio/changes.ts";

const asyncCall = <A extends Array<unknown>, R>(fn: (...args: A) => R) => async (...args: A): Promise<R> => {
  try { return fn(...args); } catch (error) { throw new EngineCallError(errInfo(error)); }
};

export function testHost(initial = "") {
  const engine = new Engine();
  const state = { source: initial, built: initial, seen: [] as Array<string>, builds: 0 };
  let baseline = trackChanges(EMPTY_BASELINE, engine.build(initial)).baseline;
  const host: StudioHost = {
    file: "art.js",
    getSource: () => state.source,
    applySource: async (source) => {
      await new Promise((resolve) => { setTimeout(resolve, 1); });
      state.source = state.built = source;
      state.builds++;
      const tracked = trackChanges(baseline, engine.build(source));
      baseline = tracked.baseline;
      return tracked.state;
    },
    markSeen: (source) => { state.seen.push(source); },
    engine: {
      preview: asyncCall((name: string, options?: PreviewOptions) => engine.preview(state.built, name, options)),
      ascii: asyncCall((name: string, frame?: number, region?: [number, number, number, number]) => engine.ascii(state.built, name, frame, region)),
    },
  };
  return { host, state };
}

export const noReferences: References = {
  fetch: (url) => Promise.reject(new Error(`this test fetches nothing, not ${url}`)),
  shown: () => [],
  pixels: (image) => Promise.reject(new Error(`this test reads no pixels, not those of ${image.source}`)),
};
