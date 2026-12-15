// Times what the studio asks of the engine, on the bundled examples.
//
//   pnpm bench                        this checkout
//   pnpm bench --compare <dir>        this checkout against another one, in alternating processes
//   pnpm bench --only grotto --runs 9 --work build,export
//
// Every number is a median of `--runs` timed calls after `--warmup` untimed ones, in ms.
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { EXAMPLES } from "../src/lib/engine/examples.ts";
import type { loadSource } from "../src/lib/engine/runtime/load.ts";
import type { Session } from "../src/lib/engine/runtime/session.ts";

/** The engine of the checkout being measured, which has this checkout's modules. */
interface Engine {
  Session: typeof Session;
  loadSource: typeof loadSource;
  EXAMPLES: typeof EXAMPLES;
}

const WORK = ["build", "edit", "load", "payload", "preview", "export"] as const;
type Work = (typeof WORK)[number];

const ABOUT: Record<Work, string> = {
  build: "build of the file",
  edit: "build after one small sprite is added or removed",
  load: "running the file, before anything is drawn",
  payload: "pixels, frames and painting steps of every asset",
  preview: "the upscaled PNGs Claude looks at (up to 4 assets)",
  export: "zip of every output file",
};

/** A change that touches no other asset: the cheapest rebuild there is. */
const LEAF = '\nsprite("bench_leaf", { w: 2, h: 2 }, rect(0, 0, 2, 2, "#f0f"))\n';

interface Counts {
  assets: number;
  errors: number;
  frames: number;
  steps: number;
  pixels: number;
}

interface Result {
  name: string;
  counts: Counts;
  /** Changes when any pixel of any asset does. */
  checksum: string;
  /** The very first build in this process, before the JIT has seen the engine. */
  first: number;
  ms: Record<Work, Array<number>>;
}

interface Report {
  root: string;
  results: Array<Result>;
}

function flag(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? undefined : process.argv[i + 1];
}

const here = resolve(import.meta.filename, "../..");
const root = resolve(flag("root") ?? here);
const runs = Number(flag("runs") ?? 5);
const warmup = Number(flag("warmup") ?? 2);
const only = flag("only")?.split(",");
const isWork = (w: string): w is Work => WORK.some((k) => k === w);
const work = (flag("work")?.split(",") ?? [...WORK]).map((w) => {
  if (!isWork(w)) { throw new Error(`unknown --work ${w}, expected some of ${WORK.join(",")}`); }
  return w;
});

/** A module of the checkout being measured. */
async function load<T>(path: string): Promise<T> {
  // oxlint-disable-next-line typescript/no-unsafe-return -- the checkout is picked at run time, so its modules have no static type
  return await import(pathToFileURL(resolve(root, path)).href);
}

const median = (xs: Array<number>): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const sum = (xs: Array<number>): number => xs.reduce((a, b) => a + b, 0);

function timed(f: () => void): number {
  (globalThis as { gc?: () => void }).gc?.();
  const t = performance.now();
  f();
  return performance.now() - t;
}

/** `warmup` untimed calls, then `runs` timed ones. */
function sample(f: (i: number) => void): Array<number> {
  for (let i = 0; i < warmup; i++) { f(i); }
  return Array.from({ length: runs }, (_, i) => timed(() => f(warmup + i)));
}

async function measure(): Promise<Report> {
  const engine: Engine = {
    ...(await load<Pick<Engine, "Session">>("src/lib/engine/runtime/session.ts")),
    ...(await load<Pick<Engine, "loadSource">>("src/lib/engine/runtime/load.ts")),
    ...(await load<Pick<Engine, "EXAMPLES">>("src/lib/engine/examples.ts")),
  };
  const quiet = { log() {}, info() {}, warn() {}, error() {}, debug() {} };

  const results: Array<Result> = [];
  for (const { name, source } of engine.EXAMPLES) {
    if (only && !only.includes(name)) { continue; }
    const loaded = (s: Session) => {
      const state = s.build;
      if (state.status !== "loaded") { throw new Error(`${name} did not load: ${state.error.message}`); }
      return state;
    };
    const built = (src: string) => loaded(new engine.Session(src));

    const session = new engine.Session(source);
    let state = loaded(session);
    const first = timed(() => { state = built(source); });
    const ok = state.assets.flatMap((a) => (a.result.ok ? [{ name: a.name, part: a.part, ...a.result }] : []));
    const counts: Counts = {
      assets: state.assets.length,
      errors: state.assets.length - ok.length + state.sheets.filter((s) => !s.result.ok).length,
      frames: sum(ok.map((a) => a.frames)),
      steps: sum(ok.map((a) => a.steps)),
      pixels: sum(ok.map((a) => a.w * a.h * Math.max(1, a.frames))),
    };
    const shown = ok.filter((a) => !a.part).sort((a, b) => b.w * b.h - a.w * a.h).slice(0, 4);

    const run: Record<Work, () => Array<number>> = {
      build: () => sample(() => built(source)),
      edit: () => sample((i) => built(i % 2 ? source : source + LEAF)),
      load: () => sample(() => engine.loadSource(source, "art.js", { trace: true, console: quiet })),
      payload: () => sample(() => { for (const a of ok) { if (!session.asset(a.name, true)) { throw new Error(`no payload for ${a.name}`); } } }),
      preview: () => sample(() => { for (const a of shown) { if (!session.preview(a.name).png.length) { throw new Error(`empty preview of ${a.name}`); } } }),
      export: () => sample(() => { if (session.exportAll().errors.length) { throw new Error(`${name} exported with errors`); } }),
    };
    const ms: Record<Work, Array<number>> = { build: [], edit: [], load: [], payload: [], preview: [], export: [] };
    for (const w of WORK) { if (work.includes(w)) { ms[w] = run[w](); } }
    results.push({ name, counts, checksum: ok.map((a) => a.hash).join(","), first, ms });
  }
  return { root, results };
}

