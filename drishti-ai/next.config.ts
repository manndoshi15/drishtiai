import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Root has its own package-lock.json (the Python/pipeline side of this
  // repo), which Turbopack otherwise misdetects as the workspace root.
  turbopack: {
    root: path.join(__dirname),
  },
};

export default nextConfig;
