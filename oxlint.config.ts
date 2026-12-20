import { defineConfig } from "oxlint";

export default defineConfig({
  plugins: ["typescript", "react", "jsx-a11y", "import"],
  jsPlugins: [{ name: "react-compiler", specifier: "eslint-plugin-react-hooks" }],
  options: { typeAware: true },
  categories: {
    correctness: "error",
  },
  rules: {
    "react/button-has-type": "error",
    "typescript/no-explicit-any": "error",
    "typescript/no-floating-promises": "error",
    "typescript/no-misused-promises": "error",
    "typescript/no-unsafe-assignment": "error",
    "typescript/no-unsafe-member-access": "error",
    "typescript/no-unsafe-call": "error",
    "typescript/no-unsafe-return": "error",
    "react/rules-of-hooks": "error",
    "react/exhaustive-deps": "error",
    "react-compiler/config": "error",
    "react-compiler/error-boundaries": "error",
    "react-compiler/gating": "error",
    "react-compiler/globals": "error",
    "react-compiler/immutability": "error",
    "react-compiler/incompatible-library": "error",
    "react-compiler/preserve-manual-memoization": "error",
    "react-compiler/purity": "error",
    "react-compiler/refs": "error",
    "react-compiler/set-state-in-effect": "error",
    "react-compiler/set-state-in-render": "error",
    "react-compiler/static-components": "error",
    "react-compiler/unsupported-syntax": "error",
    "react-compiler/use-memo": "error",
    "jsx-a11y/alt-text": "error",
    "jsx-a11y/label-has-associated-control": "error",
    "jsx-a11y/prefer-tag-over-role": "off",
  },
  overrides: [
    {
      files: ["src/**/*.tsx"],
      rules: { "react/forbid-elements": ["error", { forbid: ["details", "dialog", "a"] }] },
    },
    {
      files: ["src/Disclosure.tsx"],
      rules: { "react/forbid-elements": ["error", { forbid: ["dialog", "a"] }] },
    },
    {
      files: ["src/Evidence.tsx"],
      rules: { "react/forbid-elements": ["error", { forbid: ["details", "a"] }] },
    },
    {
      files: ["src/CommandLink.tsx"],
      rules: { "react/forbid-elements": ["error", { forbid: ["details", "dialog"] }] },
    },
  ],
  ignorePatterns: ["dist", "node_modules", "backend", "data", "playwright-report", "test-results"],
});
