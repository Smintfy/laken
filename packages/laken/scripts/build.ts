// Builds the laken package's tarball in out/: the launcher, the host, the engine child and the sound
// child compiled to one file each, and the editor's standalone server, made flat for npm pack. `pnpm package` runs it.
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { build } from "esbuild";
import type { Metafile } from "esbuild";
import { z } from "zod";
import { ENGINE, REQUIRE_BANNER, SOUND, packaged } from "./package-modules.ts";

const HERE = dirname(import.meta.dirname);
const REPO = dirname(dirname(HERE));
const EDITOR = join(REPO, "apps/editor");
const OUT = join(HERE, "out");
const STAGE = join(OUT, "laken");
const SERVER = join(STAGE, "server");
const APP = join(SERVER, "apps/editor");
const DIST_DIR = ".next-package";
const STANDALONE = join(EDITOR, DIST_DIR, "standalone");
const STYLESHEET = join(REPO, "packages/ui/src/styles/globals.css");
/** One license file per font the editor loads from Google Fonts, named after its family. */
const FONT_LICENSES = join(HERE, "licenses");

/** Fails the build when the tarball grows past it, so growth is a decision. */
const PACKED_BUDGET = 6 * 1024 * 1024;
const SHIPPED = new Set(["package.json", "README.md", "LICENSE", "THIRD_PARTY_NOTICES.md", "bin", "dist", "server"]);
const COMPILED = ["launcher.js", "host.js", "child.js", "sound-child.js"];
/** The packages npm installs beside Laken, so each machine gets the native binary it needs, each pinned to the version the workspace package that uses it pins. */
const INSTALLED = [{ name: "sharp", pinnedBy: EDITOR }, { name: "node-web-audio-api", pinnedBy: SOUND }];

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

const inputsOf = (meta: Metafile, output: string): Array<string> => Object.keys(meta.outputs[relative(REPO, join(STAGE, "dist", output))]?.inputs ?? {}).map((input) => join(REPO, input));

async function compile(): Promise<Metafile> {
  const { metafile } = await build({
    entryPoints: { launcher: join(HERE, "src/main.ts"), host: join(EDITOR, "src/host/main.ts"), child: join(ENGINE, "src/runtime/child.ts"), "sound-child": join(SOUND, "src/runtime/child.ts") },
    outdir: join(STAGE, "dist"),
    absWorkingDir: REPO,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node26",
    external: INSTALLED.map(({ name }) => name),
    plugins: [packaged],
    metafile: true,
    logLevel: "warning",
    banner: REQUIRE_BANNER,
  });
  const host = inputsOf(metafile, "host.js");
  const child = inputsOf(metafile, "child.js");
  expect(host.includes(join(ENGINE, "src/runtime/child-entry.package.ts")) && !host.includes(join(ENGINE, "src/runtime/child-entry.ts")), "host.js does not take its engine child from child-entry.package.ts");
  expect(!Object.keys(metafile.inputs).some((input) => input.endsWith("host-entry.ts")), "a compiled file includes host-entry.ts, which reads the current folder");
  expect(["guide.md", "lighting.md", "reference.md"].every((doc) => host.includes(join(ENGINE, "src/docs", doc))), "host.js does not inline the engine's three docs");
  const strays = child.filter((input) => !input.startsWith(join(ENGINE, "src")) && !/\/node_modules\/\.pnpm\/(acorn|fflate)@/.test(input));
  expect(strays.length === 0, `child.js may hold only the engine and acorn and fflate, and holds ${strays.join(", ")}`);
  const soundStrays = inputsOf(metafile, "sound-child.js").filter((input) => !input.startsWith(join(SOUND, "src")) && !/\/node_modules\/\.pnpm\/(@web-kits\+audio|zod)@/.test(input));
  expect(soundStrays.length === 0, `sound-child.js may hold only the sound package and @web-kits/audio and zod, and holds ${soundStrays.join(", ")}`);
  expect(host.includes(join(SOUND, "src/runtime/child-entry.package.ts")) && !host.includes(join(SOUND, "src/runtime/child-entry.ts")), "host.js does not take its sound child from child-entry.package.ts");
  expect(host.includes(join(SOUND, "src/docs/guide.md")), "host.js does not inline the sound guide");
  return metafile;
}

