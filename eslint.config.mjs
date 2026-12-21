import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals.js";
import nextTs from "eslint-config-next/typescript.js";
import { fixupConfigRules } from "@eslint/compat";

const normalizeConfigs = (value) => {
  const resolved = value?.default ?? value;
  return (Array.isArray(resolved) ? resolved : resolved ? [resolved] : [])
    .flatMap((entry) => (Array.isArray(entry) ? entry : [entry]));
};

export default defineConfig([
  ...fixupConfigRules([...normalizeConfigs(nextVitals), ...normalizeConfigs(nextTs)]),
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);
