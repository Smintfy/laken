# Laken

Laken is a pixel-art studio on a node board. You run it from your game's folder, prompt a drawing model for sprites, scenes and animations, and export the finished art into the game as PNG files with their frame data. A coding agent can steer the board over MCP.

The [docs](apps/web/content/README.md) cover setup, agents, export, configuration and security. Laken needs Node.js 26 or later.

In your game's folder, run:

```bash
npx laken init
npx laken
```

The `laken` package is not on npm yet. [Getting started](apps/web/content/getting-started.md) says how to build it from this repository.

## Work on Laken

This repository is a pnpm workspace run with Turborepo:

| Folder | Package | What it holds |
| --- | --- | --- |
| `apps/editor` | `@laken/editor` | The Laken editor, a Next.js app |
| `apps/web` | `@laken/web` | The website, with the landing page and the docs |
| `packages/engine` | `@laken/engine` | The art engine |
| `packages/ui` | `@laken/ui` | The design system |
| `packages/laken` | `laken` | The package behind `npx laken` |
| `packages/tsconfig`, `packages/oxlint-config` | | The shared TypeScript and oxlint config |

Run these commands from the repository root:

```bash
pnpm install
pnpm dev        # the editor on http://localhost:3217
pnpm dev:web    # the website on http://localhost:3218
pnpm test
pnpm package    # builds the laken package into packages/laken/out/
```

`pnpm dev` keeps projects in `~/.laken`, or in `.laken-data` at the root of a git worktree, so a worktree never changes your real projects. The repository's `.mcp.json` and `.codex/config.toml` connect an agent to `pnpm dev`.

To prove a built package in an empty folder outside the repository, run the smoke test from the repository root. It needs the tarball's absolute path:

```bash
pnpm --filter laken smoke "$PWD/packages/laken/out/laken-0.1.0.tgz" npm
```

The smoke test also takes `pnpm` or `npx` in place of `npm`. It is not part of `pnpm test`.

## License

MIT. See [LICENSE](LICENSE).
