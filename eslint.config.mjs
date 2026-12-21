import { globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const normalizeConfigs = (value) => {
  const configs = Array.isArray(value) ? value : [value];
  return configs.flatMap((config) => {
    const resolved = config?.default ?? config;
    return Array.isArray(resolved) ? resolved : resolved ? [resolved] : [];
  });
};

export default [
  ...normalizeConfigs(nextVitals),
  ...normalizeConfigs(nextTs),
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
];
