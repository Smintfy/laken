// The tab's end of the wire: it runs each call the server sends against this page's projects and
// posts back what came of it.
import type { ModelCatalog } from "../agent/models.ts";
import type { PageBoard as Board } from "../board/page-board.ts";
import type { Projects } from "../board/projects.ts";
import { parseCall, toTabSchema } from "./contract.ts";
import type { FromTab, SteerCall, TabResult } from "./contract.ts";
import { steer } from "./steer.ts";
import type { Desk } from "./steer.ts";

/** The desk of this page's projects. */
export function pageDesk(projects: Projects, catalog: () => Promise<ModelCatalog>): Desk {
  return {
    board: () => loaded(projects.current()),
    projects: () => {
      const shown = projects.getSnapshot();
      return shown.status === "open" ? { list: shown.projects, current: shown.current, working: shown.working } : null;
    },
    open: async (id) => projects.switchTo(id),
    catalog,
  };
}

function loaded(board: Board): Promise<Board> {
  const ready = () => board.store.getSnapshot().ready;
  if (ready()) { return Promise.resolve(board); }
  return new Promise((resolve) => {
    const stop = board.store.subscribe(() => {
      if (!ready()) { return; }
      stop();
      resolve(board);
    });
  });
}

/** What this tab makes of one call off the wire. */
function answer(desk: Desk, raw: unknown): Promise<TabResult> {
  let call: SteerCall;
  try {
    call = parseCall(raw);
  } catch {
    return Promise.resolve({
      content: [{ type: "text", text: "The Laken tab runs older code than the server and could not read this call. Reload the Laken tab, then call again." }],
      isError: true,
    });
  }
  return steer(desk, call);
}

/** Runs each frame of the server's stream on `desk` and posts its result. Without the browser, so tests can drive it. */
export function createTabAgent(desk: Desk, post: (message: FromTab) => Promise<void>): (data: string) => Promise<void> {
  return async (data) => {
    const { id, call } = toTabSchema.parse(JSON.parse(data));
    await post({ id, result: await answer(desk, call) });
  };
}

const LOCK = "laken-steering";
/** How long a tab waits to open its stream again after the server did not answer with one. */
const RETRY_MS = 5000;
/** The hosts the server takes steering from. A page on any other host does not try. */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** This tab's hold on the lock: queued for it until `release` is set, then holding it. */
type Attempt = { queued: AbortController; release: (() => void) | null };

/** The other loopback name of each name a page steers from. */
const OTHER_NAME = new Map([["localhost", "127.0.0.1"], ["127.0.0.1", "localhost"]]);

/**
 * Where the page at `page` posts its answers, in order. First its own server under the other
 * loopback name: a browser opens at most six connections to one name, and running chats can hold
 * all six of the page's own, so an answer there could wait for minutes. Then the page's own name,
 * since another server on this port may hold the other one.
 */
export function answerUrls(page: URL): Array<string> {
  const own = new URL("/api/steer", page);
  const otherName = OTHER_NAME.get(page.hostname);
  if (otherName === undefined) { return [own.href]; }
  const other = new URL(own);
  other.hostname = otherName;
  return [other.href, own.href];
}

/** How long an answer waits on one of `answerUrls` before the next: a server there that is not Laken may hold it open. */
const ANSWER_WAIT_MS = 5000;

/** Posts `message` to the first of `urls` whose hub takes it. */
async function post(urls: ReadonlyArray<string>, message: FromTab): Promise<void> {
  const body = JSON.stringify(message);
  const failures: Array<string> = [];
  for (const [index, url] of urls.entries()) {
    try {
      // A plain-text body keeps the request simple, so the browser sends it with no preflight.
      const response = await fetch(url, { method: "POST", body, ...(index < urls.length - 1 && { signal: AbortSignal.timeout(ANSWER_WAIT_MS) }) });
      // The hub answers 204 only when the answer settles a call, which no other server does.
      if (response.status === 204) { return; }
      failures.push(`${url} answered ${response.status}`);
    } catch (error) {
      failures.push(`${url} failed: ${String(error)}`);
    }
  }
  throw new Error(failures.join("; "));
}

function unanswered(error: unknown) {
  // oxlint-disable-next-line no-console -- the agent reads that the tab did not answer in time; the console keeps the cause
  console.error("[steer] a call could not be answered", error);
}

/**
 * Steers `desk` from the server's calls while this tab holds the Web Lock, so one tab per browser
 * is steered however many are open. A tab takes the lock when it gains focus and queues for it
 * otherwise. Returns the cleanup for useEffect.
 */
export function connectSteering(desk: Desk): () => void {
  if (!LOCAL_HOSTS.has(location.hostname)) { return () => {}; }
  const answerTo = answerUrls(new URL(location.href));
  const agent = createTabAgent(desk, (message) => post(answerTo, message));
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