function packageNames(folder: string): Array<string> {
  return readdirSync(folder).flatMap((name) => (name.startsWith("@") ? readdirSync(join(folder, name)).map((inner) => `${name}/${inner}`) : [name]));
}

const leftToInstall = (name: string) => INSTALLED.some((dependency) => dependency.name === name) || name.startsWith("@img/");

const LICENSE_FILE = /^(licen[cs]e|copying|notice)(\.|-|$)/i;

/**
 * pnpm's trace is links into its store, which npm pack drops: each package becomes a plain folder of
 * one node_modules. Two versions of a package cannot share it, so they stop the build.
 */
function flatten(): Map<string, string> {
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
  const copied = new Map<string, string>();
  for (const name of [...kept].toSorted()) {
    const entry = traced.get(name) ?? "";
    const to = join(SERVER, "node_modules", name);
    cpSync(join(store, entry, "node_modules", name), to, { recursive: true, verbatimSymlinks: true });
    copied.set(to, join(REPO, "node_modules/.pnpm", entry, "node_modules", name));
  }
  const dropped = [...traced.keys()].filter((name) => !kept.has(name)).toSorted();
  log(`server: ${kept.size} packages, left out ${dropped.join(", ")}`);
  return copied;
}

const configSchema = z.looseObject({ outputFileTracingRoot: z.string().optional(), repoRoot: z.string().optional(), turbopack: z.looseObject({ root: z.string().optional() }).optional() });
const serverFilesSchema = z.looseObject({ config: z.unknown(), appDir: z.string().optional() });

/**
 * Next writes the folders it built from into the server's config: outputFileTracingRoot, repoRoot and
 * turbopack.root, and appDir beside it in required-server-files.json. Only next build and next dev
 * read them, and they name the build machine's folders.
 */
function withoutBuildFolders(config: unknown): object {
  const { outputFileTracingRoot: _traced, repoRoot: _repo, turbopack, ...rest } = configSchema.parse(config);
  if (turbopack === undefined) { return rest; }
  const { root: _root, ...kept } = turbopack;
  return { ...rest, turbopack: kept };
}

const CONFIG_LINE = /^const nextConfig = (.*)$/m;

function copyServerConfig(app: string): void {
  const server = readFileSync(join(app, "server.js"), "utf8");
  const line = CONFIG_LINE.exec(server);
  if (line === null) { throw new BuildError("The standalone server.js holds no `const nextConfig = ...` line, so the build cannot take the build machine's folders out of it."); }
  writeFileSync(join(APP, "server.js"), server.replace(CONFIG_LINE, () => `const nextConfig = ${JSON.stringify(withoutBuildFolders(JSON.parse(line[1])))}`));
  const manifest = join(DIST_DIR, "required-server-files.json");
  const { config, appDir: _app, ...files } = serverFilesSchema.parse(JSON.parse(readFileSync(join(app, manifest), "utf8")));
  writeFileSync(join(APP, manifest), JSON.stringify({ ...files, config: withoutBuildFolders(config) }));
}

function assembleServer(): Map<string, string> {
  const app = join(STANDALONE, "apps/editor");
  mkdirSync(APP, { recursive: true });
  // The package is ESM; Next's server.js is CommonJS.
  writeFileSync(join(APP, "package.json"), `${JSON.stringify({ type: "commonjs" }, null, 2)}\n`);
  cpSync(join(app, DIST_DIR), join(APP, DIST_DIR), { recursive: true, verbatimSymlinks: true });
  copyServerConfig(app);
  // new Worker(new URL("./worker.ts", ...)) makes Turbopack emit the engine's worker source as a media
  // file too, which no chunk loads: the worker runs from its turbopack-worker chunk.
  // Browser source maps are built only to list what the browser chunks hold (notices), and hold the source.
  cpSync(join(EDITOR, DIST_DIR, "static"), join(APP, DIST_DIR, "static"), { recursive: true, filter: (from) => !from.endsWith(".map") && !(from.includes(`${sep}static${sep}media${sep}`) && /\.tsx?$/.test(from)) });
  if (existsSync(join(EDITOR, "public"))) { cpSync(join(EDITOR, "public"), join(APP, "public"), { recursive: true }); }
  return flatten();
}

