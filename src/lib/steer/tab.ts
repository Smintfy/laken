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

const LOCK = "laken-steering";
/** How long a tab waits to open its stream again after the server did not answer with one. */
const RETRY_MS = 5000;
/** The hosts the server takes steering from. A page on any other host does not try. */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** This tab's hold on the lock: queued for it until `release` is set, then holding it. */
type Attempt = { queued: AbortController; release: (() => void) | null };

async function post(message: FromTab): Promise<void> {
  const response = await fetch("/api/steer", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(message) });
  if (!response.ok) { throw new Error(`the server answered ${response.status}`); }
}

function unanswered(error: unknown) {
  // oxlint-disable-next-line no-console -- the agent reads that the tab did not answer in time; the console keeps the cause
  console.error("[steer] a call could not be answered", error);
}

/**
 * Steers `board` from the server's calls while this tab holds the Web Lock, so one tab per browser
 * is steered however many are open. A tab takes the lock when it gains focus and queues for it
 * otherwise. Returns the cleanup for useEffect.
 */
export function connectSteering(board: Board): () => void {
  if (!LOCAL_HOSTS.has(location.hostname)) { return () => {}; }
  const agent = createTabAgent(board, post);
  let attempt: Attempt | null = null;

  function end() {
    const ending = attempt;
    attempt = null;
    ending?.queued.abort();
    ending?.release?.();
  }

  function take(steal: boolean) {
    end();
    const current: Attempt = { queued: new AbortController(), release: null };
    attempt = current;
    // A request that steals may not take a signal. It is granted at once, so it needs none.
    const options = steal ? { steal: true } : { signal: current.queued.signal };
    navigator.locks.request(LOCK, options, () => new Promise<void>((resolve) => {
      // Given up before it was granted: let the lock go at once.
      if (attempt !== current) { resolve(); return; }
      let source: EventSource;
      let retry: ReturnType<typeof setTimeout> | undefined;
      const open = () => {
        source = new EventSource("/api/steer");
        source.addEventListener("message", (event: MessageEvent<string>) => { agent(event.data).catch(unanswered); });
        // EventSource reopens a dropped stream by itself, but gives up on an answer that is not a stream, such as an error while the dev server recompiles.
        source.addEventListener("error", () => { if (source.readyState === EventSource.CLOSED) { retry = setTimeout(open, RETRY_MS); } });
      };
      open();
      current.release = () => {
        clearTimeout(retry);
        source.close();
        resolve();
      };
    })).catch(() => {
      // Another tab stole the lock, so queue for it again. A request given up has no attempt left.
      if (attempt === current) { take(false); }
    });
  }

  function onFocus() {
    if (attempt?.release === null) { take(true); }
  }

  function stop() {
    window.removeEventListener("focus", onFocus);
    end();
  }

  take(document.hasFocus());
  window.addEventListener("focus", onFocus);
  return stop;
}
