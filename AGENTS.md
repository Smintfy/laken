# Laken workspace

A pnpm workspace run with Turborepo. Apps live in `apps/`, shared packages in `packages/`.

- `apps/editor`: the Laken editor, a Next.js app (package `@laken/editor`).
- `packages/engine`: the art engine (`@laken/engine`). It has no build step: its `exports` point at TypeScript source, which Turbopack compiles and Node runs with types stripped. Code outside the engine imports only the paths `exports` lists.
- `packages/ui`: the design system (`@laken/ui`), source-only like the engine. Every file under `src/components`, `src/lib` and `src/hooks` is public: import `@laken/ui/components/ui/button`, `@laken/ui/components/icons`, `@laken/ui/lib/utils`. `src/components/ui` holds the shadcn components, and the shadcn CLI writes new ones there, run from `apps/editor` or `packages/ui`. `tokens.css` holds the light and dark theme as plain custom properties, which a static page can load. `globals.css` is the Tailwind layer an app imports: it imports `tokens.css`, adds the theme mapping, the Laken utilities and the base styles, and points Tailwind at the package's classes. Each app loads its own font into `--font-sans`. `@laken/ui/guards/*` are checks an app's tests run on its own files. `cn` merges classes from tables compiled ahead of time: after a change to `cn.config.ts` or to the `cn` version, run `pnpm --filter @laken/ui cn-tables` to rewrite `src/lib/cn-tables.ts`, which is committed. A test fails while it is stale.
- `packages/laken`: the `@smintfy/laken` package a game developer runs with `npx @smintfy/laken`; the command it installs is `laken`. Its `package.json` stays private so that npm refuses to publish this folder: the tarball `pnpm package` builds is what gets published, and its manifest has no `private`. Its launcher (`src/`) is compiled with esbuild, together with the editor's host and the engine child, into `dist/`, beside the editor's standalone server. `pnpm package` builds the tarball into `packages/laken/out/`, running its own `next build` into `apps/editor/.next-package`, which leaves the editor's `.next` alone. `pnpm --filter @smintfy/laken smoke <tarball> [npm|pnpm|npx] [--stop sigterm|ctrl-c]` proves a tarball in an empty folder outside the repo; it is not part of `pnpm test`.
- `packages/tsconfig` and `packages/oxlint-config`: the TypeScript and oxlint config the editor, the engine and the design system share.

Run these from the repo root: `pnpm dev`, `pnpm build`, `pnpm start`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm package`, `pnpm bench`.

- `dev` and `start` run the editor directly, and `bench` runs the engine's bench, so arguments and environment variables reach them untouched (`pnpm dev -p 4000`).
- `build`, `lint`, `typecheck`, `test` and `package` run through `turbo run` and are cached. Turborepo passes a task only the environment variables `turbo.json` names, so a variable a task newly reads must be added there. Arguments for the task go after `--`, for example `pnpm lint -- --fix`.
- A task that depends on `transit` misses the cache when a workspace package it depends on changes, though those packages have no build.
- `turbo.json` runs one task at a time: `next build` deletes and rewrites `.next/types`, which `lint` and `typecheck` read.

Before any Next.js work, read and follow [`apps/editor/AGENTS.md`](apps/editor/AGENTS.md). The editor's Next.js version differs from what you may know, and its docs are in `apps/editor/node_modules/next/dist/docs/`.
