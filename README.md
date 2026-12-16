This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Steer Laken from Claude Code

Claude Code can steer the board in your browser through an MCP server that Laken serves at `/api/mcp`.

1. Start the development server with `pnpm dev`.
2. Open Laken in your browser and keep the tab open. The agent steers the board in that tab, and you see each change as it happens.
3. Start Claude Code in this folder. It reads `.mcp.json`, which points at `http://localhost:3001/api/mcp`. If Laken runs on another port, set `LAKEN_URL`, for example `LAKEN_URL=http://localhost:3000 claude`. From another folder, add the server with `claude mcp add --transport http laken http://localhost:3001/api/mcp`.

The agent can read the board, send prompts from a node as you do at the composer, look at the previews and source of art nodes (zoomed into a region, or as rows of palette keys), write styles, duplicate and remove nodes, and select or open nodes for you. It works on the project open in the tab, and can open another of your projects. A prompt goes to Claude Opus unless the agent names another model from the composer's menu. Each prompt spends your credits with that model's provider (Anthropic or OpenRouter), as a prompt you send does.

The agent draws through Laken's model. Ask it to draw by hand ("draw it yourself"), and it writes the art file itself with `draw`. Each piece it starts is a node of its own, made from an art node, a style or nothing, and it keeps fixing that node in place until the piece is done. It never changes a node a prompt made. To change one, it draws a new node from it.

When several Laken tabs are open, only one is steered: the one you focused last.

The steered tab sends its answers to the server under its other loopback name. A page on `localhost` sends them to `127.0.0.1`, and a page on `127.0.0.1` sends them to `localhost`. A browser opens at most six connections to one name, and running prompts can hold all six on the page's own name. If the other name does not reach Laken, the tab uses the page's own name.

Both endpoints answer only requests that name this machine, so a deployed Laken refuses them. Those checks read request headers, which another computer can fake, so `pnpm dev` listens on `127.0.0.1` only. `pnpm dev -H 0.0.0.0` opens the server to your network again, and with it the board and your Anthropic credits to anyone on that network.

On `127.0.0.1` alone, Next does not see a server that another project runs on the same port, and `localhost` would then open that project. So `pnpm dev` first checks the port on both loopback addresses. When the port is taken, it moves to the next free one, as Next does. When you named the port with `-p` or `PORT`, it stops instead.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
