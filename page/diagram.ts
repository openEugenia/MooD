/**
 * Draws `classes.mmd` with Mermaid, into the `classes.svg` that the page contains: the page then
 * needs neither Mermaid nor JavaScript to show it. To run after a change of the diagram, with
 * `pnpm page:diagram`: it opens a browser, and downloads Mermaid.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "@playwright/test";

const MERMAID = "https://cdn.jsdelivr.net/npm/mermaid@13.0.0/dist/mermaid.min.js";

const LABEL =
  "Class diagram. Author, Library, Reference and Section inherit from Node. An author contains a library, which contains references, which contain sections.";

const here = (path: string): URL => new URL(path, import.meta.url);
const inter = readFileSync(
  createRequire(import.meta.url)
    .resolve("@openeugenia/graphic-charter/css")
    .replace(/[^/]+$/, "fonts/inter/inter-latin-wght-normal.woff2"),
);

const browser = await chromium.launch();
const page = await browser.newPage();
// The size of the boxes depends on the font.
await page.setContent(`<style>@font-face {
  font-family: Inter; font-weight: 100 900;
  src: url(data:font/woff2;base64,${inter.toString("base64")});
}</style>`);
await page.addScriptTag({ url: MERMAID });
const drawn = await page.evaluate(
  async (text) => {
    await Promise.all([document.fonts.load("14px Inter"), document.fonts.load("bold 14px Inter")]);
    const { mermaid } = globalThis as unknown as {
      mermaid: {
        initialize(options: object): void;
        render(id: string, text: string): Promise<{ svg: string }>;
      };
    };
    mermaid.initialize({
      startOnLoad: false,
      htmlLabels: false,
      fontFamily: "Inter",
      fontSize: 14,
      class: { htmlLabels: false, hideEmptyMembersBox: true },
    });
    return (await mermaid.render("classes", text)).svg;
  },
  readFileSync(here("classes.mmd"), "utf8"),
);
await browser.close();

// The colors are those of the page (`page.css`).
const svg = drawn
  .replace(/<style>[\s\S]*?<\/style>/g, "")
  .replace(/ (style|filter|fill|stroke|stroke-[a-z]+|data-ast|data-color-id)="[^"]*"/g, "")
  .replace(
    /^<svg [^>]*?(viewBox="[^"]*")[^>]*>/,
    `<svg xmlns="http://www.w3.org/2000/svg" $1 role="img" aria-label="${LABEL}">`,
  )
  .replaceAll("><", ">\n<");
writeFileSync(here("classes.svg"), `${svg}\n`);
