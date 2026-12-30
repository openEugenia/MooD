import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  Book,
  Discussion,
  idOf,
  Library,
  Message,
  MoodError,
  Node,
  Recording,
  Reference,
  type NodeClass,
} from "../src/index.ts";
import { file, open } from "./helpers.ts";

const tree = {
  "a/index.md": file(
    { id: "a", type: "node", title: "A" },
    "See [C](b/c/index.md) and [D](../d/index.md#x).",
  ),
  "a/b/index.md": file(
    { id: "b", type: "node", title: "B" },
    "Up: [A](../index.md), [photo](photo.png).",
  ),
  "a/b/photo.png": "binary",
  "a/b/c/index.md": file({ id: "c", type: "node", title: "C" }, "Far: [D](../../../d/index.md)."),
  "d/index.md": file(
    { id: "d", type: "node", title: "D" },
    "To [C](../a/b/c/index.md), [web](https://example.org/b).",
  ),
  "README.md": "Start with [B](a/b/index.md).\n",
};

describe("the tree", () => {
  it("follows the folders, whether they are nodes or not", async () => {
    const { repository } = await open({
      "index.md": file({ id: "root", type: "node", title: "Root" }),
      "group/x/index.md": file({ id: "x", type: "node" }),
      "group/x/_index/index.md": file({ id: "derived", type: "node" }),
      ".hidden/index.md": file({ id: "hidden", type: "node" }),
    });
    expect(repository.tree().map((n) => n.id)).toEqual(["root", "x"]);
    const x = repository.get("x")!;
    expect(x.parent!.id).toBe("root");
    expect(x.title).toBe("X");
  });

  it("orders numbered folders as numbers", async () => {
    const { repository } = await open({
      "p/index.md": file({ id: "p", type: "node" }),
      ...Object.fromEntries(
        ["10", "2", "1"].map((n) => [`p/${n}/index.md`, file({ id: `n${n}`, type: "node" })]),
      ),
    });
    expect(repository.get("p")!.children.map((n) => n.id)).toEqual(["n1", "n2", "n10"]);
  });

  it("passes the visibility down, but not to discussions", async () => {
    const { repository } = await open({
      "a/index.md": file({ id: "a", type: "node", visibility: "public" }),
      "a/b/index.md": file({ id: "b", type: "node" }),
      "a/c/index.md": file({ id: "c", type: "node", visibility: "private" }),
      "a/c/d/index.md": file({ id: "d", type: "node" }),
    });
    expect(["a", "b", "c", "d"].map((id) => repository.get(id)!.visibility)).toEqual([
      "public",
      "public",
      "private",
      "private",
    ]);
    const message = repository.get("a")!.discuss("A thought");
    expect(message.visibility).toBe("private");
  });
});

