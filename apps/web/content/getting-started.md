# Getting started

Set up Laken in your game's folder, add an API key, open the editor in your browser and make your first node.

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

## Make your first node

Each prompt makes a node on the board, and the node holds the art. These steps make a treasure chest that opens.

1. Click the composer, the text box at the bottom of the board.
2. Type what you want to draw:

   ```text
   A treasure chest with a gold lock, 16x16, that opens in four frames
   ```

   ![An empty board with three suggested prompts. The composer below them holds the prompt for the chest.](../public/shots/first-node-prompt@2x.png)

3. Press Enter. Laken adds a node to the board, and the model starts to draw. While the model draws, the node says **Painting** and counts the time.

   ![The new node on the board. Its preview is empty, and it says Painting at 11 seconds.](../public/shots/first-node-painting@2x.png)

   When the model is done, the node shows the art, the number of assets and the size of the art. The four frames of the chest are one asset. This chest took 47 seconds with Claude Opus 5.5 at medium reasoning.

   ![The same node with the finished chest. It says 1 asset and 16×16.](../public/shots/first-node-done@2x.png)

4. Double-click the node to open it in its studio. The bar at the bottom plays the four frames, and the chest opens.

   ![The studio of the node. The chest is on its last frame, with the lid up and gold inside.](../public/shots/first-node-open@2x.png)

5. To go back to the board, click **Board**.

The model draws a new piece for each prompt, so your chest looks different from this one. To change your chest, select its node and send another prompt. Laken draws the change in a new node, and the first node stays as it was.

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
