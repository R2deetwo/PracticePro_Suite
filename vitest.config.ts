import { defineConfig, configDefaults } from "vitest/config";
import path from "path";

// Round 10 — in-repo test suite (previously the resolver tests lived only
// in an agent sandbox and were lost to resets twice; the SaaS hardening
// plan moves them INTO the repo and wires them into CI before any deploy).
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.{ts,tsx}"],
    // The agent-system suite runs on Node's native runner (node --test,
    // npm script test:agent-system) because it needs zero dependencies;
    // exclude it from vitest so `vitest run` does not try to execute
    // node:test registrations as vitest suites.
    exclude: [...configDefaults.exclude, "tests/agent-system/**"],
    // Fail loudly on unhandled rejections — silent failures are exactly
    // what this round is about eliminating.
    dangerouslyIgnoreUnhandledErrors: false,
    reporters: ["default"],
  },
  resolve: {
    // Nothing special needed: convex/ files import ./_generated/* which
    // are committed, and convex/server resolves via node_modules.
    alias: {},
  },
});
