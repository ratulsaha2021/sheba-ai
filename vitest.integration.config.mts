import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/** Integration tests talk to real services (Gemini, Supabase); they are kept out of `npm test`. */
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["tests/integration/**/*.int.test.ts"],
    fileParallelism: false,
  },
});
