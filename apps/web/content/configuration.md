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

`-p` wins over `PORT`. Laken listens on `127.0.0.1` only. Before it starts, it checks the port on both `127.0.0.1` and `::1`, and it stops if another server holds the port on either address.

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

Laken reads `.env` and then `.env.local` from your game's folder. A value in `.env.local` wins over the same name in `.env`, and a variable that is already set in your shell wins over both files.

From these files, Laken takes only the five names that the table lists for them. It ignores every other name and prints which ones it ignored. A game's repository can come from someone else, so a file in it cannot change how Node or the server starts, or where requests go.

A folder that a file names must stay inside your game's folder. Laken follows symbolic links before it checks. If `LAKEN_DATA_DIR` or `LAKEN_EXPORT_DIR` in a file leads outside the game's folder, Laken ignores it, says so and uses the default. In your shell, these two variables may name any folder.

Laken passes the rest of your shell's environment to its server. It always sets the server's address, port and `NODE_ENV` itself, and it turns off Next.js telemetry.

## What Laken keeps in `.laken/`

Laken keeps each project in its own folder under `.laken/projects/`, as JSON files.

| Path | What it holds | Commit it |
| --- | --- | --- |
| `projects/<id>/project.json` | The project's title, its pages, the links between its nodes and its export folder. | Yes |
| `projects/<id>/nodes/` | One file for each node, with its art file. | Yes |
| `projects/<id>/turns/` | One file for each node, with its conversation and the earlier versions of its art. | Yes |
| `projects/<id>/slots.json` | The Assets panel's slots. | Yes |
| `projects/<id>/view.json` | The page you have open and where you left each page's view. | No |
| `projects/<id>/journal.json` | A write that is in progress. | No |
| `owner.json` | The lock of the Laken that runs on this folder. | No |
| `desk.json` | The project that is open on this machine. | No |
| `adopted.json` | The browser projects that this machine moved into the folder. | No |
| `trash/` | Projects you deleted. | No |
| `*.tmp` | Files that a write leaves while it runs. | No |

`.laken/.gitignore` lists every path that the table marks No, so `git add .laken` commits the right files.

To move a project to another machine without git, use **Export project** in the project menu. It writes one `.laken.json` file, which **Import project** reads.
