# Laken's website

`apps/web` is the public website for Laken (`@laken/web`), a Next.js app. It has two parts:

- `/` is the landing page, drawn with `@laken/ui` in the editor's light theme.
- `/docs` is the user documentation. Each page is a Markdown file in [`content/`](content/), and the build renders every page to static HTML.

The site ships none of the editor's code. Its pages import the design system only. The art script below runs the engine, the screenshot script runs the packaged editor, and one test reads the editor's and the launcher's code.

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
| The cottage door | `cottage_door.png`, a strip of five 12 × 18 frames that the hero opens as the visitor scrolls |
| The footer town in light mode | `market_street_day.png` over `town_horizon_morning.png`. The lamplighter uses `hero_a_day`, `hero_walk_left_day` and `hero_walk_right_day` with the lantern off. |
| The footer town in dark mode | `market_street_lit.png` over `town_horizon.png` with the original lit lamplighter. |
| The ground under the town | `under_soil.png`, a 768 × 480 cross-section of earth, over `under_dungeon.png`, eight 768 × 320 frames stacked top to bottom, with `under_dungeon.json` |

The landing page reads each `.json` and plays the strip with those durations, as a game does.

The script cuts the door's frames from the scene's first frame. `DOOR` in `src/lib/door.ts` gives the door's place in the scene, the shape of its opening and the scene columns that the leaf shows in each frame. If the cottage moves in the scene, the script stops with an error. Then change `DOOR` to match and run the script again.

Both themes share a camera and animation clock. Keep the road at row 98 on both 768 × 120 streets. The 512 × 120 skylines move at a quarter of the street's speed. The side walks move two pixels per 75 ms pose, and the camera slows near each end. Visitors who prefer reduced motion see the market square at rest.

The ground pans with the street, pixel column for pixel column. Its sizes are `UNDERGROUND` in `src/lib/town.ts`, and `STACKED` there names the strips the script writes as a column, because a row of the dungeon's frames would be 6144 pixels wide. As the visitor scrolls into the cave mouth at the bottom, the window dithers to dark. In the dark the page jumps back to its top, holds there while the dark clears and the visitor's scroll comes to rest, and then scrolls again. Visitors who prefer reduced motion get the earth and the first frame of the dungeon, and no loop.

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

## Retake the docs' screenshots

The pictures in the docs are screenshots of the editor. They are in `public/shots/`, and `scripts/capture-shots.ts` takes them. When the editor's look changes, take them again from the repository root:

```bash
pnpm --filter @laken/web shots
```

The script needs Google Chrome. A run takes about 30 seconds, spends no credits and needs no API key. It does these steps:

1. It runs `pnpm package`, so the pictures show the editor as it is in your checkout.
2. It starts that package in an empty temporary folder, on a free port.
3. It answers for Anthropic from a local stand-in. The stand-in sends `scripts/shots/chest.art.txt`, the art file that Claude Opus 5.5 wrote for the prompt in `content/getting-started.md`.
4. It drives Chrome through the steps of "Make your first node" and saves a picture at each one.
5. It writes 3 sounds with the `write_sound` tool, as an agent does, from `scripts/shots/*.sound.json`: the definitions that Claude Opus 5.5 wrote for a coin, a jump and a laser shot. Then it takes the pictures in `content/sound-effects.md`. Writing a sound needs no model.

Each picture is at most 680 CSS pixels wide, the width of the text on a docs page, and is saved at twice that size as `name@2x.png`. The page then shows the editor at its own size. At any other scale the pixel type blurs.

A page names a picture by its path from `content/`, such as `../public/shots/first-node-done@2x.png`, so GitHub shows the picture too. `test/docs.test.ts` fails when a picture is missing, is not a PNG, is wider than 680 CSS pixels or has no alt text.

If you change the prompt in `getting-started.md`, change `PROMPT` in the script and the art file with it.

## Films in the docs

`content/build-a-scene.md` shows three films of the editor. They are in `public/films/`, each 1728 × 1080 at 30 frames per second with no sound. No script in the repository makes them.

A page shows a film as a picture that links to it:

```markdown
[![What the film shows.](../public/shots/film-name@2x.png)](../public/films/name.mp4)
```

GitHub shows the picture, which is the last frame of the film, and opens the film on a click. The site plays the film in place of the picture, at the size of the picture. A film has no controls. It plays in a loop, without sound, while at least half of it is in view. A visitor who asks for less motion gets the picture and the browser's controls. `test/docs.test.ts` fails when a film is missing, is not an MP4 or has something other than one picture as its link text.

## Deployment

The site is live at https://laken.smintfy.com, with the docs at https://laken.smintfy.com/docs.

Vercel builds it from `main` on every push. The Vercel project is `laken`:

- **Root Directory** is `apps/web`. Vercel finds the pnpm workspace at the repository root, installs it from there and runs the build through Turborepo.
- The framework preset is **Next.js**.
- The build runs on Node 26, which `engines` in this folder's `package.json` asks for.

The DNS zone of `smintfy.com` is at Hostinger. Its `laken` record is a CNAME to the target that the Vercel project's domain settings show.

The site needs no environment variables. Every page is static, so the deployment serves files only.
