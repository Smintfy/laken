# Security

How Laken contains the art files that a model writes, who can reach Laken's server, and what Laken does not protect against.

Every piece of art in Laken is a JavaScript file, written by a drawing model, by an agent or by you. Laken runs these files to build the art, so it treats each one as code from a stranger. A project folder that you cloned from someone else's repository holds such files too.

## On the server, art runs in a locked child process

Laken's server builds art in a separate Node.js process. Node's permission model starts that process with these limits:

- It can read only its own code. It cannot read your projects, your keys or any other file.
- It cannot write files, open network connections, start programs or start workers.
- It gets no environment variables except `NODE_ENV`, so your API keys are not in it.
- It cannot signal or reprioritize other processes.

Each call to the child has a time limit of 30 seconds and the child has 1 GB of memory. A file that runs longer, crashes the child or ends it fails its own call, and the next call runs in a new child.

## In the browser, art runs in a sealed worker

The editor also builds art in your browser, in a web worker. Before the worker runs any art file, it removes these globals for good:

- The network: `fetch`, `XMLHttpRequest`, `WebSocket`, `WebSocketStream`, `EventSource`, `WebTransport`, `FontFace` and `importScripts`.
- Storage: `indexedDB`, `caches`, `navigator` and the older `webkit` file system functions.
- Messaging: `BroadcastChannel` and `postMessage`. The worker keeps its own way to answer the editor.
- Nested workers: `Worker` and `SharedWorker`.

Laken serves the worker's script with this Content-Security-Policy:

```text
default-src 'none'; script-src 'self' 'unsafe-eval'
```

The policy blocks every connection from the worker. It allows scripts from Laken's own server only, and `eval`, which runs the art file.

A dynamic `import()` of a URL on Laken's own server can still send a GET request. The browser marks that request as a script load in its `Sec-Fetch-Dest` header, and a page cannot change that header. Laken's API refuses every request that a browser marks as anything other than a fetch, before it starts any work. The worker cannot read the reply to the `import()`.

## Laken serves this machine only

- Laken listens on `127.0.0.1` only. Another computer on your network cannot connect to it.
- The MCP endpoint and the editor's live connection accept only requests whose `Host` header names this machine. This check stops DNS rebinding, where a web page on another site makes your browser call Laken.
- When a browser sends an `Origin` header, it must be Laken's own address. A page from another site, or from another server on `localhost`, cannot steer Laken.
- Before Laken starts, it checks its port on both `127.0.0.1` and `::1`, and stops if another server holds the port. Otherwise `localhost` could open another program.

Do not make Laken listen on `0.0.0.0` or put it behind a proxy that other machines can reach. Another computer can forge the headers that these checks read, and it could then use your board and your drawing credits.

## A game's files cannot reconfigure Laken

A game's repository can come from someone else. From `.env` and `.env.local`, Laken takes only the keys, the model and its two folders, and a folder named there must stay inside the game's folder. [Configuration](configuration.md#how-laken-reads-env-and-envlocal) has the details.

## What Laken does not cover

- **Programs on your machine.** Laken has no login. Any program that runs on your computer can call its API and its MCP endpoint, steer your board, export into your game and spend your drawing credits.
- **Your keys at rest.** Your API keys sit in plain text in `.env.local`. Laken does not encrypt them.
- **Requests that `import()` can still reach.** An art file's `import()` in the browser can still send GET requests to Laken's pages, its static files and Next.js's image optimizer. These requests change nothing, and the worker cannot read the replies. The image optimizer fetches a local image without the header that the API checks. The only API route it can reach this way is `/api/models`, which lists the drawing models.
- **What the drawing model reads.** The drawing model can search the web and fetch images by URL from Laken's server. A page it reads can try to steer what it draws. Whatever it writes is an art file, so the limits above still apply.
- **Platforms and browsers.** Laken is tested on macOS with Chrome. It has not been tested on Linux, Windows, Firefox or Safari.