const packageSchema = z.looseObject({ name: z.string().optional(), version: z.string().optional(), license: z.unknown().optional() });
type Named = { name: string; version: string | undefined; license: unknown };
const named = new Map<string, Named | null>();

function namedPackage(dir: string): Named | null {
  const known = named.get(dir);
  if (known !== undefined) { return known; }
  const path = join(dir, "package.json");
  const parsed = existsSync(path) ? packageSchema.safeParse(JSON.parse(readFileSync(path, "utf8"))) : null;
  const found = parsed?.success === true && parsed.data.name !== undefined ? { name: parsed.data.name, version: parsed.data.version, license: parsed.data.license } : null;
  named.set(dir, found);
  return found;
}

/** The package a file under node_modules belongs to: the nearest folder above it with a named package.json, which finds the packages Next vendors too. */
function packageOf(file: string): string | null {
  for (let dir = dirname(file); dir.includes(`${sep}node_modules${sep}`); dir = dirname(dir)) {
    if (namedPackage(dir) !== null) { return dir; }
  }
  return null;
}

const mapSchema = z.object({ sources: z.array(z.string()).optional(), sections: z.array(z.object({ map: z.object({ sources: z.array(z.string()).optional() }) })).optional() });

const TURBOPACK_ROOT = "turbopack:///[project]/";

function mapSources(map: string): Array<string> {
  const { sources = [], sections = [] } = mapSchema.parse(JSON.parse(readFileSync(map, "utf8")));
  return [...sources, ...sections.flatMap((section) => section.map.sources ?? [])].flatMap((source) => {
    try {
      const path = decodeURIComponent(source);
      // Turbopack names a browser chunk's sources from the root it builds, which is the repository.
      return [path.startsWith(TURBOPACK_ROOT) ? join(REPO, path.slice(TURBOPACK_ROOT.length)) : resolve(dirname(map), path)];
    } catch {
      return [];
    }
  });
}

/**
 * Every third-party package whose code the tarball holds, by the folder it came from, with where it
 * ships: inlined by esbuild, compiled by Turbopack into the editor's chunks (their source maps list
 * each file), or copied into server/node_modules, with the packages Next vendors inside it.
 */
function shippedPackages(meta: Metafile, copied: ReadonlyMap<string, string>): Map<string, Set<string>> {
  const shipped = new Map<string, Set<string>>();
  const add = (file: string, where: string) => {
    const dir = packageOf(file);
    if (dir !== null) { shipped.set(dir, (shipped.get(dir) ?? new Set()).add(where)); }
  };
  for (const output of COMPILED) { for (const input of inputsOf(meta, output)) { add(input, `dist/${output}`); } }
  for (const [folder, where] of [["server", "the server's chunks"], ["static", "the browser's chunks"]]) {
    for (const map of walkAll(join(EDITOR, DIST_DIR, folder)).filter((path) => path.endsWith(".map"))) {
      for (const source of mapSources(map)) { add(source, where); }
    }
  }
  // Tailwind compiles the stylesheet's imports into the CSS, and the CSS's source map names no sources.
  for (const name of stylesheetPackages()) { add(join(installed(dirname(STYLESHEET), name), "package.json"), "the browser's stylesheet"); }
  for (const [copy, source] of copied) {
    for (const manifest of walkAll(copy).filter((path) => path.endsWith(`${sep}package.json`))) {
      const dir = join(source, relative(copy, dirname(manifest)));
      if (namedPackage(dir) === null) { continue; }
      shipped.set(dir, (shipped.get(dir) ?? new Set()).add("server/node_modules"));
      // The trace keeps what runs: a package's license comes back from the store it was traced from.
      for (const file of readdirSync(dir).filter((f) => LICENSE_FILE.test(f) && !existsSync(join(dirname(manifest), f)))) { cpSync(join(dir, file), join(dirname(manifest), file)); }
    }
  }
  return shipped;
}

