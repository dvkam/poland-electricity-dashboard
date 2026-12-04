import { defineConfig } from "oxfmt";

export default defineConfig({
  semi: true,
  singleQuote: false,
  tabWidth: 2,
  printWidth: 100,
  ignorePatterns: [
    "dist/**",
    "node_modules/**",
    "backend/**",
    "data/**",
    "playwright-report/**",
    "test-results/**",
    "pnpm-lock.yaml",
  ],
});
