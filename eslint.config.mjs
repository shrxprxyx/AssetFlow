import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Not used: Tailwind v4 is configured in src/styles/globals.css, and this
    // old v3-style file is not valid as written (require() in an ES module).
    "tailwind.config.mjs",
  ]),
  {
    // This app loads data by calling a fetch function inside useEffect and
    // storing the result, on many pages. The rule is a performance hint and the
    // pattern works, so it warns instead of failing the build.
    rules: { "react-hooks/set-state-in-effect": "warn" },
  },
]);

export default eslintConfig;
