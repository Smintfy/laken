# Connect an agent

A coding agent can read and change your board over MCP while Laken runs, with or without a browser tab open.

Laken serves MCP at `http://127.0.0.1:3217/api/mcp` over Streamable HTTP, to agents on the same machine.

## Connect from your game's folder

`laken init` adds this entry to `.mcp.json` in your game's folder:

```json
{
  "mcpServers": {
    "laken": {
      "type": "http",
      "url": "http://127.0.0.1:3217/api/mcp"
    }
  }
}
```

An agent that reads `.mcp.json`, such as Claude Code, finds Laken when it starts in that folder.

1. Run `npx @smintfy/laken` in your game's folder. Laken must start before the agent.
2. Start your agent in the same folder, and approve the `laken` server if it asks.

If Laken runs on another port, run `laken init` with the same port, so that `.mcp.json` names it:

```bash
npx @smintfy/laken init -p 4000
```

## Connect another client

For a client that does not read `.mcp.json`, add a server named `laken` in its MCP settings, with the Streamable HTTP transport (some clients call it `http`) and the URL `http://127.0.0.1:3217/api/mcp`.

Codex reads servers from `config.toml`:

```toml
[mcp_servers.laken]
url = "http://127.0.0.1:3217/api/mcp"
tool_timeout_sec = 320
```

## Check the connection

Ask the agent to call `read_board` and tell you which project is open. The call changes nothing and spends no credits.

The editor shows **MCP connected** near its zoom controls once an agent has called Laken.

## What the agent can do

The agent works on the project that is open in Laken. `open_project` switches to another one.

| Tool | What it does |
| --- | --- |
| `read_board` | Lists your projects, the pages of the open board and one line per node. It can narrow to a search, your selection, one branch, one page, or what changed since an earlier read. |
| `open_project` | Opens another of your projects. A visible Laken tab follows. |
| `prompt` | Asks Laken's model for 1 to 4 new nodes, art or sounds. A prompt from art makes art, and a prompt from a sound makes sounds. For a new piece, the model decides from the prompt, or the agent passes `kind`. It never changes an existing node, except that it fills a blank sound. |
| `retry` | Continues an art or sound node whose run failed, was stopped or was cut off, in place. The node keeps its art or its sound and its conversation. |
| `look` | Shows nodes as previews, as rows of palette keys, or as stats, with build errors and optionally the art file's source. For a sound, it gives how its prompt went, its length and loudness, and its definition. |
| `compare` | Counts the pixels that differ between 2 nodes, assets, frames or versions, and shows the changes in magenta. |
| `validate` | Checks sizes across directions, colors outside the palette or a palette node, figures that leave their baseline, loops that jump, and heads that move apart from the body. |
| `write_style` | Makes a style node or changes one. |
| `write_palette` | Makes a palette node or changes one, from hex colors or from the colors of art nodes. |
| `link_palette` | Links art nodes to a palette, or unlinks them, and reports each node's colors that are outside the palette. |
| `duplicate` | Copies nodes with their art, history and conversation. |
| `remove` | Deletes the nodes named, and only those. |
| `show` | Selects nodes in the editor and brings them into sight, or opens one art node in its studio. |
| `add_page` | Adds a page to the open board and opens it. |
| `move_to_page` | Moves nodes to another page and cuts their links to the nodes that stay. |
| `draw` | Writes an art node's file directly, with no model. The agent uses it only when you ask it to draw by hand. |
| `draw_guide` | Returns the guide to the language that art files are written in. The agent reads it before `draw`. |
| `history` | Lists the last 20 versions of a node's art and restores one. |
| `export` | Writes the files of one art node, or the WAV of one sound, into your game. |
| `read_slots` | Lists the slots in the project's Assets panel, each an art slot or a sound slot, and the art or sound that fills each one. An art slot and a sound slot can have the same name. |
| `add_slots` | Adds empty slots to the Assets panel: art slots, or sound slots with `kind`. |
| `fill_slot` | Puts an asset or sheet of an art node, or a sound, into a slot. |
| `clear_slots` | Empties slots, or removes them. A name means every slot of that name, and `kind` limits it to the art slot or the sound slot. |
| `export_slots` | Writes the files of the Assets panel's slots into your game. A sound's slot writes one `.wav` file. |
| `write_sound` | Writes a sound effect as JSON, with no model. Laken checks it, renders it once into a WAV and reports its length, peak and whether it clips. It makes a new sound node, or changes a sound that no prompt made. With a sound that a prompt made, it makes a new sound linked to it. |
| `sound_guide` | Returns the guide to the sound definitions `write_sound` renders. The agent reads it before its first sound. |

Only `prompt` and `retry` spend credits. `prompt` runs Claude Opus unless the agent passes `model`, and `retry` keeps the model of the run before. Every other tool runs on your machine with no model.

[Export art into your game](export-art.md) covers `export`, the slots and the files they write.

## Long drawings

`prompt` waits for the drawing, 120&nbsp;seconds by default and 240&nbsp;seconds at most. Set your client's tool timeout to 320&nbsp;seconds if you can. With a shorter limit, pass a smaller `wait_seconds` to `prompt`, then call `look` with `wait_seconds` to wait for the node.

If a call times out, the drawing may still be running. Call `read_board` before you prompt again.
