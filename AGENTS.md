# Laken workspace

A pnpm workspace. Apps live in `apps/`, shared packages in `packages/`.

- `apps/editor`: the Laken editor, a Next.js app (package `@laken/editor`).

Run these from the repo root: `pnpm dev`, `pnpm build`, `pnpm start`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm bench`.

Before any Next.js work, read and follow [`apps/editor/AGENTS.md`](apps/editor/AGENTS.md). The editor's Next.js version differs from what you may know, and its docs are in `apps/editor/node_modules/next/dist/docs/`.
