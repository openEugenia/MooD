/** The pages of the project (`page/`), as they are published. */
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

test.use({ baseURL: "http://localhost:4175/" });

const active = (page: Page) => page.locator(".mood-card.is-active");
const file = (page: Page) => page.locator("#file");
const path = (page: Page) => page.locator(".file__path");
const check = (page: Page) => page.locator(".file__check");

/** Changes a piece of the file that is shown. */
const edit = async (page: Page, from: string, to: string): Promise<void> => {
  const text = await file(page).inputValue();
  expect(text).toContain(from);
  await file(page).fill(text.replace(from, to));
};

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => expect(error).toBeUndefined());
  // What its security policy refuses is told in the console.
  page.on("console", (message) => expect(message.type()).not.toBe("error"));
  await page.goto("/");
  await expect(active(page)).toContainText("Lilith");
});

const box = (page: Page, name: string) => page.locator(`svg [data-id="${name}"]`);
const shown = (page: Page) => page.locator("#object pre:visible");
const folders = (page: Page) => page.locator(".tree");

test("choosing a class shows its file, its folder and what it adds", async ({ page }) => {
  await expect(box(page, "Author")).toHaveAttribute("aria-pressed", "true");
  await expect(shown(page)).toContainText("firstname: Jane");
  await expect(shown(page).locator(".own")).toHaveText([
    "firstname: Jane",
    "lastname: Doe",
    "affiliation: University of Example # until 2027",
  ]);
  await box(page, "Reference").click();
  await expect(page.locator("#path")).toHaveText("library/article-on-lilith/index.md");
  await expect(shown(page)).toContainText("url: https://example.org/lilith");
  await expect(folders(page).locator('[aria-pressed="true"]')).toHaveText("index.md Reference");
  await expect(page.locator("#object .edge.is-active")).toHaveCount(1);
  await expect(page.locator("[data-about]:visible")).toContainText("make_tree_index()");
});

test("choosing a file shows its class, with the keyboard too", async ({ page }) => {
  await folders(page).getByRole("button", { name: "the-first-wife-of-adam" }).click();
  await expect(box(page, "Section")).toHaveAttribute("aria-pressed", "true");
  await expect(shown(page)).toContainText("title: The first wife of Adam");
  await expect(shown(page).locator(".own")).toHaveText(["order: 2"]);
  await box(page, "Node").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#object .edge.is-active")).toHaveCount(4);
  await expect(page.locator("[data-about]:visible")).toContainText("Every file is a Node");
});

test("on a phone, the diagram moves to the class of the file", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const isInside = (): Promise<boolean> =>
    box(page, "Section").evaluate((element) => {
      const [own, place] = [element, element.closest(".scroll")!].map((e) =>
        e.getBoundingClientRect(),
      );
      return own!.left >= place!.left && own!.right <= place!.right;
    });
  expect(await isInside()).toBe(false);
  await folders(page).getByRole("button", { name: "origins" }).click();
  await expect.poll(isInside).toBe(true);
});

test("the file of the active card is beside the graph", async ({ page }) => {
  await expect(path(page)).toHaveText("wiki/religion-and-beliefs/lilith/index.md");
  await expect(file(page)).toHaveValue(/title: Lilith\n/);
  await expect(check(page)).toHaveText("The class “knowledge” accepts this file.");
  await page.getByRole("button", { name: "Reference", exact: true }).click();
  await expect(active(page)).toContainText("Wikipedia: Black Moon Lilith");
  await expect(file(page)).toHaveValue(/type: reference\n/);
});

test("a change of the file changes its card, and is checked by its class", async ({ page }) => {
  await edit(page, "title: Lilith", "title: Lilith, the first wife");
  await expect(active(page)).toContainText("Lilith, the first wife");
  await edit(page, "visibility: public", "visibility: maybe");
  await expect(check(page)).toContainText("visibility");
  await expect(check(page)).toContainText("expected one of");
  // A file that cannot be read any more stays on the screen while it is being corrected.
  await edit(page, "visibility: maybe", "visibility: [public");
  await expect(check(page)).toContainText("Invalid YAML");
  await expect(file(page)).toBeFocused();
  await edit(page, "visibility: [public", "visibility: public");
  await expect(check(page)).toContainText("accepts this file");
  await page.getByRole("heading", { level: 1 }).click();
  await expect(active(page)).toContainText("Lilith, the first wife");
});

