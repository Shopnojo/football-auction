import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals.js";
import nextTs from "eslint-config-next/typescript.js";

const normalizeConfigs = (value) => {
  const resolved = value?.default ?? value;
  return Array.isArray(resolved) ? resolved : resolved ? [resolved] : [];
};

export default defineConfig([
  ...normalizeConfigs(nextVitals),
  ...normalizeConfigs(nextTs),
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);