function stylesheetPackages(): Array<string> {
  const imports = [...readFileSync(STYLESHEET, "utf8").matchAll(/@import\s+["']([^"'.][^"']*)["']/g)].map((match) => match[1]);
  return imports.map((spec) => spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/"));
}

/** The folder a package resolves to from a file's folder, the way Node and Tailwind look it up. */
function installed(from: string, name: string): string {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", name);
    if (existsSync(candidate)) { return realpathSync(candidate); }
    expect(dir !== dirname(dir), `${name}, which ${STYLESHEET} imports, is not installed.`);
  }
}

/** The families the editor loads with next/font/google, whose files the build downloads and ships. */
function googleFonts(): Array<string> {
  const sources = walkAll(join(EDITOR, "src")).filter((path) => /\.tsx?$/.test(path)).map((path) => readFileSync(path, "utf8"));
  const families = sources.flatMap((text) => [...text.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']next\/font\/google["']/g)].flatMap((match) => match[1].split(",").map((name) => name.trim().split(/\s+as\s+/)[0]).filter(Boolean)));
  const shipsFonts = walkAll(join(EDITOR, DIST_DIR, "static")).some((path) => /\.(woff2?|ttf|otf)$/.test(path));
  expect(!shipsFonts || families.length > 0, "The editor's build holds font files, but the editor loads no font with next/font/google, so the build cannot name their license.");
  for (const family of families) {
    expect(existsSync(join(FONT_LICENSES, `${family}.txt`)), `The package ships the font ${family}, which the editor loads from Google Fonts. Add its license as packages/laken/licenses/${family}.txt.`);
  }
  return [...new Set(families)].toSorted();
}

function licenseOf(dir: string, declared: unknown): string {
  const files = readdirSync(dir).filter((file) => LICENSE_FILE.test(file)).toSorted();
  if (files.length > 0) { return files.map((file) => readFileSync(join(dir, file), "utf8").trim()).join("\n\n"); }
  return `The package holds no license file. Its package.json gives its license as ${JSON.stringify(declared ?? "nothing")}.`;
}

function writeNotices(meta: Metafile, copied: ReadonlyMap<string, string>): number {
  const shipped = [...shippedPackages(meta, copied)].map(([dir, where]) => ({ dir, where, ...(namedPackage(dir) ?? { name: dir, version: undefined, license: undefined }) }));
  const entries = shipped.toSorted((a, b) => (a.name === b.name ? a.dir.localeCompare(b.dir) : a.name < b.name ? -1 : 1)).map(({ dir, where, name, version, license }) => [
    `## ${name}${version === undefined ? "" : ` ${version}`}`,
    "",
    `In ${[...where].toSorted().join(", ")}.`,
    "",
    "```",
    licenseOf(dir, license),
    "```",
  ].join("\n"));
  writeFileSync(join(STAGE, "THIRD_PARTY_NOTICES.md"), [
    "# Third-party notices",
    "",
    "The laken package holds code from the projects below. The build lists them from what it ships: the files esbuild inlines into dist/, the source maps of the editor's server and browser chunks, the packages the stylesheet imports, the packages copied into server/node_modules, and the fonts the editor loads from Google Fonts.",
    "",
    "## Laken's engine",
    "",
    "Laken's engine (dist/child.js, dist/host.js and the editor's chunks) was derived from a project under this notice.",
    "",
    "```",
    readFileSync(join(ENGINE, "LICENSE"), "utf8").trim(),
    "```",
    "",
    ...entries.flatMap((entry) => [entry, ""]),
    ...googleFonts().flatMap((family) => [
      `## ${family.replaceAll("_", " ")} (font)`,
      "",
      "In the browser's fonts, server/apps/editor/.next-package/static/media.",
      "",
      "```",
      readFileSync(join(FONT_LICENSES, `${family}.txt`), "utf8").trim(),
      "```",
      "",
    ]),
    "## Installed by npm beside the package",
    "",
    "npm installs these with the laken package, as its dependencies, so that each machine gets the native binary it needs. The tarball holds none of their files, and each carries its own license.",
    "",
    ...INSTALLED.map(({ name, pinnedBy }) => {
      const found = namedPackage(realpathSync(join(pinnedBy, "node_modules", name)));
      return `- ${name} ${found?.version ?? ""}, under ${JSON.stringify(found?.license ?? "the license its package names")}`;
    }),
    "",
  ].join("\n"));
  cpSync(join(REPO, "LICENSE"), join(STAGE, "LICENSE"));
  cpSync(join(HERE, "README.md"), join(STAGE, "README.md"));
  return shipped.length;
}

