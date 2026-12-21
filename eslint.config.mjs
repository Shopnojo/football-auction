import nextVitals from "eslint-config-next/core-web-vitals.js";
import nextTs from "eslint-config-next/typescript.js";

const normalizeConfigs = (value) => {
  const resolved = value?.default ?? value;
  return (Array.isArray(resolved) ? resolved : resolved ? [resolved] : [])
    .flatMap((entry) => (Array.isArray(entry) ? entry : [entry]));
};

const nextConfig = [
  ...normalizeConfigs(nextVitals),
  ...normalizeConfigs(nextTs),
];

// These preset modules are flat-config-compatible in eslint-config-next 15.
// Do not wrap them in defineConfig: its extends normalizer rejects the Next
// preset's internal legacy compatibility entries in this dependency version.
export default [
  ...nextConfig,
  {
    ignores: [".next/**", "out/**", "build/**", "next-env.d.ts"],
  },
];
