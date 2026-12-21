import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // ESLint 9 is checked explicitly in CI with the flat-config CLI. Next 15's
  // bundled legacy lint runner reports a plugin-resolution error otherwise.
  eslint: {
    ignoreDuringBuilds: true,
  },
};

export default nextConfig;
