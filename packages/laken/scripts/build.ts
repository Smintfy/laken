// Builds the laken package's tarball in out/: the launcher, the host and the engine child compiled
// to one file each, and the editor's standalone server, made flat for npm pack. `pnpm package` runs it.
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { build } from "esbuild";
import type { Metafile, Plugin } from "esbuild";
import { z } from "zod";

const HERE = dirname(import.meta.dirname);
const REPO = dirname(dirname(HERE));
const EDITOR = join(REPO, "apps/editor");
const ENGINE = join(REPO, "packages/engine");
const OUT = join(HERE, "out");
const STAGE = join(OUT, "laken");
const SERVER = join(STAGE, "server");
const APP = join(SERVER, "apps/editor");
const DIST_DIR = ".next-package";
const STANDALONE = join(EDITOR, DIST_DIR, "standalone");

/** Fails the build when the tarball grows past it, so growth is a decision. */
const PACKED_BUDGET = 6 * 1024 * 1024;
const SHIPPED = new Set(["package.json", "README.md", "LICENSE", "THIRD_PARTY_NOTICES.md", "bin", "dist", "server"]);
const COMPILED = new Set(["launcher.js", "host.js", "child.js"]);

const log = (line: string) => { process.stdout.write(`${line}\n`); };

class BuildError extends Error {}

function expect(ok: boolean, problem: string): void {
  if (!ok) { throw new BuildError(problem); }
}

const ranges = z.record(z.string(), z.string()).optional();
const manifestSchema = z.looseObject({ dependencies: ranges, peerDependencies: ranges, optionalDependencies: ranges });
type Manifest = z.output<typeof manifestSchema>;

const readManifest = (path: string): Manifest => manifestSchema.parse(JSON.parse(readFileSync(path, "utf8")));

const names = (record: Record<string, string> | undefined): Array<string> => Object.keys(record ?? {});

// next build writes next-env.d.ts for the folder it builds into, and the editor's typecheck reads it.
function nextBuild(): void {
  const declarations = join(EDITOR, "next-env.d.ts");
  const kept = existsSync(declarations) ? readFileSync(declarations) : null;
  try {
    const run = spawnSync(join(EDITOR, "node_modules/.bin/next"), ["build"], {
      cwd: EDITOR,
      stdio: "inherit",
      // __NEXT_PROCESSED_ENV: Next applies none of the editor's .env files, so no developer's local setting is built in.
      env: { ...process.env, LAKEN_PACKAGE_BUILD: "1", __NEXT_PROCESSED_ENV: "true", NEXT_TELEMETRY_DISABLED: "1" },
    });
    expect(run.status === 0, `next build failed (${run.status ?? run.signal})`);
  } finally {
    if (kept === null) { rmSync(declarations, { force: true }); } else { writeFileSync(declarations, kept); }
  }
}

const CHILD_CLIENT = join(ENGINE, "src/runtime/child-client.ts");

/** The package's own modules in the places host-entry.ts and child-entry.ts take from source. */
const packaged: Plugin = {
  name: "laken-package-modules",
  setup(on) {
    on.onResolve({ filter: /^\.\/child-entry\.ts$/ }, (args) => (args.importer === CHILD_CLIENT ? { path: join(ENGINE, "src/runtime/child-entry.package.ts") } : undefined));
  },
};

const inputsOf = (meta: Metafile, output: string): Array<string> => Object.keys(meta.outputs[relative(REPO, join(STAGE, "dist", output))]?.inputs ?? {}).map((input) => join(REPO, input));

async function compile(): Promise<Metafile> {
  const { metafile } = await build({
    entryPoints: { launcher: join(HERE, "src/main.ts"), host: join(EDITOR, "src/host/main.ts"), child: join(ENGINE, "src/runtime/child.ts") },
    outdir: join(STAGE, "dist"),
    absWorkingDir: REPO,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node26",
    external: ["sharp"],
    plugins: [packaged],
    metafile: true,
    logLevel: "warning",
    // Bundled CommonJS calls require, which an ES module lacks.
    banner: { js: "import { createRequire as __lakenRequire } from 'node:module'; const require = __lakenRequire(import.meta.url);" },
  });
  const host = inputsOf(metafile, "host.js");
  const child = inputsOf(metafile, "child.js");
  expect(host.includes(join(ENGINE, "src/runtime/child-entry.package.ts")) && !host.includes(join(ENGINE, "src/runtime/child-entry.ts")), "host.js does not take its engine child from child-entry.package.ts");
  expect(!Object.keys(metafile.inputs).some((input) => input.endsWith("host-entry.ts")), "a compiled file includes host-entry.ts, which reads the current folder");
  expect(["guide.md", "lighting.md", "reference.md"].every((doc) => host.includes(join(ENGINE, "src/docs", doc))), "host.js does not inline the engine's three docs");
  const strays = child.filter((input) => !input.startsWith(join(ENGINE, "src")) && !/\/node_modules\/\.pnpm\/(acorn|fflate)@/.test(input));
  expect(strays.length === 0, `child.js may hold only the engine and acorn and fflate, and holds ${strays.join(", ")}`);
  return metafile;
}