describe("changes", () => {
  it("moves a node with its files, and rewrites the links", async () => {
    const { repository, store } = await open(tree);
    repository.get("b")!.move(repository.get("d")!);
    expect(repository.validate()).toEqual([]);
    expect(repository.get("c")!.path).toBe("d/b/c");
    expect(
      repository
        .get("c")!
        .ancestors()
        .map((n) => n.id),
    ).toEqual(["d", "b"]);
    await repository.save();
    expect([...store.files.keys()].sort()).toEqual([
      "README.md",
      "a/index.md",
      "d/b/c/index.md",
      "d/b/index.md",
      "d/b/photo.png",
      "d/index.md",
    ]);
    expect(store.files.get("a/index.md")).toContain(
      "See [C](../d/b/c/index.md) and [D](../d/index.md#x).",
    );
    expect(store.files.get("d/b/index.md")).toContain(
      "Up: [A](../../a/index.md), [photo](photo.png).",
    );
    // (This link still leads to the same place: it is left as it was written.)
    expect(store.files.get("d/b/c/index.md")).toContain("Far: [D](../../../d/index.md).");
    expect(store.files.get("d/index.md")).toContain(
      "To [C](b/c/index.md), [web](https://example.org/b).",
    );
    expect(store.files.get("README.md")).toBe("Start with [B](d/b/index.md).\n");
    expect(repository.changes).toEqual([]);
  });

  it("refuses moves that would break the tree", async () => {
    const { repository } = await open({
      ...tree,
      "l/index.md": file({ id: "l", type: "library" }),
    });
    const [a, b, l] = ["a", "b", "l"].map((id) => repository.get(id)!);
    expect(() => a!.move(b!)).toThrow(/into itself/);
    expect(() => a!.move(a!)).toThrow(/into itself/);
    expect(() => b!.move(l!)).toThrow(/“library” cannot contain a “node”/);
    expect(repository.changes).toEqual([]);
  });

  it("renames the folder with the title, and keeps the identifier", async () => {
    const { repository } = await open(tree);
    const b = repository.get("b")!.rename("Éléments & more");
    expect([b.id, b.path, b.title]).toEqual(["b", "a/elements-more", "Éléments & more"]);
    expect(repository.read("a/index.md")).toContain("[C](elements-more/c/index.md)");
    expect(repository.validate()).toEqual([]);
  });

  it("gives nodes with the same title different folders, and keeps them", async () => {
    const { repository } = await open(tree);
    const a = repository.get("a")!;
    const twins = [a.add(Node, { title: "B" }), a.add(Node, { title: "B" })];
    expect(twins.map((n) => n.path)).toEqual(["a/b-2", "a/b-3"]);
    twins[1]!.rename("B");
    expect(twins[1]!.path).toBe("a/b-3");
  });

  it("deletes a node, and turns the links to it into text", async () => {
    const { repository, store } = await open(tree);
    const b = repository.get("b")!;
    expect(() => b.remove()).toThrow(/contains 1 node/);
    b.remove({ recursive: true });
    expect(repository.get("c")).toBeUndefined();
    expect(b.repository).toBeNull();
    await repository.save();
    expect([...store.files.keys()].sort()).toEqual(["README.md", "a/index.md", "d/index.md"]);
    expect(store.files.get("a/index.md")).toContain("See C and [D](../d/index.md#x).");
    expect(store.files.get("README.md")).toBe("Start with B.\n");
  });

  it("only writes what changed", async () => {
    const { repository } = await open(tree);
    const a = repository.get("a")!;
    a.update({ title: "A2" });
    a.update({ title: "A" });
    a.write("New text.");
    expect(repository.changes.map((c) => (c.op === "write" ? c.path : c.op))).toEqual([
      "a/index.md",
    ]);
    expect(a.attributes.modified_at).toBe("2026-12-30T12:00:00Z");
  });

  it("checks attributes when they change", async () => {
    const { repository } = await open({
      "r/index.md": file({ id: "r", type: "reference", title: "R", kind: "poem", url: "no" }),
    });
    const [r] = repository.find(Reference);
    expect(r!.issues.map((i) => i.attribute[0])).toEqual(["kind", "url"]);
    expect(() => r!.update({ url: "still no" })).toThrow(MoodError);
    // One problem at a time can be fixed.
    r!.update({ url: "https://example.org" });
    expect(r!.issues.map((i) => i.attribute[0])).toEqual(["kind"]);
    r!.update({ kind: undefined });
    expect(r!.issues).toEqual([]);
    expect(r!.frontmatter).not.toHaveProperty("kind");
    expect(() => r!.update({ id: "other" } as object)).toThrow(/MooD writes id itself/);
  });

  it("gives an identifier to a file written by hand", async () => {
    const { repository, store } = await open({ "n/index.md": "Just a thought.\n" });
    const [note] = repository.roots;
    expect(note!.id).toBe("");
    note!.update({ title: "Thought" });
    expect(repository.get(note!.id)).toBe(note);
    expect(repository.validate()).toEqual([]);
    await repository.save();
    expect(store.files.get("n/index.md")).toMatch(
      /^---\nid: \w{26}\ntitle: Thought\nmodified_at: .*\n---\n\nJust a thought\.\n$/,
    );
  });

  it("creates typed nodes, in folders that only group them if asked", async () => {
    const { repository } = await open({ "l/index.md": file({ id: "l", type: "library" }) });
    const [library] = repository.find(Library);
    const book = library!.add(Book, { title: "The Book", isbn: "978" }, { folder: "books" });
    expect([book.path, book.attributes.isbn]).toEqual(["l/books/the-book", "978"]);
    expect(book.parent).toBe(library);
    library!.add(Recording, { title: "Talk", kind: "video" });
    expect(library!.children.map((n) => n.type)).toEqual(["book", "recording"]);
    expect(() => library!.add(Node, { title: "No" })).toThrow(/cannot contain/);
    expect(() => library!.add(Book, { title: "Out" }, { folder: "../x" })).toThrow(
      /cannot be used/,
    );
    expect(() => library!.add(Book, { title: "Out" }, { folder: "_x" })).toThrow(/cannot be used/);
    expect(() => library!.add(Book, { title: "In" }, { folder: "talk" })).toThrow(/is a node/);
    // @ts-expect-error: the kind is not one of the class
    expect(() => library!.add(Book, { title: "Bad", kind: "poem" })).toThrow(/Invalid book: kind/);
  });
});

