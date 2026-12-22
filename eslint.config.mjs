import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // Browser globals that type-check when a variable was forgotten: the order
    // screen passed `window.status` (always "") as the order's status.
    files: ["src/**/*.{ts,tsx}"],
    rules: { "no-restricted-globals": ["error", "status", "name", "event"] },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Flutter build output (generated web/JS inside the role apps).
    "apps/**/build/**",
    "apps/**/.dart_tool/**",
  ]),
]);

export default eslintConfig;
