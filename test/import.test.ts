import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  Book,
  idOf,
  Library,
  memoryStore,
  Node,
  originOf,
  Reference,
  Repository,
  Section,
  type ImportCheck,
  type ImportSource,
  type NodeClass,
} from "../src/index.ts";
import { fingerprint } from "../src/derived.ts";
import { fake, file, NOW, open } from "./helpers.ts";

class Author extends Node {
  static override type = "author";
  static override children: NodeClass[] = [Library];
  static override schema = Node.schema.extend({
    firstname: z.string(),
    portrait: z.string().optional(),
  });
  declare attributes: z.infer<typeof Author.schema>;
}

class Talk extends Node {
  static override type = "talk";
  static override children: NodeClass[] = [Node];
  static override order_by: string | undefined = "order";
  static override schema = Node.schema.extend({
    order: z.number().optional(),
    speaker: idOf(Author).optional(),
    chair: idOf(Author).optional(),
    references: z.array(idOf(Reference)).optional(),
  });
  declare attributes: z.infer<typeof Talk.schema>;
}

const classes = [Author, Talk];
const REPO = "https://github.com/jane-doe/site";
const PICTURE = new Uint8Array([137, 80, 78, 71, 0, 255]);

/** The site of an author, with what the repository of a site also holds. */
const SITE: Record<string, string | Uint8Array> = {
  "index.md": file(
    { id: "jane", type: "author", title: "Jane Doe", firstname: "Jane", visibility: "public" },
    "Works on [the Moon](library/moon/index.md) ![Jane](jane.png)",
  ),
  "jane.png": PICTURE,
  "other.png": PICTURE,
  "README.md": "How this site is built",
  "package.json": "{}",
  "_summary.md": file({ type: "description", made_from: { jane: "1234567" } }, "An author."),
  "_summary.public.md": file({ type: "description", made_from: {} }, "For everyone."),
  "_embedding.json": "{}",
  "library/index.md": file({ id: "lib", type: "library", title: "Library" }),
  "library/moon/index.md": file(
    { id: "moon", type: "book", title: "The Moon", file: "moon.pdf", isbn: "12" },
    "By [Jane](../../index.md), after [the sources](../sources/index.md#first).",
  ),
  "library/moon/moon.pdf": PICTURE,
  "library/moon/_index/index.md": file({ type: "summary", made_from: { moon: "1" } }, "About it."),
  "library/moon/_index/origins/index.md": file(
    { id: "origins", type: "section", title: "Origins", order: 1 },
    "It is old.",
  ),
  "library/sources/index.md": file({ id: "sources", type: "reference", title: "Sources" }),
};

const source = (
  files: Record<string, string | Uint8Array>,
  options: Partial<ImportSource> = {},
): ImportSource => ({ repo: REPO, commit: "8f3c2d1", store: memoryStore(files), ...options });

const without = (files: typeof SITE, ...paths: string[]): typeof SITE =>
  Object.fromEntries(Object.entries(files).filter(([p]) => !paths.some((q) => p.startsWith(q))));

const statuses = (checks: ImportCheck[]): Record<string, string> =>
  Object.fromEntries(checks.map((c) => [c.node.id, c.status]));

