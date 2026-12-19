# Security

How Laken contains the art files that a model writes, who can reach its server, and what it does not protect against.

The art in each node is a JavaScript file, written by a drawing model, by an agent or by you. Laken runs these files to build the art, so it treats each one as code from a stranger. A project that you cloned from someone else holds such files too.

## Art files run in a sandbox

On the server, art builds in a separate Node.js process under Node's permission model:

- It can read only its own code, and not your projects, your keys or any other file.
- It cannot write files, open network connections, or start programs or workers.
- Its only environment variable is `NODE_ENV`, so your API keys are not in it.
- Each call has 30&nbsp;seconds, and the process has 1&nbsp;GB of memory. A file that goes over either limit fails its own call only.

In the browser, art builds in a web worker. Before any art file runs, the worker removes its network, storage, messaging and nested-worker globals, such as `fetch`, `WebSocket`, `indexedDB` and `Worker`. Laken serves the worker's script with a Content-Security-Policy that blocks every connection. It allows scripts from Laken's own server only, and `eval`, which runs the art file:

```text
default-src 'none'; script-src 'self' 'unsafe-eval'
```

## Only this machine can reach Laken

- Laken listens on `127.0.0.1` only.
- The MCP endpoint and the editor's live connection accept only requests whose `Host` header names this machine. This stops DNS rebinding.
- When a browser sends an `Origin` header, it must be Laken's own address, so a page from another site cannot steer Laken.
- Before Laken starts, it checks its port on both `127.0.0.1` and `::1`, and stops if another server holds it.

Do not make Laken listen on `0.0.0.0` or put it behind a proxy that other machines can reach. Another computer can forge the headers that these checks read.

## A game's files cannot reconfigure Laken

From `.env` and `.env.local`, Laken takes only the keys, the model and its 2 folders, and a folder named there must stay inside the game's folder. See [Configuration](configuration.md#how-laken-reads-env-and-envlocal).

## What Laken does not cover

- **Programs on your machine.** Laken has no login. Any program on your computer can call its API and its MCP endpoint, steer your board, export into your game and spend your drawing credits.
- **Your keys at rest.** Your API keys sit in plain text in `.env.local`.
- **GET requests from `import()`.** In the browser, an art file can still `import()` a URL on Laken's own server. That reaches Laken's pages, its static files and Next.js's image optimizer, and through the optimizer the one API route `/api/models`, which lists the drawing models. The requests change nothing, and the worker cannot read the replies. Laken's API refuses every other such request, because the browser marks it as a script load.
- **What the drawing model reads.** The drawing model can search the web and fetch images by URL. A page it reads can try to steer what it draws. Whatever it writes is an art file, so the limits above still apply.
- **Platforms and browsers.** Laken is tested on macOS with Chrome only.
