import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = (file: string): string => fileURLToPath(new URL(`./src/${file}`, import.meta.url));

/** The entries of the package, read from their sources. */
export const sources = [
  { find: /^@openeugenia\/mood$/, replacement: src("index.ts") },
  { find: /^@openeugenia\/mood\/(fs|benchmark)$/, replacement: src("$1.ts") },
  { find: /^@openeugenia\/mood\/(text|providers)$/, replacement: src("$1/index.ts") },
  { find: /^@openeugenia\/mood\/react$/, replacement: src("react/index.ts") },
  { find: /^@openeugenia\/mood\/react\/graph\.css$/, replacement: src("react/graph.css") },
];

export default defineConfig({
  resolve: { alias: sources },
  test: { include: ["test/**/*.test.ts"] },
});
