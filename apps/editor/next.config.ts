import type { NextConfig } from "next";

/**
 * The engine's browser worker runs art files, which are code a model wrote. A worker takes its
 * Content-Security-Policy from its own script's response, so this one may load only this server's
 * scripts and eval art (load.ts), and connect nowhere. Pages ignore a policy sent with a script.
 * Turbopack serves a worker's entry as /_next/static/chunks/turbopack-worker-*.js, in dev and in a build.
 */
const WORKER_CSP = "default-src 'none'; script-src 'self' 'unsafe-eval'";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  headers: () => [
    { source: "/_next/static/chunks/turbopack-worker-:entry", headers: [{ key: "Content-Security-Policy", value: WORKER_CSP }] },
  ],
};

export default nextConfig;
