# Getting started

Set up Laken in your game's folder, add an API key and make your first node.

Laken needs Node.js&nbsp;26 or later. So far it is tested on macOS only.

## Set up your game's folder

In your game's folder, run:

```bash
npx @smintfy/laken init
```

You can run the command again at any time. It makes 2 things:

| Path | What it holds | Commit it |
| --- | --- | --- |
| `.laken/` | Your projects. | Yes. `.laken/.gitignore` leaves out the files that belong to one machine. |
| `.mcp.json` | A server named `laken`, for [agents](connect-an-agent.md) that start in this folder. Other servers in the file stay as they are. | Yes |

## Add an API key

Laken draws with Claude through Anthropic, or with other models through OpenRouter. Each prompt spends credits with that provider.

Make a file named `.env.local` in your game's folder, with one key or both:

```bash
ANTHROPIC_API_KEY=YOUR_API_KEY_HERE
OPENROUTER_API_KEY=YOUR_API_KEY_HERE
```

Add `.env.local` to your `.gitignore`.

## Start Laken

```bash
npx @smintfy/laken
```

Open http://127.0.0.1:3217 in your browser. To use another port, see [Configuration](configuration.md#use-another-port).

## Make your first node

Each prompt makes a node on the board, and the node holds the art. A prompt for a sound, such as `A coin pickup sound`, makes a sound node instead: see [Make sound effects](sound-effects.md).

1. Click the composer, the text box at the bottom of the board, and type what you want to draw:

   ```text
   A treasure chest with a gold lock, 16x16, that opens in four frames
   ```

   ![An empty board with 3 suggested prompts. The composer below them holds the prompt for the chest.](../public/shots/first-node-prompt@2x.png)

2. Press Enter. The new node says **Painting** while the model draws. Most prompts take less than 1&nbsp;minute.

   ![The new node on the board. Its preview is empty, and it says Painting at 11 seconds.](../public/shots/first-node-painting@2x.png)

   ![The same node with the finished chest. It says 1 asset and 16×16.](../public/shots/first-node-done@2x.png)

3. Double-click the node to open it in its studio. The bar at the bottom plays the frames.

   ![The studio of the node. The chest is on its last frame, with the lid up and gold inside.](../public/shots/first-node-open@2x.png)

4. Click **Board** to go back.

## Next steps

- [Build a scene from nodes](build-a-scene.md) to change an asset and to bring several nodes into one prompt.
- [Keep art on one palette](palettes.md) so that all your art uses the same colors.
- [Make sound effects](sound-effects.md) for your game.
- [Connect an agent](connect-an-agent.md) to steer the board from a coding agent.
- [Export art into your game](export-art.md) when an asset is ready.