const cell = (v: number) => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)).padStart(8);

function table(report: Report): string {
  const lines = [`${"".padEnd(17)}assets frames  steps${work.map((w) => w.padStart(8)).join("")}`];
  for (const r of report.results) {
    lines.push(`${r.name.padEnd(17)}${String(r.counts.assets).padStart(6)} ${String(r.counts.frames).padStart(6)} ${String(r.counts.steps).padStart(6)}${work.map((w) => cell(median(r.ms[w]))).join("")}`);
  }
  lines.push(`${"total".padEnd(38)}${work.map((w) => cell(sum(report.results.map((r) => median(r.ms[w]))))).join("")}`);
  const errors = sum(report.results.map((r) => r.counts.errors)), pixels = sum(report.results.map((r) => r.counts.pixels));
  lines.push("", `${report.results.length} files, ${errors} errors, ${pixels} pixels drawn per build, first builds in a new process ${sum(report.results.map((r) => r.first)).toFixed(0)} ms in all`);
  return lines.join("\n");
}

function child(dir: string): Report {
  const args = ["--expose-gc", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", import.meta.filename, "--json", "--root", dir, "--runs", String(runs), "--warmup", String(warmup), "--work", work.join(",")];
  if (only) { args.push("--only", only.join(",")); }
  const out = spawnSync(process.execPath, args, { encoding: "utf8", maxBuffer: 1 << 28 });
  if (out.status !== 0) { throw new Error(`benchmark of ${dir} failed:\n${out.stderr}`); }
  // oxlint-disable-next-line typescript/no-unsafe-return -- the child is this script, which prints a Report
  return JSON.parse(out.stdout);
}

/** Both checkouts in turn, `rounds` times, so drift on the machine lands on both. */
function compare(other: string, rounds: number): string {
  const sides = [resolve(other), root];
  const reports: Array<Array<Report>> = [[], []];
  for (let i = 0; i < rounds; i++) { sides.forEach((dir, k) => reports[k].push(child(dir))); }
  const names = reports[0][0].results.map((r) => r.name);
  const pooled = (k: number, name: string, w: Work) => reports[k].flatMap((rep) => rep.results.find((r) => r.name === name)?.ms[w] ?? []);
  const lines = [`before: ${sides[0]}`, `after:  ${sides[1]}`, `${rounds} rounds of ${runs} runs each, alternating`, ""];

  const differ = names.filter((n) => new Set(reports.flat().map((rep) => rep.results.find((r) => r.name === n)?.checksum)).size > 1);
  lines.push(differ.length ? `PIXELS DIFFER between the two checkouts in: ${differ.join(", ")}` : "Both checkouts draw the same pixels for every asset.", "");

  for (const w of work) {
    lines.push(`${w}: ${ABOUT[w]}`, `${"".padEnd(17)}  before   after  faster    range after`);
    let a = 0, b = 0;
    for (const n of names) {
      const xs = pooled(0, n, w), ys = pooled(1, n, w), ma = median(xs), mb = median(ys);
      a += ma;
      b += mb;
      lines.push(`${n.padEnd(17)}${cell(ma)}${cell(mb)}${(ma / mb).toFixed(1).padStart(7)}x   ${Math.min(...ys).toFixed(2)} to ${Math.max(...ys).toFixed(2)}`);
    }
    lines.push(`${"total".padEnd(17)}${cell(a)}${cell(b)}${(a / b).toFixed(1).padStart(7)}x`, "");
  }
  const first = (k: number) => median(reports[k].map((rep) => sum(rep.results.map((r) => r.first))));
  lines.push(`first builds in a new process, all files: ${first(0).toFixed(0)} ms before, ${first(1).toFixed(0)} ms after (${(first(0) / first(1)).toFixed(1)}x)`);
  return lines.join("\n");
}

const other = flag("compare");
if (other) { process.stdout.write(compare(other, Number(flag("rounds") ?? 3)) + "\n"); }
else {
  const report = await measure();
  process.stdout.write((process.argv.includes("--json") ? JSON.stringify(report) : table(report)) + "\n");
}
