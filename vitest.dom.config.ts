import { defineConfig } from "vitest/config";

// What needs a document: the Workers runtime of vitest.config.ts has none.
export default defineConfig({
  test: {
    environment: "jsdom",
    include: ["web/**/*.dom.test.tsx"],
  },
});
