import { fork } from "node:child_process";
import { randomBytes } from "node:crypto";
import { delimiter, join } from "node:path";
import { CLOSING_HEADER, TOKEN_HEADER, hostMessageSchema } from "./protocol.ts";

type Reached = { kind: "up"; port: number; token: string } | { kind: "held"; url: string };

const HELD_MS = 5000;
const EXIT_MS = 10_000;

/** The user agent names an MCP client that names itself only in initialize. */
const ASKED = new Set(["accept", "content-type", "last-event-id", "user-agent"]);
const ANSWERED = new Set(["content-type", "cache-control"]);

function kept(from: Headers, names: ReadonlySet<string>): Headers {
  return new Headers([...from].filter(([name]) => names.has(name) || name.startsWith("mcp-")));
}

interface Started {
  reached: Promise<Reached>;
  gone: Promise<void>;
}

// On globalThis: Next may load this module more than once, and one host serves them all.
const LINK = Symbol.for("laken.host-link");
const holder: typeof globalThis & { [LINK]?: { current: Started | null } } = globalThis;
const link = (holder[LINK] ??= { current: null });

function start(origin: string): Started {
  const token = randomBytes(32).toString("base64url");
  const root = process.cwd();
  // Without turbopackIgnore, Turbopack resolves the entry as a module to bundle, and next build fails.
  const child = fork(/* turbopackIgnore: true */ join(root, "src/host/main.ts"), [], {
    execArgv: ["--experimental-import-text", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"],
    env: {
      ...process.env,
      LAKEN_HOST_TOKEN: token,
      LAKEN_URL: origin,
      ...(process.env.NODE_ENV === "development" && { LAKEN_WATCH: [join(root, "src/lib"), join(root, "src/host"), join(root, "node_modules/@laken/engine/src")].join(delimiter) }),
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
  const forget = () => { if (link.current === started) { link.current = null; } };
  void gone.then(() => reached.then(
    (it) => { if (it.kind === "held") { setTimeout(forget, HELD_MS).unref(); } else { forget(); } },
    forget,
  ));
  return started;
}

const unavailable = (message: string) => Response.json({ error: message }, { status: 503 });

const ends = (started: Started) => Promise.race([started.gone.then(() => true), new Promise<false>((resolve) => { setTimeout(() => resolve(false), EXIT_MS).unref(); })]);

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
    if (attempt > 0 || !(await ends(started))) { return refuse("Laken's host stopped. Try again."); }
    if (link.current === started) { link.current = null; }
  }
}
