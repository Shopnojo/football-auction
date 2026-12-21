import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Lint is a separate CI gate; Next 15's built-in lint runner is incompatible
  // with this repository's ESLint 9 flat configuration.
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
