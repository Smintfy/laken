import type { NextConfig } from "next";

/**
 * The engine's browser worker runs art files, which are code a model wrote. A worker takes its
 * Content-Security-Policy from its own script's response, so this one may load only this server's
 * scripts and eval art (load.ts), and connect nowhere. Pages ignore a policy sent with a script.
 * Turbopack serves a worker's entry as /_next/static/chunks/turbopack-worker-*.js, in dev and in a build.
 */
const WORKER_CSP = "default-src 'none'; script-src 'self' 'unsafe-eval'";

const turbopack: NextConfig["turbopack"] = {
  rules: {
    "*.css": {
      loaders: ["@tailwindcss/turbopack"],
      as: "*.css",
    },
  },
};

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  turbopack,
  headers: () => [
    { source: "/_next/static/chunks/turbopack-worker-:entry", headers: [{ key: "Content-Security-Policy", value: WORKER_CSP }] },
  ],
};

/**
 * The server the `laken` package ships, which packages/laken builds with LAKEN_PACKAGE_BUILD=1. It
 * goes to its own folder and tsconfig, so the editor's .next and route types stay as they are. It
 * forks the host the package compiles, not this folder's source. Its folder sits under
 * node_modules, which may be read-only, so the route cache stays in memory. Its browser source maps
 * tell the package's notices which libraries the chunks hold, and the package leaves them out.
 */
const packageConfig: NextConfig = {
  ...nextConfig,
  distDir: ".next-package",
  output: "standalone",
  typescript: { tsconfigPath: "tsconfig.package.json", ignoreBuildErrors: true },
  experimental: { isrFlushToDisk: false },
  productionBrowserSourceMaps: true,
  turbopack: { ...turbopack, resolveAlias: { "./host-entry.ts": "./src/lib/host/host-entry.package.ts" } },
};

export default process.env.LAKEN_PACKAGE_BUILD === "1" ? packageConfig : nextConfig;
