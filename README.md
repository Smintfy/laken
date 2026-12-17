This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

Laken needs Node.js 26 or later. On an older version, `pnpm install` stops and names the version it needs.

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3217](http://localhost:3217) with your browser to see the result.

You can start editing the page by modifying `apps/editor/src/app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Run Laken from a game's folder

`packages/laken` is the `laken` package, which serves Laken from a game's folder with `npx laken`. It is not published yet. `pnpm package` builds it into `packages/laken/out/`. [`packages/laken/README.md`](packages/laken/README.md) explains how to use it.

## Where your projects live

Laken keeps each project in its own folder under `~/.laken`, as plain JSON files. To keep them somewhere else, set `LAKEN_DATA_DIR` to an absolute path. In a git worktree, `pnpm dev` uses `.laken-data` at the root of the worktree instead, so a worktree never changes your real projects.

The first time a browser opens Laken, Laken moves the projects that the browser kept into this folder. Use **Export project** and **Import project** in the project menu to move a project between machines.

## Connect an agent to Laken over MCP

Laken's server exposes your projects through the Model Context Protocol (MCP). The agent works on them with no browser tab open. Use any agent whose MCP client supports **Streamable HTTP** and can reach Laken on your machine. The agent you connect and the model Laken uses to draw are separate choices.

### Connect and verify

1. Run `pnpm dev`. Laken always starts on port 3217, the port the included configurations use. If another server holds 3217, `pnpm dev` stops and says so.
2. Optional: to watch the agent work, open [Laken](http://localhost:3217) in your browser. A tab open on the project shows each change as it happens.
3. If your client hasn't already loaded one of the [included configurations](#included-client-configurations), add a server named `laken` in its MCP settings. Choose **Streamable HTTP** and enter `http://localhost:3217/api/mcp`.
4. Ask the agent to call `read_board` and tell you which project is open and which nodes are selected. This checks the connection without changing the board or spending drawing credits.

For clients that use an `mcpServers` JSON object and call the transport `http`, merge this entry into the client's configuration.

```json
{
  "mcpServers": {
    "laken": {
      "type": "http",
      "url": "http://localhost:3217/api/mcp"
    }
  }
}
```

### Included client configurations

- **Codex** loads [`.codex/config.toml`](.codex/config.toml) in a trusted project. Start a new session after enabling it. For a different port, edit the URL in that file.
- **Claude Code** reads [`.mcp.json`](.mcp.json) in this folder. For a different port, set `LAKEN_URL`, for example `LAKEN_URL=http://localhost:4000 claude`. From another folder, use `claude mcp add --transport http laken http://localhost:3217/api/mcp`.

### What the agent can do

| Task | Tools |
| --- | --- |
| Find projects and node IDs | `read_board` lists projects, the pages of the current board and one short line per node. It can return more `detail`, only the nodes whose titles or assets match `search`, the user's selection, one branch, one `page`, or what changed `since` an earlier read. `open_project` switches the project the agent works on, and a visible Laken tab follows it. |
| Inspect artwork | `look` returns previews, build errors and optionally source code: the whole file, a range of lines, or the statements that define the assets you name. Use `"as": "text"` for rows of palette keys, or `"as": "stats"` for sizes, colors and the bounds of each frame. For animations, `frames`, `layout` and `onion` choose and arrange frames. `"layout": "sheet"` puts the assets of several nodes in one contact sheet. |
| Check artwork | `compare` counts the pixels that differ between two nodes, assets, frames or versions, and shows the changes in magenta. `validate` checks sizes across directions, colors outside the palette, figures that leave their baseline, loops that jump and heads that move apart from the body. Neither one uses a model. |
| Create variations | `prompt` asks Laken's drawing model to make new art nodes. Each variation spends credits with the model's provider. |
| Draw directly | When you explicitly ask the agent to draw by hand, it reads `draw_guide` and uses `draw` to write the art file. It can revise its own node in place. To revise a prompted node, it creates a new node from it. For small fixes it passes `ops`, such as set pixels, move, copy or flip a region, or recolor. Laken adds these to the art file as `retouch()` calls. With `dry_run`, `draw` reports the changes and writes nothing. With `rev`, it refuses if you changed the node after the agent read it. |
| Undo a change | `history` lists the last 20 versions of a node's art file and restores one. Laken keeps a version for each change by its model or an agent, and one for each session of your typing. A restore changes a node that no prompt made. For a prompted node, it makes a new node. |
| Manage the board | `write_style` creates or edits a style. `duplicate` copies nodes, `remove` deletes them, and `show` selects nodes or opens one in the studio. |
| Organize pages | Each page of a project is a separate canvas, shown as a tab in the header. `add_page` adds a page and opens it. `move_to_page` moves nodes to another page and cuts their links to the nodes that stay. `prompt`, `draw` and `write_style` accept `page` to put a new node on a page. Without it, a new node goes on the page of the node it comes from, or on the open page. Each Laken tab has its own open page. For the agent, the open page is the page of the tab that you used last, or the page that was open last when no tab is open. |
| Fill the project's asset slots | `read_slots` lists the slots in the project's Assets panel and what fills each one. `add_slots` adds empty slots, `fill_slot` puts an art node's asset or sheet into a slot, and `clear_slots` empties or removes slots. |
| Export to a game | `export` writes an art node's files into your game's folder. `export_slots` writes the files of the project's slots. See [Export art into a game](#export-art-into-a-game) and [Export the Assets panel](#export-the-assets-panel). |

The agent can pass `model` to `prompt` to choose a drawing model from Laken's composer. If it omits `model`, Laken uses Claude Opus regardless of which agent is connected. Billing goes through the selected model's provider (Anthropic or OpenRouter).

### Export art into a game

`export` writes an art node's files into a folder that you choose. Then the game can load them directly. You set the folder. The agent can only choose a subfolder inside it.

1. In `apps/editor/.env.local`, set `LAKEN_EXPORT_DIR` to the absolute path of your game's folder, for example `LAKEN_EXPORT_DIR=/Users/you/games/my-game`. The folder must already exist.
2. Restart Laken.
3. Ask the agent to export a node. To write into a subfolder, the agent passes `dir`, for example `"dir": "assets/sprites"`. Laken makes the subfolder if it does not exist. To export only some assets or sheets, the agent passes their names in `assets`.

Laken's server builds the files and writes them. The files sit side by side in one folder and have the names of their assets.

| Art | Files |
| --- | --- |
| Sprite or scene | `name.png` |
| Animation | `name.png`, a strip of its frames. `name.lua` and `name.json` hold the frame positions, durations in milliseconds and tags. |
| Sheet | `name.png`, with `name.lua` and `name.json` as for an animation. |
| Layers and lighting | `name/layer.png` for each layer, and `name_n.png` for a normal map, when the art makes them. |

`name.lua` returns a table. In LÖVE, load it with `love.filesystem.load("assets/sprites/name.lua")()` or with `require`. Tag numbers in the table count from 1 and are indexes into `frames`. `name.json` uses the Aseprite format, in which frames count from 0.

An export replaces the files that have the same names. Each file is written whole before it replaces the old one, so a game that reloads its assets never reads part of a file. Laken does not delete old files, so remove the files of a renamed asset yourself.

Laken refuses an export, and writes nothing, in these cases:

- `LAKEN_EXPORT_DIR` is not set, is not an absolute path, or is not a folder.
- `dir` is an absolute path, contains `..`, or goes outside the export folder through a symbolic link.
- An asset name contains characters other than letters, digits, `_`, `-`, `.` and spaces.

If two assets would write the same file name, the first one keeps the name. The other one is not written, and the agent gets an error that tells it to rename one of them. Names that differ only in case count as the same name.

### Export the Assets panel

Each project has an Assets panel of named slots, one for each asset that your game loads. A slot holds an asset or sheet of an art node. The slot follows its node, so each export writes the art that the node has at that time. If you delete the node, Laken keeps a copy of its art for the slot.

`export_slots` writes every filled slot, or only the slots that the agent names. It uses the same `LAKEN_EXPORT_DIR` as `export`.

- **Folder.** Each project writes into its own export folder inside `LAKEN_EXPORT_DIR`, for example `assets/sprites`. Because each game has its own project, each game gets its own files. You set the export folder in the Assets panel. The agent can read it with `read_slots`, but it cannot change it. If you do not set a folder, the project writes into `LAKEN_EXPORT_DIR` itself.
- **File names.** The files have the name of the slot. Slot names are made of letters, digits, `_`, `-`, `.` and spaces, do not start with a dot, and have at most 64 characters. Names that differ only in case count as one slot.
- **Slot and asset names that differ.** Laken writes the asset under the name of the slot. For example, a slot `worker_blink` that holds the animation `blink` writes `worker_blink.png`, `worker_blink.lua` and `worker_blink.json`. The image that these files point at, the tag and the frame names (`worker_blink_0`, `worker_blink_1`) also use the name of the slot. A sheet keeps the names of its frames and tags, because they are the names of its entries. Only its files take the name of the slot.

Laken skips a slot that is empty, whose node is still drawing, or whose art does not build or no longer has that asset. The agent gets the reason for each slot that it skips, and the other slots are written.

If `LAKEN_EXPORT_DIR` is not set, Laken refuses `export_slots` before it builds a file, and writes nothing. The agent gets the same message as for `export`: "Nothing was exported: no export folder is set. Set LAKEN_EXPORT_DIR in .env.local to the absolute path of the game's folder, then restart Laken."

### Connection tips

- **A call fails with "Laken's host stopped. Try again."** In development, Laken restarts its host when you change code under `apps/editor/src/lib` or `apps/editor/src/host`. A prompt that was running then reads as interrupted. Retry the call.
- **A drawing takes longer than the client allows.** If your client supports a tool timeout, allow 320 seconds. Otherwise, pass a shorter `wait_seconds` to `prompt` and check progress with `look`. If a call times out, check `read_board` before retrying. The original drawing may still be running.

### Local access and networking

Keep Laken on the loopback address (`127.0.0.1`). `pnpm dev`, `pnpm start` and the `laken` command all listen there, on port 3217. The MCP and browser endpoints check local request headers, but another computer can forge those headers. Binding to `0.0.0.0` can expose your board and drawing credits to anyone on the network.

On `127.0.0.1` alone, Next does not see a server that another project runs on the same port, and `localhost` would then open that project. So `pnpm dev` and the `laken` command first check the port on both loopback addresses. When the port is taken on either address, it stops and says so, whether the port is 3217 or one you named with `-p` or `PORT`.

Art files are code that a model writes. On the server, Laken runs them in a child process that Node's permission model keeps from writing files, opening the network or starting programs. In the browser, they run in a worker with no network, storage or messaging APIs left, under a Content-Security-Policy that blocks its connections and every other origin. The worker cannot read a reply from Laken's own server. A dynamic `import()` of a same-origin URL still sends a GET to it, but the browser marks that request as a script load, and Laken's API refuses every request a browser marks as anything other than a fetch before it starts any work. Such an `import()` still reaches pages, static files and Next's image optimizer, and under `pnpm dev` Next's development endpoints.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!
