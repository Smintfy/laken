# Laken workspace

A pnpm workspace run with Turborepo. Apps live in `apps/`, shared packages in `packages/`.

- `apps/editor`: the Laken editor, a Next.js app (package `@laken/editor`).

Run these from the repo root: `pnpm dev`, `pnpm build`, `pnpm start`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm bench`.

- `dev`, `start` and `bench` run the editor directly, so arguments and environment variables reach it untouched (`pnpm dev -p 4000`).
- `build`, `lint`, `typecheck` and `test` run through `turbo run` and are cached. Turborepo passes a task only the environment variables `turbo.json` names, so a variable a task newly reads must be added there. Arguments for the task go after `--`, for example `pnpm lint -- --fix`.
- `turbo.json` runs one task at a time: `next build` deletes and rewrites `.next/types`, which `lint` and `typecheck` read.

Before any Next.js work, read and follow [`apps/editor/AGENTS.md`](apps/editor/AGENTS.md). The editor's Next.js version differs from what you may know, and its docs are in `apps/editor/node_modules/next/dist/docs/`.
