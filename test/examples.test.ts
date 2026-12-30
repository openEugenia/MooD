import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { memoryStore, Message, Reference, Repository } from "@openeugenia/mood";
import { folder } from "@openeugenia/mood/fs";
import { Author } from "../examples/author/classes.ts";
import { Category, classes, Flashcard, Knowledge, Quiz } from "../examples/eugenia/classes.ts";

const path = (file: string): string => fileURLToPath(new URL(`../${file}`, import.meta.url));

describe("the author", () => {
  const open = (): Promise<Repository> =>
    Repository.open(folder(path("examples/author/repository")), { classes: [Author] });

  it("uses the class shown in the README", async () => {
    const readme = await readFile(path("README.md"), "utf8");
    const code = await readFile(path("examples/author/classes.ts"), "utf8");
    expect(readme).toContain(`\`\`\`ts\n${code}\`\`\``);
  });

  it("is valid, and typed", async () => {
    const repository = await open();
    expect(repository.validate()).toEqual([]);
    const [jane] = repository.find(Author);
    expect(jane!.attributes.affiliation).toBe("University of Example");
    expect(jane!.full_name()).toBe("Jane Doe");
    expect(await jane!.infer_description()).toBe("Jane Doe");
    expect(jane!.children.map((n) => n.type)).toEqual(["library"]);
  });

  it("can be imported in another repository, with its library", async () => {
    const conference = await Repository.open(memoryStore(), { classes: [Author] });
    const site = {
      repo: "https://github.com/jane-doe/site",
      store: folder(path("examples/author/repository")),
    };
    const { node, problems } = await conference.import(site, "index.md", { folder: "authors" });
    expect(problems).toEqual([]);
    expect(node.path).toBe("authors/jane-doe");
    expect(conference.validate()).toEqual([]);
    const [article] = conference.find(Reference);
    expect(await article!.tree_index_status()).toBe(
      await (await open()).get(article!.id)!.description_status(),
    );
    const [check, ...others] = await conference.checkImports(async () => ({ ...site }));
    expect([check!.status, ...others.map((o) => o.status)]).toEqual([
      "current",
      "current",
      "current",
    ]);
  });

  it("can be read without its class", async () => {
    const repository = await Repository.open(folder(path("examples/author/repository")));
    const [jane] = repository.roots;
    expect(jane!.title).toBe("Jane Doe");
    expect(jane!.type).toBe("author");
    expect(jane!.frontmatter.lastname).toBe("Doe");
    expect(repository.validate().map((p) => [p.level, p.code])).toEqual([
      ["warning", "unknown-type"],
    ]);
  });
});

describe("Eugenia", () => {
  const open = (): Promise<Repository> =>
    Repository.open(folder(path("examples/eugenia/repository")), { classes });

  it("is valid", async () => {
    const repository = await open();
    expect(repository.validate()).toEqual([]);
    expect(repository.changes).toEqual([]);
    expect(repository.roots.map((n) => n.title)).toEqual(["Library", "Demo wiki"]);
    expect(repository.find(Category)).toHaveLength(4);
  });

  it("has an index that is up to date, in the order of the reference", async () => {
    const repository = await open();
    const reference = repository.find(Reference).find((r) => r.sections.length > 0)!;
    expect(await reference.tree_index_status()).toBe("current");
    expect(reference.description).toMatch(/^This article explains/);
    expect(reference.sections.map((s) => s.title)).toEqual([
      "A point, not a body",
      "Mean and true Black Moon",
      "A slow cycle",
      "The name",
    ]);
  });

  it("reads flashcards, references and backlinks", async () => {
    const repository = await open();
    const [card] = repository.find(Flashcard);
    expect(card!.expected_answer).toBe("Lilith");
    const lilith = repository.find(Knowledge).find((n) => n.title === "Lilith")!;
    expect(card!.parent).toBe(lilith);
    expect(lilith.relative_nodes.map((n) => n.title)).toEqual(["Article on Lilith", "Black Moon"]);
    expect(lilith.backlinks().map((n) => n.title)).toEqual([
      "Lilith and the Black Moon",
      "Demo wiki",
      "Black Moon",
    ]);
  });

  it("reads a discussion as a tree, and a quiz as a discussion", async () => {
    const repository = await open();
    const lilith = repository.find(Knowledge).find((n) => n.title === "Lilith")!;
    const [discussion] = lilith.discussions;
    const last = repository.find(Message).find((m) => m.content.startsWith("Thanks"))!;
    expect(last.discussion).toBe(discussion);
    expect(last.thread().map((m) => m.author)).toEqual(["user", "ai", "user"]);
    const [quiz] = repository.find(Quiz);
    expect(quiz!.about!.title).toBe("Religion and beliefs");
    expect(repository.discussions).toHaveLength(2);
  });
});
