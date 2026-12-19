# Configuration

The `laken` command's options, the environment variables it reads, and the files that Laken keeps in `.laken/`.

## Commands

Run both commands from your game's folder.

| Command | What it does |
| --- | --- |
| `laken` | Serves the editor on `127.0.0.1`. |
| `laken init` | Makes `.laken/` and adds the `laken` server to `.mcp.json`. |

## Options

| Option | What it does |
| --- | --- |
| `-p`, `--port` | The port. The default is 3217, or `PORT` from the environment. |
| `-h`, `--help` | Prints the commands and options. |
| `-v`, `--version` | Prints Laken's version. |

## Use another port

1. Set up `.mcp.json` with the new port:

   ```bash
   npx @smintfy/laken init -p 4000
   ```

2. Start Laken on that port:

   ```bash
   npx @smintfy/laken -p 4000
   ```

3. Open http://127.0.0.1:4000.

`-p` wins over `PORT`. If another server holds the port, Laken stops and says so. Pick another port.

## Environment variables

| Variable | What it sets | Where it may come from |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | Your Anthropic key, for Claude. | Your shell, `.env` or `.env.local` |
| `OPENROUTER_API_KEY` | Your OpenRouter key, for the other models. | Your shell, `.env` or `.env.local` |
| `LAKEN_MODEL` | The Claude model that Laken uses when you choose Claude. The default is `claude-opus-5-5`. | Your shell, `.env` or `.env.local` |
| `LAKEN_DATA_DIR` | The folder for your projects. The default is `.laken` in your game's folder. | Your shell, `.env` or `.env.local` |
| `LAKEN_EXPORT_DIR` | The folder that exports write into. The default is your game's folder. | Your shell, `.env` or `.env.local` |
| `PORT` | The port, when you do not pass `-p`. | Your shell only |

A relative `LAKEN_DATA_DIR` or `LAKEN_EXPORT_DIR` is relative to your game's folder. An empty value means the default.

### How Laken reads `.env` and `.env.local`

Laken reads both files from your game's folder. `.env.local` wins over `.env`, and your shell wins over both.

A game's repository can come from someone else, so Laken limits what these files can set:

- Laken takes only the 5 names that the table lists for them. It ignores every other name and prints which ones.
- A folder that a file names must stay inside your game's folder. Otherwise Laken says so and uses the default. In your shell, the 2 folder variables may name any folder.

## What Laken keeps in `.laken/`

Each project is a folder of JSON files, `.laken/projects/<id>/`. Commit these:

| Path | What it holds |
| --- | --- |
| `project.json` | The project's title, its pages, the links between its nodes and its export folder. |
| `nodes/` | One file for each node, with its art file. |
| `turns/` | One file for each node, with its conversation and the earlier versions of its art. |
| `slots.json` | The Assets panel's slots. |

Everything else in `.laken/` belongs to one machine. `.laken/.gitignore` leaves it out, so `git add .laken` commits the right files.

To move a project to another machine without git, use **Export project** in the project menu. It writes one `.laken.json` file, which **Import project** reads.
