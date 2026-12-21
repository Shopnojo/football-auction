import { globalIgnores } from "eslint/config";
import { createRequire } from "node:module";
import { FlatCompat } from "@eslint/eslintrc";

const require = createRequire(import.meta.url);
const compat = new FlatCompat({
  baseDirectory: process.cwd(),
  resolvePluginsRelativeTo: process.cwd(),
  recommendedConfig: require("eslint/conf/eslint-recommended"),
  allConfig: require("eslint/conf/eslint-all"),
});

// eslint-config-next 15 exports legacy shareable names; FlatCompat converts
// those configurations for the ESLint 9 CLI without muting actual lint errors.
export default [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
];
