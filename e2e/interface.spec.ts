import { expect, test, type Page } from "@playwright/test";

/** The active card. */
const active = (page: Page) => page.locator(".mood-card.is-active");
const card = (page: Page, name: string | RegExp) =>
  page.locator(".react-flow__node").and(page.getByLabel(name));
const press = async (page: Page, ...keys: string[]): Promise<void> => {
  for (const key of keys) await page.keyboard.press(key);
};

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => expect(error).toBeUndefined());
  await page.goto("/");
  await expect(card(page, /Demo wiki/)).toBeFocused();
});

/** From the root to the knowledge item “Lilith”. */
const toLilith = async (page: Page): Promise<void> => {
  await press(page, "ArrowRight", "ArrowRight");
  await expect(card(page, /: Lilith/)).toBeFocused();
};

test("the words of an author are not said to be those of the AI", async ({ page }) => {
  await page.goto("/?example=author");
  await expect(card(page, /Jane Doe/)).toBeFocused();
  await press(page, "ArrowRight", "ArrowRight");
  await expect(active(page)).toContainText("Lilith");
  await press(page, " ");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Her figure is older than the texts");
  await expect(dialog).not.toContainText("Written by the AI");
});

test("everything can be reached with the keyboard", async ({ page }) => {
  await press(page, "ArrowRight");
  await expect(active(page)).toContainText("Religion and beliefs");
  await press(page, "ArrowDown", "ArrowRight");
  await expect(active(page)).toContainText("Astronomy");
  await press(page, "ArrowLeft", "ArrowLeft", "ArrowRight");
  // The child visited last, not the first one
  await expect(active(page)).toContainText("Science");
  await press(page, "ArrowUp", "ArrowRight", "d", "ArrowRight", "ArrowRight");
  await expect(active(page)).toContainText("What is the link");
  await expect(active(page).getByRole("combobox")).toHaveAttribute("placeholder", /^Reply/);
});

test("the active card is at the center, at its real size, and the branch on one line", async ({
  page,
}) => {
  await toLilith(page);
  await page.waitForTimeout(700);
  const middle = async (name: string | RegExp) => {
    const box = (await card(page, name).boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width };
  };
  const { width, height } = page.viewportSize()!;
  const lilith = await middle(/: Lilith/);
  expect(Math.abs(lilith.x - width / 2)).toBeLessThan(2);
  expect(Math.abs(lilith.y - height / 2)).toBeLessThan(2);
  expect(lilith.width).toBe(352);
  expect(Math.abs((await middle(/Religion/)).y - lilith.y)).toBeLessThan(2);
});