function writeManifest(): void {
  const source = readManifest(join(HERE, "package.json"));
  for (const { name, pinnedBy } of INSTALLED) {
    const pinned = readManifest(join(pinnedBy, "package.json")).dependencies?.[name];
    const ours = source.dependencies?.[name];
    expect(pinned !== undefined && /^\d+\.\d+\.\d+$/.test(pinned) && ours === pinned, `The package must pin ${name} to the exact version ${relative(REPO, pinnedBy)} uses (${pinned}), and pins ${ours}.`);
  }
  const extra = names(source.dependencies).filter((name) => !INSTALLED.some((dependency) => dependency.name === name));
  expect(extra.length === 0, `The package's dependencies are installed by npm, not shipped, so each must be in INSTALLED in scripts/build.ts: ${extra.join(", ")}`);
  const shipped = ["name", "version", "description", "license", "author", "homepage", "repository", "bugs", "keywords", "type", "bin", "files", "engines", "publishConfig", "dependencies"];
  writeFileSync(join(STAGE, "package.json"), `${JSON.stringify(Object.fromEntries(shipped.flatMap((key) => (key in source ? [[key, source[key]]] : []))), null, 2)}\n`);
  cpSync(join(HERE, "bin"), join(STAGE, "bin"), { recursive: true });
}

const escaped = (text: string) => text.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`);
/** Bytes read as latin1, so a UTF-8 name is matched byte for byte in text and binary files alike. */
const asBytes = (text: string) => Buffer.from(text).toString("latin1");
const containing = (what: string, paths: Array<string>) => [...new Set(paths)].map((path) => ({ what, found: (bytes: string) => bytes.includes(asBytes(path)) }));
const userSegment = new RegExp(String.raw`[/\\]${escaped(asBytes(userInfo().username))}(?![\w.-])`);
const MACHINE: ReadonlyArray<{ what: string; found: (bytes: string) => boolean }> = [
  ...containing("the repository's root path", [REPO, realpathSync(REPO)]),
  ...containing("the builder's home folder", [homedir(), realpathSync(homedir())]),
  { what: "the builder's user name as a path segment", found: (bytes) => userSegment.test(bytes) },
];

/** What in a file would show the build machine's folders to everyone who installs the package. */
const namesMachine = (path: string): string | null => {
  const bytes = readFileSync(path, "latin1");
  return MACHINE.find(({ found }) => found(bytes))?.what ?? null;
};

function problemWith(path: string): string | null {
  const rel = relative(STAGE, path);
  const parts = rel.split(sep);
  const name = parts.at(-1) ?? "";
  if (lstatSync(path).isSymbolicLink()) { return "a symbolic link, which npm pack drops"; }
  if (!SHIPPED.has(parts[0])) { return "not part of the package"; }
  if (/\.[cm]?tsx?$/.test(name) && !/\.d\.[cm]?ts$/.test(name)) { return "TypeScript source"; }
  if (name.startsWith(".env")) { return "an env file"; }
  if (/\.(node|dylib|so|dll|exe)$/.test(name) || parts.some((part, i) => part === "@img" || INSTALLED.some((dependency) => dependency.name === part) || (parts[i - 1] === "@next" && part.startsWith("swc-")))) { return "a platform binary, or the package that holds one"; }
  if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(name) || parts.includes("__tests__")) { return "a test file"; }
  if (parts[0] === "dist" && !COMPILED.includes(rel.slice("dist/".length))) { return "not one of the compiled files"; }
  if (name.endsWith(".map") && mapSources(path).some((source) => /\.[cm]?tsx?$/.test(source))) { return "a source map of TypeScript, which holds the source"; }
  const machine = namesMachine(path);
  return machine === null ? null : `holds ${machine}`;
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
  const meta = await compile();
  const copied = assembleServer();
  writeManifest();
  log(`notices: ${writeNotices(meta, copied)} third-party packages`);
  summarize(pack(guard()));
} catch (error) {
  if (!(error instanceof BuildError)) { throw error; }
  process.stderr.write(`\n ⨯ ${error.message}\n`);
  process.exit(1);
}
