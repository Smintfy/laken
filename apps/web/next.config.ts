import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The art is pixel art at its exported size, drawn at whole multiples: no resampling, no other format.
  images: { unoptimized: true },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
