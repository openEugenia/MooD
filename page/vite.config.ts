import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { sources } from "../vitest.config.ts";
import { repository } from "./files.ts";
import { typescript } from "./highlight.ts";

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/** `connect-src 'none'`: what is written in the demo cannot leave the page. */
const POLICY = [
  "default-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

/** The rows of the benchmark, from the README: name, nodes found, right answers, tokens. */
function benchmark(): string {
  const rows = [
    ...readFileSync(here("../README.md"), "utf8").matchAll(
      /^\| ([^|]+) \| (\d+)% \| (\d+)% \| ([\d,]+) \|$/gm,
    ),
  ];
  if (rows.length === 0) throw new Error("The README has no table of the benchmark any more.");
  const tokens = (text: string): number => Number(text.replace(",", ""));
  const most = Math.max(...rows.map((row) => tokens(row[4]!)));
  const cell = (share: number, text: string): string =>
    `<td><span style="--share: ${share.toFixed(3)}">${text}</span></td>`;
  return rows
    .map(([, name, found, right, read]) =>
      [
        `<tr${name === "Meaning" ? ' class="is-best"' : ""}><th scope="row">${name}</th>`,
        cell(Number(found) / 100, `${found}%`),
        cell(Number(right) / 100, `${right}%`),
        cell(tokens(read!) / most, read!),
        "</tr>",
      ].join(""),
    )
    .join("\n");
}

const read = (path: string): string => readFileSync(here(path), "utf8").trimEnd();

/** Puts in the pages what other files say: an example, code that is type-checked, the measures. */
const content: Plugin = {
  name: "content",
  transformIndexHtml: {
    order: "pre",
    handler: (html) => {
      const author = repository(here("../examples/author/repository"), read("classes.mmd"));
      return html
        .replace(/<!-- part: (\w+) -->/g, (_, name: string) => read(`parts/${name}.html`))
        .replace(/<!-- code: (\S+) -->/g, (_, path: string) => typescript(read(path)))
        .replace("<!-- diagram -->", () => read("classes.svg"))
        .replace("<!-- folders -->", () => author.tree)
        .replace("<!-- texts -->", () => author.files)
        .replace("<!-- benchmark -->", benchmark);
    },
  },
};

const policy: Plugin = {
  name: "policy",
  apply: "build", // The development server needs a connection to the page.
  transformIndexHtml: (html) =>
    html.replace(
      '<meta charset="utf-8" />',
      `$&\n    <meta http-equiv="Content-Security-Policy" content="${POLICY}" />`,
    ),
};

export default defineConfig({
  root: here("."),
  base: "./",
  plugins: [content, policy, react()],
  resolve: { alias: sources },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rolldownOptions: { input: [here("index.html"), here("how-it-works.html")] },
    target: "es2023",
    // The first browsers with `light-dark()`: rewritten for older ones, it ignores the dark parts.
    cssTarget: ["chrome123", "firefox120", "safari17.5"],
  },
});