test("a message written in a card becomes a file, with the answer", async ({ page }) => {
  await active(page).getByRole("combobox").fill("Where does Lilith come from?");
  await page.keyboard.press("Enter");
  await expect(active(page)).toContainText("This demo has no AI");
  await expect(path(page)).toHaveText("discussions/where-does-lilith-come-from/1/1/index.md");
  await expect(file(page)).toHaveValue(/author: ai\nbased_on: \[/);
});

test("an author is imported, and remembers the source", async ({ page }) => {
  const button = page.getByRole("button", { name: "Import an author" });
  await button.click();
  await expect(active(page)).toContainText("Jane Doe");
  await expect(file(page)).toHaveValue(/imported_from:\n {2}repo: https:\/\/github\.com\/jane-doe/);
  // A second time, it is only shown again.
  await page.getByRole("button", { name: "Category" }).click();
  await expect(active(page)).toContainText("Religion and beliefs");
  await button.click();
  await expect(path(page)).toHaveText("authors/jane-doe/index.md");
});

test("the wheel scrolls the page over the graph", async ({ page }) => {
  await active(page).hover();
  await page.mouse.wheel(0, 200);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
});

test("the pages ask nothing to other sites, and their links lead somewhere", async ({ page }) => {
  const others: string[] = [];
  page.on("request", (request) => {
    if (!/^(http:\/\/localhost:4175\/|data:|blob:)/.test(request.url())) others.push(request.url());
  });
  const [home, more] = ["http://localhost:4175/", "http://localhost:4175/how-it-works.html"];
  const links = new Set<string>();
  const ids = new Map<string, string[]>();
  for (const address of [home, more]) {
    await page.goto(address!);
    if (address === home) await expect(active(page)).toBeVisible();
    ids.set(address!, await page.locator("[id]").evaluateAll((all) => all.map((e) => e.id)));
    const found = page.locator("a:not(#demo a)");
    for (const link of await found.evaluateAll((all) =>
      all.map((a) => (a as HTMLAnchorElement).href),
    ))
      links.add(link);
  }
  expect(others).toEqual([]);
  expect(links.size).toBeGreaterThan(15);
  for (const link of links) {
    const [address, id] = link.split("#");
    if (ids.has(address!)) {
      if (id) expect(ids.get(address!)).toContain(id);
    } else expect(link).toMatch(/^https:\/\/(github\.com\/openEugenia|openeugenia\.github\.io)\b/);
  }
});

test("it shows the measures of the README", async ({ page }) => {
  await page.goto("/how-it-works.html");
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  const rows = page.locator(".bars tbody tr");
  await expect(rows).toHaveCount(7);
  for (const row of await rows.all()) {
    const cells = await row.locator("th, td").allTextContents();
    expect(readme).toContain(`| ${cells.join(" | ")} |`);
  }
});

for (const path of ["/", "/how-it-works.html"])
  test(`nothing in ${path} is wider than the screen`, async ({ page }) => {
    await page.goto(path);
    for (const width of [360, 720, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      const extra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(extra, `${width} pixels`).toBe(0);
    }
  });

test("without JavaScript, everything but the demo can be read", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("http://localhost:4175/");
  await expect(page.locator("#demo")).toContainText("It needs JavaScript");
  await expect(page.getByRole("img", { name: /^Class diagram/ })).toBeVisible();
  await expect(shown(page)).toContainText("firstname: Jane");
  await expect(page.locator("[data-about]:visible")).toHaveCount(1);
  await page.goto("http://localhost:4175/how-it-works.html");
  await expect(page.locator("#classes pre")).toContainText("export class Author extends Node");
  await expect(page.locator(".bars tbody tr")).toHaveCount(7);
  await context.close();
});