test("a double click opens the page of a card, even if the first click moves it", async ({
  page,
}) => {
  await page.waitForTimeout(500);
  const box = (await card(page, /Science/).boundingBox())!;
  const at = [box.x + 20, box.y + 12] as const;
  await page.mouse.click(...at);
  // As slow as a hand: the card is on its way to the center.
  await page.waitForTimeout(200);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await expect(page.getByRole("dialog", { name: "Science" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(active(page)).toContainText("Science");
  // On the active card too, once.
  await active(page).locator(".mood-card__title").dblclick();
  await expect(page.getByRole("dialog", { name: "Science" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("the address keeps the active card, and Back closes a window", async ({ page }) => {
  await toLilith(page);
  const address = page.url();
  await page.reload();
  await expect(card(page, /: Lilith/)).toBeFocused();
  await press(page, " ");
  await expect(page.getByRole("dialog", { name: "Lilith" })).toBeVisible();
  expect(page.url()).toBe(`${address}?page`);
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(page.url()).toBe(address);
  await expect(card(page, /: Lilith/)).toBeFocused();
  await press(page, " ", "Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(page.url()).toBe(address);
});

test("a click moves the graph, and a link too", async ({ page }) => {
  await card(page, /Religion and beliefs/).click();
  await card(page, /: Lilith/).click();
  await press(page, " ");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("link", { name: "Black Moon" }).first().click();
  await expect(dialog).toHaveCount(0);
  await expect(active(page)).toContainText("Black Moon");
  await expect(card(page, /Astronomy/)).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("dialog", { name: "Lilith" })).toBeVisible();
});

test("the references unfold, with all they contain", async ({ page }) => {
  await toLilith(page);
  await press(page, "r", "ArrowRight");
  // They are of two classes: each one has its group.
  await expect(card(page, "Knowledge items (1)")).toBeVisible();
  await expect(card(page, "References (1)")).toBeFocused();
  await press(page, "ArrowRight");
  await expect(active(page)).toContainText("Article on Lilith");
  expect(page.url()).toContain("/references/+reference/");
  await press(page, "ArrowLeft", "ArrowLeft", "ArrowLeft");
  await expect(card(page, /: Lilith/)).toBeFocused();
});

test("a message starts a discussion, and the answer is written under it", async ({ page }) => {
  await toLilith(page);
  await press(page, "Enter");
  await page.keyboard.type("Where does Lilith come from?");
  await press(page, "Enter");
  await expect(card(page, /being written/)).toBeVisible();
  await expect(card(page, /^AI: This demo/)).toBeFocused();
  await expect(active(page).getByRole("link", { name: "Lilith" })).toBeVisible();
  await press(page, "ArrowLeft");
  await expect(active(page)).toContainText("Where does Lilith come from?");
  await press(page, "ArrowLeft", "ArrowLeft");
  await expect(active(page)).toContainText("Discussions (2)");
});

test("an answer can be stopped, and asked again", async ({ page }) => {
  await press(page, "Enter");
  await page.keyboard.type("Where does Lilith come from?");
  await press(page, "Enter");
  const ask = async (): Promise<void> => {
    await press(page, "/");
    await page.keyboard.type("ans");
    await press(page, "Enter");
  };
  const isStopped = async (): Promise<void> => {
    await expect(card(page, /^You: Where/)).toBeFocused();
    await expect(card(page, /^AI|^Answer/)).toHaveCount(0);
  };
  await expect(card(page, /being written/)).toBeFocused();
  await press(page, "Escape");
  await isStopped();
  await ask();
  // (The card moves while the text grows: a real click may miss it here.)
  await page.getByRole("button", { name: "Stop" }).dispatchEvent("click");
  await isStopped();
  await ask();
  await expect(card(page, /^AI: This demo/)).toBeFocused();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a command that fails says why", async ({ page }) => {
  await press(page, "/");
  await page.keyboard.type("describe");
  await press(page, "Enter");
  await expect(page.getByRole("alert")).toContainText("the demo has no AI");
  await expect(card(page, /Demo wiki/)).toBeFocused();
});

test("a message answers a flashcard", async ({ page }) => {
  await toLilith(page);
  await press(page, "ArrowRight", "Enter");
  await expect(active(page).getByRole("combobox")).toHaveAttribute("placeholder", /^Your answer/);
  await page.keyboard.type("Lilith");
  await press(page, "Enter");
  await expect(active(page)).toContainText("The expected answer is: Lilith");
  await press(page, "ArrowLeft");
  await expect(card(page, "You: Lilith, 1 child")).toBeFocused();
});

test("typing / lists the commands, and filters them", async ({ page }) => {
  await press(page, "/");
  const options = page.getByRole("option");
  await expect(options.first()).toContainText("/category");
  await page.keyboard.type("ren");
  await expect(options.first()).toContainText("/rename");
  await press(page, "Enter");
  await page.keyboard.type("My wiki");
  await press(page, "Enter");
  await expect(card(page, /^Category: My wiki/)).toBeFocused();
  // What is not sent stays in the field of its card.
  await press(page, "Enter");
  await page.keyboard.type("Not yet");
  await press(page, "Escape", "ArrowRight", "ArrowLeft");
  await expect(active(page).getByRole("combobox")).toHaveValue("Not yet");
});

test("a node is added, moved and deleted", async ({ page }) => {
  await press(page, "/");
  await page.keyboard.type("category History");
  await press(page, "Enter");
  await expect(card(page, "Category: History")).toBeFocused();
  await press(page, "/");
  await page.keyboard.type("move sci");
  await expect(page.getByRole("option").first()).toContainText("Science");
  await press(page, "Enter");
  await expect(card(page, /Science/)).toBeVisible();
  await expect(card(page, "Category: History")).toBeFocused();
  await press(page, "/");
  await page.keyboard.type("remove");
  await press(page, "Enter");
  await page.getByRole("dialog").getByRole("button", { name: "Confirm" }).click();
  await expect(card(page, /Science/)).toBeFocused();
  await expect(card(page, /History/)).toHaveCount(0);
});

test("a form is drawn from the attributes of the class", async ({ page }) => {
  await toLilith(page);
  await press(page, "/");
  await page.keyboard.type("edit");
  await press(page, "Enter");
  const dialog = page.getByRole("dialog", { name: "Lilith" });
  await dialog.getByLabel("Title").fill("Lilith, a demon");
  await dialog.getByLabel("Tags").fill("myth\ndemon");
  await dialog.getByLabel("References").selectOption({ index: 1 });
  // Escape does not lose what was written.
  await press(page, "Escape");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(card(page, /Lilith, a demon/)).toBeFocused();
  await press(page, " ");
  await expect(page.getByRole("dialog").getByText("myth, demon")).toBeVisible();
});

test("a class that needs more than a title opens its form, which says what is wrong", async ({
  page,
}) => {
  await page.goto("/?example=author");
  await expect(card(page, /^Author: Jane Doe/)).toBeFocused();
  await press(page, "m");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Add a node at the root").selectOption("author");
  await dialog.getByLabel("Title").fill("John");
  await dialog.getByLabel("Firstname").fill("John");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("alert")).toContainText("lastname");
  await dialog.getByLabel("Lastname").fill("Doe");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(card(page, "Author: John")).toBeFocused();
});

test("the menu searches while the query is being written", async ({ page }) => {
  await press(page, "m");
  await page.keyboard.type("apogee");
  const dialog = page.getByRole("dialog", { name: "Menu" });
  await dialog.locator(".mood-found").getByRole("link", { name: "Black Moon" }).first().click();
  await expect(active(page)).toContainText("Black Moon");
});

test("the page of an imported node says where it comes from", async ({ page }) => {
  await page.goto("/?import#/01M7E3YB80XW2R6TG9A4HSJ5MP");
  await expect(active(page)).toContainText("Article on Lilith");
  await active(page).locator(".mood-card__title").dblclick();
  const dialog = page.getByRole("dialog", { name: "Article on Lilith" });
  await expect(dialog.locator("footer")).toContainText("imported from");
  await expect(
    dialog.getByRole("link", { name: "https://github.com/jane-doe/site" }),
  ).toBeVisible();
  await expect(dialog).not.toContainText("imported_from");
});

test("a visibility changes in one click", async ({ page }) => {
  await press(page, "/");
  await page.keyboard.type("category History");
  await press(page, "Enter", "ArrowLeft");
  await expect(card(page, "Category: History").getByText("Public")).toBeAttached();
  await active(page).getByRole("button", { name: "Public: make it private" }).click();
  await expect(active(page).getByRole("button", { name: /^Private/ })).toBeVisible();
  // It is passed down.
  await expect(card(page, "Category: History").getByText("Private")).toBeAttached();
});

test("without the right to change anything, nothing can be written", async ({ page }) => {
  await page.goto("/?read");
  await expect(card(page, /Demo wiki/)).toBeFocused();
  await expect(page.getByRole("combobox")).toHaveCount(0);
  await press(page, " ");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit" })).toHaveCount(0);
});

test("the cards jump to their place when animations are reduced", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await toLilith(page);
  const offset = async (): Promise<number> => {
    const box = (await active(page).boundingBox())!;
    return Math.abs(box.x + box.width / 2 - page.viewportSize()!.width / 2);
  };
  // Well before the end of the animation
  await expect.poll(offset, { timeout: 150, intervals: [20] }).toBeLessThan(2);
});

test.describe("with an app", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/?app");
    await expect(card(page, /Demo wiki/)).toBeFocused();
  });

  test("its cards are shown among the nodes, and kept in the address", async ({ page }) => {
    await toLilith(page);
    await press(page, "ArrowRight", "ArrowDown");
    await expect(active(page)).toContainText("What about Lilith?");
    await expect(active(page)).toContainText("It is not in the repository yet.");
    await expect(active(page).getByRole("combobox")).toHaveCount(0);
    await page.reload();
    await expect(card(page, "Idea: What about Lilith?")).toBeFocused();
    // An answer of a quiz, under the flashcard
    await press(page, "ArrowUp", "Enter");
    await page.keyboard.type("Lilita");
    await press(page, "Enter");
    await expect(active(page)).toContainText("The expected answer is: Lilith");
    await press(page, "ArrowLeft");
    await expect(card(page, "You: Lilita, 1 child")).toBeFocused();
    expect(page.url()).toContain("/shown/");
    await press(page, "ArrowLeft", "ArrowLeft");
    await expect(card(page, /: Lilith/)).toBeFocused();
  });

  test("it completes a card, with its own commands", async ({ page }) => {
    await expect(active(page)).toContainText("Subject");
    await press(page, "Enter");
    const field = active(page).getByRole("combobox");
    await expect(field).toHaveAttribute("placeholder", /^Write to the app/);
    await page.keyboard.type("Hello");
    await press(page, "Enter");
    await expect(page.getByRole("alert")).toContainText("The app received: Hello");
    await press(page, "/");
    await expect(page.getByRole("option").first()).toContainText("/count");
    await expect(page.getByRole("option", { name: "/remove" })).toHaveCount(0);
    await field.fill("A text that is long enough");
    await active(page).getByRole("button", { name: "Count its words" }).click();
    await expect(page.getByRole("alert")).toContainText("6 word(s)");
    await expect(field).toHaveValue("");
  });

  test("it saves the changes itself", async ({ page }) => {
    await expect(active(page)).toContainText("0 change(s)");
    await press(page, "/");
    await page.keyboard.type("rename My wiki");
    await press(page, "Enter");
    await expect(card(page, /^Subject: My wiki/)).toBeFocused();
    await press(page, "/");
    await page.keyboard.type("category History");
    await press(page, "Enter");
    await expect(card(page, "Subject: History")).toBeFocused();
    await expect(active(page)).toContainText("2 change(s)");
  });
});
