// The tab's end of the wire: it runs each call the server sends against this page's board and
// posts back what came of it.
import type { Board } from "../board/board.ts";
import { parseCall, toTabSchema } from "./contract.ts";
import type { FromTab, SteerCall, SteerResult } from "./contract.ts";
import { steer } from "./steer.ts";

/** What this tab makes of one call off the wire. */
function answer(board: Board, raw: unknown): Promise<SteerResult> {
  let call: SteerCall;
  try {
    call = parseCall(raw);
  } catch {
    return Promise.resolve({
      content: [{ type: "text", text: "The Laken tab runs older code than the server and could not read this call. Reload the Laken tab, then call again." }],
      isError: true,
    });
  }
  return steer(board, call);
}

/** Runs each frame of the server's stream on `board` and posts its result. Without the browser, so tests can drive it. */
export function createTabAgent(board: Board, post: (message: FromTab) => Promise<void>): (data: string) => Promise<void> {
  return async (data) => {
    const { id, call } = toTabSchema.parse(JSON.parse(data));
    await post({ id, result: await answer(board, call) });
  };
}