describe("importing a node", () => {
  it("copies it with what it contains, and says where it comes from", async () => {
    const { repository, store } = await open({}, { classes });
    const { node, nodes, problems } = await repository.import(source(SITE), "index.md", {
      folder: "authors",
    });
    expect(problems).toEqual([]);
    expect(node).toBeInstanceOf(Author);
    expect(node.path).toBe("authors/jane-doe");
    expect(nodes.map((n) => n.id)).toEqual(["jane", "lib", "moon", "origins", "sources"]);
    expect(repository.changes.map((c) => ("path" in c ? c.path : "")).sort()).toEqual([
      "authors/jane-doe/_summary.md",
      "authors/jane-doe/index.md",
      "authors/jane-doe/jane.png",
      "authors/jane-doe/library/index.md",
      "authors/jane-doe/library/moon/_index/index.md",
      "authors/jane-doe/library/moon/_index/origins/index.md",
      "authors/jane-doe/library/moon/index.md",
      "authors/jane-doe/library/moon/moon.pdf",
      "authors/jane-doe/library/sources/index.md",
    ]);

    expect(originOf(repository.get("moon")!)).toMatchObject({
      repo: REPO,
      path: "library/moon/index.md",
      commit: "8f3c2d1",
      sha: await fingerprint(SITE["library/moon/index.md"]!),
    });
    // A section follows its reference.
    expect(originOf(repository.get("origins")!)).toBeUndefined();
    expect(repository.get("moon")!.parent).toBe(repository.get("lib"));
    expect(repository.validate()).toEqual([]);

    await repository.save();
    expect(await store.readBytes("authors/jane-doe/jane.png")).toEqual(PICTURE);
    expect(repository.changes).toEqual([]);
    const again = await Repository.open(store, { classes });
    expect(again.validate()).toEqual([]);
    expect(await again.readBytes("authors/jane-doe/library/moon/moon.pdf")).toEqual(PICTURE);
  });

  it("keeps the links that lead somewhere, and turns the others into text", async () => {
    const { repository } = await open(
      { "there/jane/index.md": file({ id: "jane", type: "author", firstname: "Jane" }) },
      { classes },
    );
    const { node } = await repository.import(source(SITE), "library/moon", { name: "a-book" });
    expect(node.path).toBe("a-book");
    expect(node.content).toBe("By [Jane](../there/jane/index.md), after the sources.");

    const all = await open({}, { classes });
    await all.repository.import(source(SITE), "index.md", { folder: "people" });
    expect(all.repository.get("jane")!.content).toBe(
      "Works on [the Moon](library/moon/index.md) ![Jane](jane.png)",
    );
    expect(all.repository.get("moon")!.content).toBe(
      "By [Jane](../../index.md), after [the sources](../sources/index.md#first).",
    );
  });

  it("changes what leads to a file that is attached to another node", async () => {
    const files = {
      "a/index.md": file({ id: "a" }, "[b](b/index.md)"),
      "a/plan.png": PICTURE,
      "a/b/index.md": file({ id: "b" }, "![Plan](../plan.png) ![Out](../../out.png) [N](notes.md)"),
      "a/b/notes.md": "See [b](index.md) and [c](../../c/index.md).",
      "c/index.md": file({ id: "c" }),
      "out.png": PICTURE,
    };
    const { repository } = await open({ "x/index.md": file({ id: "x" }) });
    await repository.import(source(files), "a", { parent: repository.get("x")! });
    expect(repository.get("b")!.content).toBe("![Plan](../plan.png) Out [N](notes.md)");
    expect(repository.read("x/a/b/notes.md")).toBe("See [b](index.md) and c.");
    expect(await repository.readBytes("x/a/plan.png")).toEqual(PICTURE);
    expect(repository.validate()).toEqual([]);

    const alone = await open({});
    await alone.repository.import(source(files), "a/b");
    expect(alone.repository.get("b")!.content).toBe("Plan Out [N](notes.md)");
  });

  it("reads the copies with the classes of the user, and reports what they do not accept", async () => {
    class Strict extends Node {
      static override type = "author";
      static override schema = Node.schema.extend({ lastname: z.string() });
    }
    const mine = await open({}, { classes: [Strict] });
    const { node, problems } = await mine.repository.import(source(SITE), "index.md");
    expect(node).toBeInstanceOf(Strict);
    expect(problems.map((p) => [p.code, p.path, p.attribute])).toEqual([
      ["invalid-attribute", "jane-doe/index.md", "lastname"],
    ]);

    const none = await open({ "x/index.md": file({ id: "x", type: "library" }) });
    const parent = none.repository.get("x")!;
    const plain = await none.repository.import(source(SITE), "index.md", { parent });
    expect(plain.node.class).toBe(Node);
    expect(plain.node.type).toBe("author");
    expect(plain.node.frontmatter.firstname).toBe("Jane");
    expect(plain.problems.map((p) => p.code)).toEqual(["unknown-type"]);
  });

  it("leaves out what names a node that is not here, unless it is given a place", async () => {
    const files = {
      ...SITE,
      "talks/moon/index.md": file({
        id: "talk",
        type: "talk",
        title: "On the Moon",
        speaker: "jane",
        chair: "nobody",
        references: ["moon", "sources"],
        order: 3,
      }),
    };
    const { repository } = await open(
      {
        "library/index.md": file({ id: "mine", type: "library" }),
        "library/sources/index.md": file({ id: "sources", type: "reference", title: "Sources" }),
      },
      { classes },
    );
    const alone = await repository.preview(async () => {
      const { node, problems } = await repository.import(source(files), "talks/moon");
      expect(node.frontmatter).toMatchObject({ references: ["sources"] });
      expect(node.frontmatter).not.toHaveProperty("speaker");
      expect(problems).toEqual([]);
    });
    expect(alone).toHaveLength(1);

    const asked: string[] = [];
    const { node, nodes, problems } = await repository.import(source(files), "talks/moon", {
      cited: (cited) => {
        asked.push(cited.id);
        return cited instanceof Reference ? { parent: repository.get("mine")! } : undefined;
      },
    });
    expect(problems).toEqual([]);
    expect(asked).toEqual(["jane", "moon"]);
    expect(nodes.map((n) => n.path)).toEqual([
      "on-the-moon",
      "library/the-moon",
      "library/the-moon/_index/origins",
    ]);
    expect(node.frontmatter.references).toEqual(["moon", "sources"]);
    // Its order was the one of the talks of the source.
    expect(node.frontmatter).not.toHaveProperty("order");
  });

  it("reports an attribute that the class needs, and that is left out", async () => {
    class Review extends Node {
      static override type = "review";
      static override schema = Node.schema.extend({ about: idOf(Reference) });
    }
    const { repository } = await open({}, { classes: [Review] });
    const files = { ...SITE, "r/index.md": file({ id: "r", type: "review", about: "moon" }) };
    const { problems } = await repository.import(source(files), "r");
    expect(problems.map((p) => [p.code, p.attribute])).toEqual([
      ["invalid-attribute", "about"],
      ["incomplete", "about"],
    ]);
  });

  it("is as public as the place where the user puts it", async () => {
    const files = {
      "a/index.md": file({ id: "a", visibility: "public" }),
      "a/b/index.md": file({ id: "b", visibility: "private" }),
      "a/c/index.md": file({ id: "c", visibility: "public" }),
    };
    const { repository } = await open({
      "public/index.md": file({ id: "p", visibility: "public" }),
      "private/index.md": file({ id: "q" }),
    });
    const visibility = async (parent: string): Promise<string[]> => {
      const { nodes } = await repository.import(source(files), "a", {
        parent: repository.get(parent)!,
      });
      const read = nodes.map((n) => n.visibility);
      nodes[0]!.remove({ recursive: true });
      return read;
    };
    expect(await visibility("p")).toEqual(["public", "private", "public"]);
    expect(await visibility("q")).toEqual(["private", "private", "private"]);
  });

  it("only brings what is not here yet", async () => {
    const { repository } = await open({}, { classes });
    const before = without(SITE, "library/sources");
    await repository.import(source(before), "index.md");
    repository.get("jane")!.write("My own words");
    const { node, nodes } = await repository.import(source(SITE), "index.md", { folder: "other" });
    expect(node.content).toBe("My own words");
    expect(nodes.map((n) => n.path)).toEqual(["jane-doe/library/sources"]);
    expect((await repository.import(source(SITE), "index.md")).nodes).toEqual([]);
  });

  it("does not touch a node that the user has elsewhere", async () => {
    const files = {
      "a/index.md": file({ id: "a" }, "[b](b/index.md)"),
      "a/b/index.md": file({ id: "b" }),
      "a/b/c/index.md": file({ id: "c" }),
    };
    const { repository } = await open({ "mine/b/index.md": file({ id: "b" }, "Mine") });
    const { nodes } = await repository.import(source(files), "a");
    expect(nodes.map((n) => n.id)).toEqual(["a"]);
    expect(repository.get("a")!.content).toBe("[b](../mine/b/index.md)");
  });

  it("gives an identifier to a node that has none, and still knows which one it is", async () => {
    const files = { "a/index.md": "---\ntitle: By hand\n---\nText\n" };
    const { repository } = await open({});
    const { node } = await repository.import(source(files), "a");
    expect(node.id).toHaveLength(26);
    expect((await repository.import(source(files), "a")).node).toBe(node);
    const next = source({ "a/index.md": "---\ntitle: By hand\n---\nMore\n" });
    const [check] = await repository.checkImports(async () => next);
    expect(check!.status).toBe("update");
    const updated = await repository.updateImport(node, next);
    expect(updated.node).toMatchObject({ id: node.id, content: "More" });
  });

  it("gives another name to a folder that is taken", async () => {
    const files = {
      "a/index.md": file({ id: "a", title: "Moon" }),
      "a/b/index.md": file({ id: "b", title: "Craters" }),
    };
    const { repository } = await open({ "moon/index.md": file({ id: "m" }) });
    await repository.import(source(files), "a");
    expect(repository.get("a")!.path).toBe("moon-2");
    repository.get("b")!.remove();
    repository.get("a")!.add(Node, { title: "Mine" }, { name: "B" });
    await repository.import(source(files), "a");
    expect(repository.get("b")!.path).toBe("moon-2/craters");
  });

  it("refuses what it cannot bring", async () => {
    const files = {
      ...SITE,
      "broken/index.md": "---\ntitle: [\n---\n",
      "a/index.md": file({ id: "a" }),
      "a/broken/index.md": "---\ntitle: [\n---\n",
      "discussions/d/index.md": file({ id: "d", type: "discussion", about: "jane" }),
    };
    const { repository } = await open(
      { "x/index.md": file({ id: "x", type: "library" }) },
      { classes },
    );
    const site = source(files);
    const parent = repository.get("x")!;
    await expect(repository.import(site, "nowhere")).rejects.toThrow(/no node at “nowhere”/);
    await expect(repository.import(site, "broken")).rejects.toThrow(/cannot be read/);
    await expect(repository.import(site, "discussions/d")).rejects.toThrow(/stays in its repo/);
    await expect(repository.import(site, "index.md", { parent })).rejects.toThrow(/cannot contain/);
    for (const repo of ["javascript:alert(1)", "/home/jane", ""])
      await expect(repository.import(source(files, { repo }), "a")).rejects.toThrow(/address/);
    expect(repository.changes).toEqual([]);

    const { nodes, problems } = await repository.import(site, "a");
    expect(nodes).toHaveLength(1);
    expect(problems.map((p) => [p.code, p.path])).toEqual([["unreadable", "a/index.md"]]);
  });

  it("writes nothing outside the folder of the copy", async () => {
    const files = {
      "a/index.md": file(
        { id: "a", title: "../../up", cover: "../../secret", other: ".hidden" },
        "[1](../../../etc/passwd) [2](..\\..\\up.png) [3](.git/config) [4](_private/x.png)",
      ),
      "a/.git/config": "x",
      "a/.hidden": "x",
      "a/_private/x.png": "x",
      "a/..\\..\\up.png": "x",
      "a/../../b/index.md": file({ id: "c", title: "Up" }),
      "a/b\\..\\..\\..\\.github/index.md": file({ id: "b", title: "Up" }),
      secret: "x",
    };
    const { repository } = await open({ "x/index.md": file({ id: "x" }) });
    await repository.import(source(files), "a", { parent: repository.get("x")! });
    const written = repository.changes.map((c) => ("path" in c ? c.path : ""));
    expect(written).toEqual(["x/up/index.md"]);
    expect(repository.get("a")!.content).toBe("[1](../../../etc/passwd) 2 3 4");
  });
});

