import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/__tests__/**/*.test.ts"],
    environment: "node",
    // The export suite runs the CLI as a child process through tsx, which
    // loads Prisma and @brain/core cold each time — seconds per run, more
    // under a parallel `turbo run test`.
    testTimeout: 60_000,
  },
});
