import { defineConfig } from "eslint/config";
import nextCoreWebVitals from "eslint-config-next/core-web-vitals";

export default defineConfig([
  {
    extends: [...nextCoreWebVitals],
    rules: {
      "react/no-unescaped-entities": "off",
      // React Compiler lint (eslint-plugin-react-hooks v7) is much stricter than
      // Next 14's core-web-vitals. Keep the existing app compiling; adopt later.
      "react-hooks/immutability": "off",
      "react-hooks/purity": "off",
      "react-hooks/refs": "off",
      "react-hooks/set-state-in-effect": "off",
    },
  },
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      // The built server (scripts/build-server.mjs).
      "dist/**",
      // Claude Code keeps its working copies here; they are other checkouts of this repo.
      ".claude/**",
      "out/**",
      "build/**",
      "next-env.d.ts",
      // Copied unchanged from Chickadee (lib/read-aloud/vendor/README.md).
      "lib/read-aloud/vendor/**",
    ],
  },
]);
