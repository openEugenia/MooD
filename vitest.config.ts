import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = (file: string): string => fileURLToPath(new URL(`./src/${file}`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@openeugenia\/mood$/, replacement: src("index.ts") },
      { find: /^@openeugenia\/mood\/fs$/, replacement: src("fs.ts") },
      { find: /^@openeugenia\/mood\/benchmark$/, replacement: src("benchmark.ts") },
    ],
  },
  test: { include: ["test/**/*.test.ts"] },
});