function packageNames(folder: string): Array<string> {
  return readdirSync(folder).flatMap((name) => (name.startsWith("@") ? readdirSync(join(folder, name)).map((inner) => `${name}/${inner}`) : [name]));
}

/** sharp is the package's own dependency, so each machine installs the binary it needs. */
const leftToInstall = (name: string) => name === "sharp" || name.startsWith("@img/");

const LICENSE_FILE = /^(licen[cs]e|copying|notice)(\.|-|$)/i;

/**
 * pnpm's trace is links into its store, which npm pack drops: each package becomes a plain folder of
 * one node_modules. Two versions of a package cannot share it, so they stop the build.
 */
function flatten(): Array<string> {
  const store = join(STANDALONE, "node_modules/.pnpm");
  const traced = new Map<string, string>();
  for (const entry of readdirSync(store)) {
    if (entry === "node_modules") { continue; }
    for (const name of packageNames(join(store, entry, "node_modules"))) {
      if (lstatSync(join(store, entry, "node_modules", name)).isSymbolicLink()) { continue; }
      const had = traced.get(name);
      if (had !== undefined) { throw new BuildError(`The server's trace holds two copies of ${name}, ${had} and ${entry}, and one flat node_modules cannot hold both.`); }
      traced.set(name, entry);
    }
  }
  const manifest = (name: string) => readManifest(join(store, traced.get(name) ?? "", "node_modules", name, "package.json"));
  const roots = packageNames(join(STANDALONE, "apps/editor/node_modules"));
  const kept = new Set<string>();
  const visit = (name: string) => {
    if (kept.has(name) || !traced.has(name) || leftToInstall(name)) { return; }
    kept.add(name);
    const { dependencies, peerDependencies, optionalDependencies } = manifest(name);
    for (const needed of [...names(dependencies), ...names(peerDependencies), ...names(optionalDependencies)]) { visit(needed); }
  };
  for (const root of roots) { visit(root); }
  for (const name of kept) {
    const entry = traced.get(name) ?? "";
    const to = join(SERVER, "node_modules", name);
    cpSync(join(store, entry, "node_modules", name), to, { recursive: true, verbatimSymlinks: true });
    // The trace keeps what runs: a package's license comes back from the store it was traced from.
    const source = join(REPO, "node_modules/.pnpm", entry, "node_modules", name);
    for (const file of readdirSync(source).filter((f) => LICENSE_FILE.test(f) && !existsSync(join(to, f)))) { cpSync(join(source, file), join(to, file)); }
  }
  const dropped = [...traced.keys()].filter((name) => !kept.has(name)).toSorted();
  log(`server: ${kept.size} packages, left out ${dropped.join(", ")}`);
  return [...kept].toSorted();
}

function assembleServer(): Array<string> {
  const app = join(STANDALONE, "apps/editor");
  mkdirSync(APP, { recursive: true });
  cpSync(join(app, "server.js"), join(APP, "server.js"));
  // The package is ESM; Next's server.js is CommonJS.
  writeFileSync(join(APP, "package.json"), `${JSON.stringify({ type: "commonjs" }, null, 2)}\n`);
  cpSync(join(app, DIST_DIR), join(APP, DIST_DIR), { recursive: true, verbatimSymlinks: true });
  // new Worker(new URL("./worker.ts", ...)) makes Turbopack emit the engine's worker source as a media
  // file too, which no chunk loads: the worker runs from its turbopack-worker chunk.
  cpSync(join(EDITOR, DIST_DIR, "static"), join(APP, DIST_DIR, "static"), { recursive: true, filter: (from) => !(from.includes(`${sep}static${sep}media${sep}`) && /\.tsx?$/.test(from)) });
  if (existsSync(join(EDITOR, "public"))) { cpSync(join(EDITOR, "public"), join(APP, "public"), { recursive: true }); }
  return flatten();
}