describe("following the source of an import", () => {
  const importing = async (files = SITE) => {
    const opened = await open({}, { classes });
    await opened.repository.import(source(files), "index.md", { folder: "authors" });
    await opened.repository.save();
    return opened.repository;
  };
  const changed = (path: string, from: string, to: string, files = SITE): typeof SITE => ({
    ...files,
    [path]: (files[path] as string).replace(from, to),
  });
  const MOON = "library/moon/index.md";

  it("tells what has changed, there and here", async () => {
    const repository = await importing();
    expect(statuses(await repository.checkImports(async () => source(SITE)))).toEqual({
      jane: "current",
      lib: "current",
      moon: "current",
      sources: "current",
    });

    const next = changed(MOON, "By", "Written by", without(SITE, "library/sources"));
    next["library/earth/index.md"] = file({ id: "earth", type: "reference", title: "The Earth" });
    const checks = await repository.checkImports(async () => source(next));
    expect(statuses(checks)).toEqual({
      jane: "current",
      lib: "current",
      moon: "update",
      sources: "gone",
    });
    expect(checks.flatMap((c) => c.added.map((n) => [c.node.id, n.title]))).toEqual([
      ["lib", "The Earth"],
    ]);
    expect(checks.find((c) => c.status === "update")!.theirs!.content).toMatch(/^Written by/);

    repository.get("moon")!.write("My own words");
    const scope = repository.get("moon")!;
    const [conflict] = await repository.checkImports(async () => source(next), { scope });
    expect(conflict!.status).toBe("conflict");
    // Only a change of the source is offered.
    const same = await repository.checkImports(async () => source(SITE), { scope });
    expect(statuses(same)).toEqual({ moon: "current" });
  });

  it("does not take a move or a publication for a change", async () => {
    const repository = await importing();
    const jane = repository.get("jane")!;
    jane.update({ visibility: "public" });
    repository.get("sources")!.remove();
    const shelf = repository.add(Library, { title: "Shelf" });
    repository.get("moon")!.move(shelf);
    expect(repository.get("moon")!.content).toContain("](../../authors/jane-doe/index.md)");
    const next = changed(MOON, "By", "Written by", changed("index.md", "Works", "Worked"));
    expect(statuses(await repository.checkImports(async () => source(next)))).toEqual({
      jane: "update",
      lib: "current",
      moon: "update",
    });
  });

  it("does not say that a source is gone when it cannot be read", async () => {
    const repository = await importing();
    await repository.import(
      source({ "a/index.md": file({ id: "a" }) }, { repo: `${REPO}-2` }),
      "a",
    );
    const checks = await repository.checkImports(async (repo) => {
      if (repo === REPO) throw new Error("No network");
      return undefined;
    });
    expect(statuses(checks)).toMatchObject({ jane: "unknown", moon: "unknown", a: "gone" });
    expect(checks.find((c) => c.node.id === "jane")!.error).toEqual(new Error("No network"));
  });

  it("finds a node that was moved in its source", async () => {
    const repository = await importing();
    const { [MOON]: moon, ...others } = SITE;
    const next = source({ ...others, "library/night/moon/index.md": moon! });
    const scope = repository.get("moon")!;
    expect(statuses(await repository.checkImports(async () => next, { scope }))).toEqual({
      moon: "current",
    });
    // Another node that took its place is not the same one.
    const other = source({ ...others, [MOON]: file({ id: "new", type: "book", title: "New" }) });
    expect(statuses(await repository.checkImports(async () => other, { scope }))).toEqual({
      moon: "gone",
    });
  });

  it("updates a copy, and leaves what the user does with it", async () => {
    const repository = await importing();
    const shelf = repository.add(Library, { title: "Shelf" });
    const moon = repository.get("moon")!;
    moon.move(shelf);
    moon.update({ visibility: "private" });
    const mine = moon.add(Section, { title: "Mine" });
    moon.discuss("What is it about?");

    const next = changed(MOON, "By [Jane]", "Written by [Jane]");
    next[MOON] = (next[MOON] as string).replace("The Moon", "The Black Moon");
    next["library/moon/moon.pdf"] = new Uint8Array([1, 2]);
    next["library/moon/_index/origins/index.md"] = file(
      { id: "origins", type: "section", title: "Origins", order: 2 },
      "It is very old.",
    );
    next["library/moon/_index/name/index.md"] = file(
      { id: "name", type: "section", title: "Name", order: 1 },
      "Named after [its origins](../origins/index.md).",
    );
    const from = source(next, { commit: "9999999" });
    const { node, problems } = await repository.updateImport(moon, from);
    expect(problems).toEqual([]);
    expect(node.title).toBe("The Black Moon");
    expect(node.path).toBe("shelf/the-black-moon");
    expect(node.content).toBe(
      "Written by [Jane](../../authors/jane-doe/index.md), after [the sources](../../authors/jane-doe/library/sources/index.md#first).",
    );
    expect(node.attributes.visibility).toBe("private");
    expect(node.children.map((n) => n.id)).toEqual(["name", "origins", mine.id]);
    expect(repository.get("origins")!.content).toBe("It is very old.");
    expect(node.discussions).toHaveLength(1);
    expect(await repository.readBytes("shelf/the-black-moon/moon.pdf")).toEqual(
      new Uint8Array([1, 2]),
    );
    expect(originOf(node)!.commit).toBe("9999999");
    expect(repository.validate()).toEqual([]);
    const [check] = await repository.checkImports(async () => from, { scope: node });
    expect(check!.status).toBe("current");
    await repository.save();
  });

  it("removes the sections that the source does not have any more", async () => {
    const repository = await importing();
    const next = without(SITE, "library/moon/_index/origins");
    next[MOON] = `${next[MOON]}More.\n`;
    const { node } = await repository.updateImport(repository.get("moon")!, source(next));
    expect(node.children).toEqual([]);
    expect(repository.get("origins")).toBeUndefined();

    // Without an index in the source, the one that was made here stays.
    const ai = fake(() => ({ description: "All", sections: [] }));
    const mine = await open({}, { classes, ai });
    const plain = without(SITE, "library/moon/_index");
    const { node: copy } = await mine.repository.import(source(plain), "library/moon");
    copy.add(Section, { title: "Made here" }, { folder: "_index" });
    plain[MOON] = `${plain[MOON]}More.\n`;
    const { node: updated } = await mine.repository.updateImport(copy, source(plain));
    expect(updated.children.map((n) => n.title)).toEqual(["Made here"]);
  });

  it("keeps the description that the user wrote", async () => {
    const repository = await importing();
    const next = changed("index.md", "Works", "Worked");
    next["_summary.md"] = file({ type: "description", made_from: { jane: "2" } }, "Someone.");
    const first = await repository.updateImport(repository.get("jane")!, source(next));
    expect(first.node.description).toBe("Someone.");
    await first.node.write_description("My friend Jane", { locked: true });
    next["index.md"] = `${next["index.md"]}More.\n`;
    const second = await repository.updateImport(first.node, source(next));
    expect(second.node.content).toContain("More.");
    expect(second.node.description).toBe("My friend Jane");
  });

  it("follows a node whose class has changed", async () => {
    const repository = await importing();
    const sources = repository.get("sources")!;
    expect(sources).not.toBeInstanceOf(Book);
    const next = changed("library/sources/index.md", '"reference"', '"book"');
    const { node } = await repository.updateImport(sources, source(next));
    expect(node).toBeInstanceOf(Book);
    expect(sources.repository).toBeNull();
    expect(repository.get("sources")).toBe(node);
  });

  it("offers a version that was refused only once", async () => {
    const repository = await importing();
    const moon = repository.get("moon")!;
    moon.write("My own words");
    const next = source(changed(MOON, "By", "Written by"));
    const kept = await repository.keepImport(moon, next);
    expect(kept.content).toBe("My own words");
    const check = async (from: ImportSource): Promise<string> =>
      (await repository.checkImports(async () => from, { scope: kept }))[0]!.status;
    expect(await check(next)).toBe("current");
    // It is still a copy that was changed.
    expect(await check(source(changed(MOON, "By", "Told by")))).toBe("conflict");
  });

  it("refuses to update from another source, or a node that is gone", async () => {
    const repository = await importing();
    const moon = repository.get("moon")!;
    const other = source(SITE, { repo: `${REPO}-2` });
    await expect(repository.updateImport(moon, other)).rejects.toThrow(/was not imported from/);
    const gone = source(without(SITE, "library/moon"));
    await expect(repository.updateImport(moon, gone)).rejects.toThrow(/any more/);
    await expect(repository.keepImport(moon, gone)).rejects.toThrow(/any more/);
    moon.remove({ recursive: true });
    await expect(repository.updateImport(moon, source(SITE))).rejects.toThrow(/any more/);
  });
});

