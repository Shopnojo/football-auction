import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals.js";
import nextTs from "eslint-config-next/typescript.js";

const normalizeConfig = (value) => {
  const config = value?.default ?? value;
  return Array.isArray(config) ? config : config ? [config] : [];
};

export default defineConfig([
  ...normalizeConfig(nextVitals),
  ...normalizeConfig(nextTs),
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);
