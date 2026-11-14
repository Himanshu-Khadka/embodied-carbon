import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: {
    include: ["tests/**/*.test.ts"],
    // database tests share one test database, so files take turns when it is set
    fileParallelism: !process.env.TEST_DATABASE_URL,
  },
});
