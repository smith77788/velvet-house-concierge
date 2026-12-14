import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Postgres tests (*.db.test.ts) share one TEST_DATABASE_URL and drop/recreate
// tables, so they run one file at a time; plain unit tests stay parallel.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["src/**/*.test.ts"],
          exclude: ["src/**/*.db.test.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "db",
          include: ["src/**/*.db.test.ts"],
          fileParallelism: false,
          // Test databases record a valid 18+/consent check for every new
          // profile (src/test-utils/auto-verify.ts); the gate's own test opts out.
          globalSetup: ["./src/test-utils/db-global-setup.ts"],
        },
      },
    ],
  },
});
