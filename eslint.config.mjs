import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals.js";
import nextTs from "eslint-config-next/typescript.js";

const normalizeConfigs = (value) => {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.default)) return value.default;
  return value ? [value] : [];
};

export default defineConfig([
  ...normalizeConfigs(nextVitals),
  ...normalizeConfigs(nextTs),
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);