describe("discussions", () => {
  it("are trees of messages, which can branch", async () => {
    const { repository, store } = await open(tree);
    const a = repository.get("a")!;
    const question = a.discuss("What is A?", { title: "About A" });
    const first = question.reply("A letter.", { author: "ai", based_on: [a] });
    const second = question.reply("The first one.", { author: "ai" });
    const thanks = first.reply("Thanks");
    expect([question, first, second, thanks].map((m) => m.path)).toEqual([
      "discussions/about-a/1",
      "discussions/about-a/1/1",
      "discussions/about-a/1/2",
      "discussions/about-a/1/1/1",
    ]);
    expect(thanks.thread()).toEqual([question, first, thanks]);
    expect(first.relative_nodes).toEqual([a]);
    expect(a.discussions).toEqual([question.discussion]);
    expect(a.children.map((n) => n.id)).toEqual(["b"]);
    // What the AI reads: the tree of the node being discussed, and the thread.
    expect(thanks.current_tree().map((n) => n.id)).toEqual([
      ...["a", "b", "c"],
      ...[question, first, thanks].map((m) => m.id),
    ]);
    expect(repository.validate()).toEqual([]);
    await repository.save();
    expect(store.files.get("discussions/about-a/1/1/index.md")).toContain("based_on: [a]");
  });

  it("can be about a message, and stay when the node moves", async () => {
    const { repository } = await open(tree);
    const message = repository.get("b")!.discuss("One");
    const meta = message.discuss("About this message");
    repository.get("b")!.move(repository.get("d")!);
    expect(message.discussion!.about).toBe(repository.get("b"));
    expect(meta.discussion!.about).toBe(message);
    expect(() => message.discussion!.move(repository.get("a")!)).toThrow(/change `about`/);
  });

  it("does not reuse the number of a deleted reply", async () => {
    const { repository } = await open(tree);
    const message = repository.get("a")!.discuss("One");
    const [first] = [message.reply("1"), message.reply("2")];
    first!.remove();
    expect(message.reply("3").path).toMatch(/\/1\/3$/);
  });
});