function writeManifest(): void {
  const source = readManifest(join(HERE, "package.json"));
  const pinned = readManifest(join(EDITOR, "package.json")).dependencies?.sharp;
  const ours = source.dependencies?.sharp;
  expect(pinned !== undefined && /^\d+\.\d+\.\d+$/.test(pinned) && ours === pinned, `The package must pin sharp to the exact version the editor uses (${pinned}), and pins ${ours}.`);
  const shipped = ["name", "version", "description", "private", "license", "type", "bin", "files", "engines", "dependencies"];
  writeFileSync(join(STAGE, "package.json"), `${JSON.stringify(Object.fromEntries(shipped.flatMap((key) => (key in source ? [[key, source[key]]] : []))), null, 2)}\n`);
  cpSync(join(HERE, "bin"), join(STAGE, "bin"), { recursive: true });
}

function problemWith(path: string): string | null {
  const rel = relative(STAGE, path);
  const parts = rel.split(sep);
  const name = parts.at(-1) ?? "";
  if (lstatSync(path).isSymbolicLink()) { return "a symbolic link, which npm pack drops"; }
  if (!SHIPPED.has(parts[0])) { return "not part of the package"; }
  if (/\.[cm]?tsx?$/.test(name) && !/\.d\.[cm]?ts$/.test(name)) { return "TypeScript source"; }
  if (name.startsWith(".env")) { return "an env file"; }
  if (/\.(node|dylib|so|dll|exe)$/.test(name) || parts.some((part, i) => part === "@img" || part === "sharp" || (parts[i - 1] === "@next" && part.startsWith("swc-")))) { return "a platform binary, or the package that holds one"; }
  if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(name) || parts.includes("__tests__")) { return "a test file"; }
  if (parts[0] === "dist" && !COMPILED.has(rel.slice("dist/".length))) { return "not one of the compiled files"; }
  return null;
}

function walkAll(dir: string): Array<string> {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() && !entry.isSymbolicLink() ? walkAll(path) : [path];
  });
}

function guard(): Array<string> {
  const files = walkAll(STAGE);
  const problems = files.flatMap((path) => {
    const problem = problemWith(path);
    return problem === null ? [] : [`${relative(STAGE, path)}: ${problem}`];
  });
  if (problems.length > 0) { throw new BuildError(`The package may not ship:\n  ${problems.slice(0, 40).join("\n  ")}${problems.length > 40 ? `\n  and ${problems.length - 40} more` : ""}`); }
  return files.map((path) => relative(STAGE, path));
}

const packedSchema = z.tuple([z.object({ filename: z.string(), size: z.number(), unpackedSize: z.number(), files: z.array(z.object({ path: z.string(), size: z.number() })) })]);
type Packed = z.output<typeof packedSchema>[0];

function pack(staged: ReadonlyArray<string>): Packed {
  const text = execFileSync("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", OUT], { cwd: STAGE, encoding: "utf8" });
  const [packed] = packedSchema.parse(JSON.parse(text));
  const inTarball = new Set(packed.files.map((file) => file.path));
  const lost = staged.filter((path) => !inTarball.has(path.split(sep).join("/")));
  expect(lost.length === 0, `npm pack left out ${lost.length} files: ${lost.slice(0, 10).join(", ")}`);
  expect(packed.size <= PACKED_BUDGET, `The tarball is ${packed.size} bytes, past its budget of ${PACKED_BUDGET}. Trim it, or raise PACKED_BUDGET in scripts/build.ts.`);
  return packed;
}

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

function summarize(packed: Packed): void {
  const folders = new Map<string, { files: number; bytes: number }>();
  for (const { path, size } of packed.files) {
    const parts = path.split("/");
    const top = parts.length === 1 ? parts[0] : parts[0] === "server" ? parts.slice(0, parts[1] === "node_modules" ? 3 : 2).join("/") : parts[0];
    const had = folders.get(top) ?? { files: 0, bytes: 0 };
    folders.set(top, { files: had.files + 1, bytes: had.bytes + size });
  }
  log(`\n${join(OUT, packed.filename)}: ${mb(packed.size)} packed, ${mb(packed.unpackedSize)} unpacked, ${packed.files.length} files`);
  for (const [folder, { files, bytes }] of [...folders].toSorted(([a], [b]) => (a < b ? -1 : 1))) { log(`  ${folder.padEnd(44)} ${String(files).padStart(5)} files  ${mb(bytes).padStart(8)}`); }
}

try {
  rmSync(OUT, { recursive: true, force: true });
  nextBuild();
  expect(existsSync(join(STANDALONE, "apps/editor/server.js")), `next build wrote no standalone server in ${STANDALONE}`);
  await compile();
  assembleServer();
  writeManifest();
  summarize(pack(guard()));
} catch (error) {
  if (!(error instanceof BuildError)) { throw error; }
  process.stderr.write(`\n ⨯ ${error.message}\n`);
  process.exit(1);
}
