import { fork } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import type { SoundRender } from "../core/stats.ts";
import { childEntry } from "./child-entry.ts";
import { helloSchema, replySchema } from "./protocol.ts";
import type { RenderCall, RenderFailure } from "./protocol.ts";

export interface SoundRendererOptions {
  timeoutMs?: number;
}

export interface SoundRenderer {
  /** Validates the definition in the child and renders it: the WAV and its facts, or a SoundRenderError. */
  render(definition: unknown): Promise<SoundRender>;
  /** Ends the child and fails every call still waiting, settling once the child has exited. The next render starts a new child. */
  dispose(): Promise<void>;
}

export class SoundRenderError extends Error {
  /** Each problem the child found in the definition, as `path: what is wrong`; empty when the render itself failed. */
  readonly problems: ReadonlyArray<string>;
  constructor({ message, problems }: RenderFailure) {
    super(problems.length === 0 ? message : `${message}:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
    this.name = "SoundRenderError";
    this.problems = problems;
  }
}

const failure = (message: string) => new SoundRenderError({ message, problems: [] });

interface Job {
  definition: unknown;
  resolve(render: SoundRender): void;
  reject(error: SoundRenderError): void;
}

function spawnChild(): ChildProcess {
  const { file, reads } = childEntry();
  return fork(file, [], {
    serialization: "advanced",
    env: { NODE_ENV: process.env.NODE_ENV },
    execArgv: [
      "--permission",
      "--allow-addons",
      ...reads.map((path) => `--allow-fs-read=${path}`),
      "--max-old-space-size=256",
      "--disable-warning=SecurityWarning",
      "--disable-warning=ExperimentalWarning",
    ],
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
}

/**
 * Renders sound definitions in a child process, started on the first call: one render at a time, the
 * rest queued. A call that times out or crashes the child fails alone, and the next call starts a new child.
 */
export function createSoundRenderer({ timeoutMs = 10_000 }: SoundRendererOptions = {}): SoundRenderer {
  const queue: Array<Job> = [];
  let child: ChildProcess | undefined;
  let ready = false;
  let current: { id: number; job: Job; timer: ReturnType<typeof setTimeout> } | undefined;
  let nextId = 1;

  const stop = (): Promise<void> => {
    if (child === undefined) { return Promise.resolve(); }
    const ending = child;
    for (const event of ["message", "error", "exit"]) { ending.removeAllListeners(event); }
    ending.on("error", () => {});
    const exited = ending.exitCode !== null || ending.signalCode !== null ? Promise.resolve() : new Promise<void>((resolve) => { ending.once("exit", () => resolve()); });
    ending.kill("SIGKILL");
    child = undefined;
    ready = false;
    return exited;
  };

  const settle = (outcome: (job: Job) => void) => {
    if (current === undefined) { return; }
    clearTimeout(current.timer);
    const { job } = current;
    current = undefined;
    outcome(job);
    next();
  };

  const crash = (message: string) => {
    void stop();
    settle((job) => job.reject(failure(message)));
  };

  const sendCurrent = () => {
    if (current === undefined || child === undefined || !ready) { return; }
    const call: RenderCall = { id: current.id, definition: current.job.definition };
    try {
      child.send(call);
    } catch (error) {
      crash(`the definition could not be sent to the sound renderer: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const start = (): ChildProcess => {
    const started = spawnChild();
    started.on("message", (data: unknown) => {
      if (!ready) {
        const hello = helloSchema.safeParse(data);
        if (!hello.success) { crash("the sound renderer did not start"); return; }
        if (!hello.data.ready) { crash(`the sound renderer could not start: ${hello.data.error}`); return; }
        if (!hello.data.locked) { crash("the sound renderer could not be locked down, so nothing was rendered (Laken needs Node 26 or later)"); return; }
        ready = true;
        sendCurrent();
        return;
      }
      const reply = replySchema.safeParse(data);
      if (!reply.success || reply.data.id !== current?.id) { crash("the sound renderer sent a message it could not have sent"); return; }
      const answer = reply.data;
      // IPC hands the WAV over as a view into a larger buffer: the copy's buffer is the file and nothing else.
      settle(answer.ok ? (job) => job.resolve({ ...answer.value, wav: answer.value.wav.slice() }) : (job) => job.reject(new SoundRenderError(answer.error)));
    });
    started.on("error", (error) => crash(`the sound renderer failed: ${error.message}`));
    started.on("exit", (code, signal) => crash(`the sound renderer stopped (${signal ?? `exit code ${code}`})`));
    return started;
  };

  const next = () => {
    const job = current === undefined ? queue.shift() : undefined;
    if (job === undefined) { return; }
    const id = nextId++;
    const seconds = Math.round(timeoutMs / 100) / 10;
    current = { id, job, timer: setTimeout(() => crash(`the render took longer than ${seconds} s and was stopped`), timeoutMs) };
    child ??= start();
    sendCurrent();
  };

  return {
    render(definition) {
      return new Promise<SoundRender>((resolve, reject) => {
        queue.push({ definition, resolve, reject });
        next();
      });
    },
    dispose() {
      const ended = stop();
      const waiting = [...(current === undefined ? [] : [current.job]), ...queue.splice(0)];
      if (current !== undefined) { clearTimeout(current.timer); }
      current = undefined;
      for (const job of waiting) { job.reject(failure("the sound renderer was shut down")); }
      return ended;
    },
  };
}
