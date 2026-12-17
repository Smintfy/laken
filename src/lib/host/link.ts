// The Next server's way to the host process (src/host/main.ts): it starts the host on the first
// request that needs it, and forwards requests to it with the token. Server only.
import { fork } from "node:child_process";
import { randomBytes } from "node:crypto";
import { delimiter, join } from "node:path";
import { CLOSING_HEADER, TOKEN_HEADER, hostMessageSchema } from "./protocol.ts";

type Reached = { kind: "up"; port: number; token: string } | { kind: "held"; url: string };

/** How long a server whose data folder another server holds waits before it tries again. */
const HELD_MS = 5000;
/** How long a host that closed its port may take to end. */
const EXIT_MS = 10_000;

/** The request headers the host reads, and the answer headers a caller reads, besides MCP's own `mcp-*` headers. The user agent names an MCP client that names itself only in initialize. */
const ASKED = new Set(["accept", "content-type", "last-event-id", "user-agent"]);
const ANSWERED = new Set(["content-type", "cache-control"]);

/** The headers of `from` that `names` holds or MCP defines. */
function kept(from: Headers, names: ReadonlySet<string>): Headers {
  return new Headers([...from].filter(([name]) => names.has(name) || name.startsWith("mcp-")));
}

/** One host the link started: what it said, and its exit. */
interface Started {
  reached: Promise<Reached>;
  gone: Promise<void>;
}

// On globalThis: Next may load this module more than once, and one host serves them all.
const LINK = Symbol.for("laken.host-link");
const holder: typeof globalThis & { [LINK]?: { current: Started | null } } = globalThis;
const link = (holder[LINK] ??= { current: null });

/** Starts a host that names `origin` as the server it belongs to. */
function start(origin: string): Started {
  const token = randomBytes(32).toString("base64url");
  const root = process.cwd();
  // The host runs from source in its own process. Unmarked, Turbopack resolves the entry as a module to bundle, and next build fails.
  const child = fork(/* turbopackIgnore: true */ join(root, "src/host/main.ts"), [], {
    execArgv: ["--experimental-import-text", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"],
    env: {
      ...process.env,
      LAKEN_HOST_TOKEN: token,
      LAKEN_URL: origin,
      ...(process.env.NODE_ENV === "development" && { LAKEN_WATCH: [join(root, "src/lib"), join(root, "src/host")].join(delimiter) }),
    },
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
  const gone = new Promise<void>((resolve) => { child.once("exit", () => resolve()); });
  const reached = new Promise<Reached>((resolve, reject) => {
    child.on("message", (message) => {
      const told = hostMessageSchema.safeParse(message);
      if (!told.success) { return; }
      resolve(told.data.type === "ready" ? { kind: "up", port: told.data.port, token } : { kind: "held", url: told.data.url });
    });
    child.once("error", reject);
    void gone.then(() => reject(new Error("Laken's host stopped before it served.")));
  });
  const started = { reached, gone };
  // Once it has gone, the next request starts a new host; when another server held the folder, a little later.
  const forget = () => { if (link.current === started) { link.current = null; } };
  void gone.then(() => reached.then(
    (it) => { if (it.kind === "held") { setTimeout(forget, HELD_MS).unref(); } else { forget(); } },
    forget,
  ));
  return started;
}

const unavailable = (message: string) => Response.json({ error: message }, { status: 503 });

/** Whether `started` ends within the time a host takes to end. */
const ends = (started: Started) => Promise.race([started.gone.then(() => true), new Promise<false>((resolve) => { setTimeout(() => resolve(false), EXIT_MS).unref(); })]);

/**
 * Sends `request` to the host at `path`, starting the host first when none runs. A request that
 * failed because its host ended, as a host does when the code changes, or that a closing host
 * refused, goes once to the host started after it. A host that cannot be reached answers through
 * `refuse`.
 */
export async function forward(request: Request, path: string, refuse: (message: string) => Response = unavailable): Promise<Response> {
  const url = new URL(request.url);
  const headers = kept(request.headers, ASKED);
  const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
  for (let attempt = 0; ; attempt++) {
    const started = (link.current ??= start(url.origin));
    let reached: Reached;
    try {
      reached = await started.reached;
    } catch (error) {
      return refuse(error instanceof Error ? error.message : String(error));
    }
    if (reached.kind === "held") { return refuse(`Your projects are open in Laken at ${reached.url}.`); }
    headers.set(TOKEN_HEADER, reached.token);
    let answer: Response | null = null;
    try {
      answer = await fetch(`http://127.0.0.1:${reached.port}${path}${url.search}`, { method: request.method, headers, body, signal: request.signal, cache: "no-store" });
    } catch (error) {
      if (request.signal.aborted) { throw error; }
    }
    if (answer !== null && !answer.headers.has(CLOSING_HEADER)) {
      return new Response(answer.body, { status: answer.status, headers: kept(answer.headers, ANSWERED) });
    }
    await answer?.body?.cancel();
    // The next host can take the folder only once this one has gone.
    if (attempt > 0 || !(await ends(started))) { return refuse("Laken's host stopped. Try again."); }
    if (link.current === started) { link.current = null; }
  }
}
