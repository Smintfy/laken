# Laken

Laken is a pixel-art studio on a node board. You run it from your game's folder. It keeps its projects there, writes exported art there, and lets an agent in that folder steer it over MCP.

Laken needs Node.js 26 or later. It is tested on macOS only so far.

In your game's folder, run:

```bash
npx @smintfy/laken init
npx @smintfy/laken
```

Then open http://127.0.0.1:3217.

The [docs](https://github.com/Smintfy/laken/blob/main/apps/web/content/README.md) explain how to add a key, connect an agent, export art into your game, and change the port and folders. They also say what Laken's security covers and what it does not.

## License

MIT. `THIRD_PARTY_NOTICES.md` lists the code from other projects that this package holds, with their licenses.
