# Laken's website

`apps/web` is the public website for Laken (`@laken/web`), a Next.js app. It has two parts:

- `/` is the landing page, drawn with `@laken/ui` in the editor's light theme.
- `/docs` is the user documentation. Each page is a Markdown file in [`content/`](content/), and the build renders every page to static HTML.

The site ships none of the editor's code. Its pages import the design system only. The art script below runs the engine, and one test reads the editor's and the launcher's code.

## Run it

From the repository root:

```bash
pnpm dev:web
```

Then open http://localhost:3218. Port 3218 keeps clear of the editor's 3217.

`pnpm build` builds the website with the rest of the workspace. To build and serve only the website:

```bash
pnpm --filter @laken/web build
pnpm --filter @laken/web start
```

## Keep the docs in step with the code

`test/docs.test.ts` compares three tables in `content/` with the code they describe:

- The tool table in `connect-an-agent.md` with the editor's MCP tools, `STEER_TOOL_NAMES` and `GUIDE_TOOL` in `apps/editor/src/lib/steer/contract.ts`.
- The variable table in `configuration.md` with `FILE_NAMES` in `packages/laken/src/env.ts` and `PORT_VARIABLE` in `packages/laken/src/args.ts`.
- The option table in `configuration.md` with `OPTIONS` in `packages/laken/src/args.ts`.

When you add, rename or remove a tool, a variable or an option, `pnpm test` fails until the table matches. The test reads the code through `@laken/editor` and `laken`, so Turborepo runs it again when either package changes.

## Regenerate the art

The art is a made-up game, "Lantern Road", drawn in Laken. `public/art/` holds the files that Laken's engine writes for it:

| Art | Files |
| --- | --- |
| Sprite | `name.png` |
| Animation | `name.png`, a strip of its frames, and `name.json`, which holds the frame durations |
| The village scene | `village_square.gif`, and `village_square.png`, its first frame, for visitors who ask for less motion |

The landing page reads each `.json` and plays the strip with those durations, as a game does.

`scripts/export-art.ts` writes the files again from the project's folder. An art file is code, so run the script under Node's permission model. The script can then read the repository and the project, and it can write only to `public/art`. Run it from `apps/web`:

```bash
node --permission \
  --allow-fs-read="$(git rev-parse --show-toplevel)" \
  --allow-fs-read="$HOME/.laken/projects/<project id>" \
  --allow-fs-write="$PWD/public/art" \
  scripts/export-art.ts "$HOME/.laken/projects/<project id>"
```

To write somewhere else, pass that folder as a second argument and grant it with `--allow-fs-write` in place of `public/art`.

The script stops with an error if the project lacks an asset that the page uses. The list of those assets is at the top of `export-art.ts`.

## Deploy on Vercel

Nothing deploys this site yet. To deploy it on Vercel:

1. Import the repository as a new Vercel project.
2. Set **Root Directory** to `apps/web`. Vercel finds the pnpm workspace at the repository root and installs it from there.
3. Keep the framework preset **Next.js** and the default build command, `next build`.
4. Set the Node.js version to 26. The root `package.json` requires Node 26, and pnpm refuses to install on an older version.

The site needs no environment variables. Every page is static, so the deployment serves files only.
