# Getting started

Set up Laken in your game's folder, add an API key and open the editor in your browser.

Laken needs Node.js 26 or later. It is tested on macOS only so far.

The `laken` package is not on npm yet. Until it is, `npx laken` cannot download it. To build the package yourself, clone the [repository](https://github.com/Smintfy/laken), run `pnpm install` and `pnpm package` at its root, and use `npx file:<path to the .tgz>` where these steps say `npx laken`. The package lands in `packages/laken/out/`.

## Set up your game's folder

1. Open a terminal in your game's folder.
2. Run `laken init`:

   ```bash
   npx laken init
   ```

`laken init` makes these changes:

- It makes `.laken/`, the folder for your projects.
- It writes `.laken/.gitignore`, which keeps out the files that belong to one machine.
- It adds a server named `laken` to `.mcp.json`, or makes `.mcp.json` if there is none. Other servers in the file stay as they are.

If `.mcp.json` is not valid JSON, `laken init` changes nothing and says why. You can run `laken init` again at any time. When everything is set up, it changes nothing.

## Add an API key

Laken draws with Claude from Anthropic, or with the models it offers from OpenRouter. Each prompt spends credits on your account with that provider.

1. Make a file named `.env.local` in your game's folder.
2. Add your Anthropic key, your OpenRouter key, or both:

   ```bash
   ANTHROPIC_API_KEY=...
   OPENROUTER_API_KEY=...
   ```

3. Add `.env.local` to your `.gitignore`. When `.env.local` exists, `laken init` warns you if git would commit it.

Without a key, a prompt to a model fails. You can still draw by hand, and an agent can still draw with the MCP `draw` tool.

## Start Laken

1. In your game's folder, run:

   ```bash
   npx laken
   ```

2. Open http://127.0.0.1:3217 in your browser.

When Laken starts, it prints four lines:

| Line | What it shows |
| --- | --- |
| `Editor` | The address to open in your browser. |
| `MCP` | The endpoint for agents, `http://127.0.0.1:3217/api/mcp`. |
| `Projects` | The folder that holds your projects, `.laken/` in your game's folder unless you set `LAKEN_DATA_DIR`. |
| `Exports` | The folder that exports write into, your game's folder unless you set `LAKEN_EXPORT_DIR`. |

To stop Laken, press Ctrl-C in its terminal.

If another server holds port 3217, Laken stops and says so. To use another port, see [Configuration](configuration.md#use-another-port).

## What Laken writes in your game's folder

| Path | What it holds | Commit it |
| --- | --- | --- |
| `.laken/` | Your projects, with their nodes, conversations and asset slots. | Yes. `.laken/.gitignore` leaves out the files that belong to one machine. |
| `.mcp.json` | The `laken` server, for agents that start in this folder. | Yes. |
| `.env.local` | Your API keys. You write this file. | No. |
| Exported art | The files that an export writes. See [Export art into your game](export-art.md). | Your choice. |

[Configuration](configuration.md#what-laken-keeps-in-laken) lists each file in `.laken/`.

## Next steps

- [Keep art on one palette](palettes.md) so that every piece draws with the same colors.
- [Connect an agent](connect-an-agent.md) to steer the board from a coding agent.
- [Export art into your game](export-art.md) when a piece is ready.