describe("validation", () => {
  it("reports each problem with its file", async () => {
    class Category extends Node {
      static override type = "category";
      static override children: NodeClass[] = [Category];
      static override schema = Node.schema.extend({
        related: z.array(z.object({ ref: idOf("category") })).optional(),
        main: idOf(Reference).optional(),
      });
      declare attributes: z.infer<typeof Category.schema>;
    }
    const { repository } = await open(
      {
        "c/index.md": file(
          { id: "c", type: "category", related: [{ ref: "c" }, { ref: "gone" }], main: "c" },
          "[lost](lost/index.md) [folder](k) [web](https://example.org)",
        ),
        "c/k/index.md": file({ id: "k", type: "reference", title: "K" }),
        "c/m/index.md": file({ id: "m", type: "message", author: "bot" }),
        "same/index.md": file({ id: "c", type: "node" }),
        "bad/index.md": "---\na: [\n---\n",
        "bare/index.md": "Only text.\n",
        "new/index.md": file({ id: "n", type: "alien", title: "N" }),
      },
      { classes: [Category] },
    );
    expect(
      repository.validate().map((p) => [p.path, p.level, p.code, p.attribute ?? ""].join(" ")),
    ).toEqual([
      "bad/index.md error unreadable ",
      "bare/index.md error unreadable ",
      "c/index.md error unknown-node related.1.ref",
      "c/index.md error wrong-class main",
      "c/index.md warning broken-link ",
      "c/k/index.md error misplaced ",
      "c/m/index.md error invalid-attribute author",
      "c/m/index.md error misplaced ",
      "c/m/index.md error broken-rule ",
      "new/index.md warning unknown-type ",
      "same/index.md error duplicate-id id",
    ]);
  });

  it("reports references to a deleted node", async () => {
    const { repository } = await open(tree);
    repository.get("d")!.discuss("Hello");
    repository.get("d")!.remove();
    expect(repository.validate().map((p) => [p.code, p.attribute])).toEqual([
      ["unknown-node", "about"],
    ]);
  });
});

describe("classes", () => {
  it("can replace a built-in one, and must have their own type", async () => {
    class MyReference extends Reference {
      static override type = "reference";
      cite(): string {
        return `(${this.title})`;
      }
    }
    const { repository } = await open(
      { "r/index.md": file({ id: "r", type: "reference", title: "R" }) },
      { classes: [MyReference] },
    );
    expect(repository.find(MyReference)[0]!.cite()).toBe("(R)");
    class NoType extends Node {}
    await expect(open({}, { classes: [NoType] })).rejects.toThrow(/NoType has no type/);
    class Other extends Node {
      static override type = "reference";
    }
    await expect(open({}, { classes: [MyReference, Other] })).rejects.toThrow(/Two classes/);
    expect(() => repository.add(Other, { title: "x" })).toThrow(/not installed/);
  });

  it("migrate the nodes of an earlier version", async () => {
    class Person extends Node {
      static override type = "person";
      static override version = 2;
      static override schema = Node.schema.extend({ lastname: z.string() });
      declare attributes: z.infer<typeof Person.schema>;
      static override migrate(
        node: { attributes: Record<string, unknown>; content: string },
        from: number,
      ): { attributes: Record<string, unknown>; content: string } {
        if (from >= 2) return node;
        const { name, ...attributes } = node.attributes;
        return { attributes: { ...attributes, lastname: name }, content: node.content };
      }
    }
    const files = {
      "old/index.md": "---\nid: old\ntype: person # someone\nname: Doe\n---\n\nText\n",
      "new/index.md": file({ id: "new", type: "person", type_version: 3, lastname: "Roe" }),
    };
    const { repository, store } = await open(files, { classes: [Person] });
    const [, old] = repository.find(Person);
    expect(old!.attributes.lastname).toBe("Doe");
    expect(repository.changes).toEqual([]);
    expect(repository.validate().map((p) => p.code)).toEqual(["newer-version", "old-version"]);
    expect(repository.migrate()).toEqual([old]);
    await repository.save();
    expect(store.files.get("old/index.md")).toBe(
      "---\nid: old\ntype: person # someone\nlastname: Doe\ntype_version: 2\n---\n\nText\n",
    );
    expect(repository.add(Person, { lastname: "Poe" }).attributes.type_version).toBe(2);
    expect(repository.find(Discussion)).toEqual([]);
    expect(repository.find(Message)).toEqual([]);
  });
});
