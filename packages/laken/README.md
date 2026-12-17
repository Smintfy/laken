# Laken

Laken is a pixel-art studio on a node board. You run it from your game's folder. It keeps its projects there, writes exported art there, and lets an agent in that folder steer it over MCP.

Laken needs Node.js 26 or later. It is tested on macOS only so far.

## Set up a game's folder

In your game's folder, run:

```bash
npx laken init
```

This makes `.laken/` for your projects and adds a `laken` server to `.mcp.json`. It keeps the other servers in `.mcp.json`. If `.mcp.json` is not valid JSON, it changes nothing and says so. Run it again at any time: when everything is set up, it changes nothing.

`.laken/.gitignore` keeps out the files that belong to one machine, such as Laken's lock and the board's view. Commit the rest of `.laken/` to keep your projects with your game.

## Add a key

Put your key in `.env.local` in your game's folder:

```bash
ANTHROPIC_API_KEY=...
# or
OPENROUTER_API_KEY=...
```

Add `.env.local` to your `.gitignore`. `laken init` warns you when git would commit it.

Laken reads `.env` and then `.env.local`, and takes only these names from them: `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `LAKEN_MODEL`, `LAKEN_EXPORT_DIR` and `LAKEN_DATA_DIR`. It ignores every other name and tells you which. A variable that is already set in your shell wins over the files. In a file, `LAKEN_DATA_DIR` and `LAKEN_EXPORT_DIR` must name a folder inside your game's folder, after links are followed, or Laken ignores them, says so, and uses the default; in your shell, they may name any folder.

Without a key, drawing with a model fails. You can still draw by hand, and an agent can still draw with the MCP `draw` tool.

## Run Laken

```bash
npx laken
```

Then open http://127.0.0.1:3217. To use another port, run `npx laken -p 4000`, or set `PORT`. Run `npx laken init -p 4000` too, so that `.mcp.json` names the same port.

Laken listens on `127.0.0.1` only. It stops if another server holds the port on `127.0.0.1` or `::1`. Press Ctrl-C to stop it.

When Laken starts, it prints:

- **Editor**: the address to open.
- **MCP**: the endpoint for agents, `http://127.0.0.1:<port>/api/mcp`.
- **Projects**: `.laken/` in your game's folder, or `LAKEN_DATA_DIR`.
- **Exports**: your game's folder, or `LAKEN_EXPORT_DIR`. A relative `LAKEN_EXPORT_DIR` is relative to your game's folder.

## Connect an agent

Start your agent in your game's folder. It finds Laken in `.mcp.json`. Run `npx laken` first, because the agent connects to the running server.

## License

MIT. `THIRD_PARTY_NOTICES.md` lists the code from other projects that this package holds, with their licenses.