describe("an imported node", () => {
  it("cannot be given another origin by hand, and a wrong one is ignored", async () => {
    const { repository } = await open({
      "a/index.md": file({
        id: "a",
        imported_from: { repo: "javascript:alert(1)", path: "x", sha: "1" },
      }),
    });
    const node = repository.get("a")!;
    expect(originOf(node)).toBeUndefined();
    expect(repository.validate().map((p) => p.code)).toEqual(["invalid-attribute"]);
    expect(() => node.update({ imported_from: undefined } as object)).toThrow(
      /writes imported_from/,
    );
    expect(await repository.checkImports(async () => undefined)).toEqual([]);
  });

  it("does not make its description stale", async () => {
    const files = { "a/index.md": file({ id: "a", title: "A" }, "See [b](../b/index.md).") };
    const theirs = await open({ ...files, "b/index.md": file({ id: "b" }) }, {});
    await theirs.repository.get("a")!.write_description("What it says", { model: "fake-1" });
    await theirs.repository.save();
    const { repository } = await open({}, { now: () => NOW });
    const { node } = await repository.import(source(Object.fromEntries(theirs.store.files)), "a");
    expect(node.content).toBe("See b.");
    expect(node.description).toBe("What it says");
    expect(await node.description_status()).toBe("current");
  });
});

describe("a file that is not a text", () => {
  it("is written beside a node, and moves with it", async () => {
    const { repository, store } = await open({ "a/index.md": file({ id: "a", title: "A" }) });
    repository.writeBytes("a/picture.png", PICTURE);
    expect(await repository.readBytes("a/picture.png")).toEqual(PICTURE);
    repository.get("a")!.rename("Another title");
    expect(repository.changes.map((c) => c.op)).toEqual(["write", "write-bytes", "delete"]);
    // Someone else's change is read, and this one stays.
    await store.write("b/index.md", file({ id: "b" }));
    await repository.refresh();
    expect(repository.get("b")).toBeDefined();
    await repository.save();
    expect(await store.readBytes("another-title/picture.png")).toEqual(PICTURE);
    expect(repository.changes).toEqual([]);

    repository.get("a")!.rename("Third title");
    expect(repository.changes[0]).toEqual({
      op: "move",
      from: "another-title/picture.png",
      to: "third-title/picture.png",
    });
    await repository.save();
    expect(await store.readBytes("third-title/picture.png")).toEqual(PICTURE);
    expect(() => repository.writeBytes("a/text.md", PICTURE)).toThrow(/as a text/);
  });
});
