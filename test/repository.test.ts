import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  Book,
  ConflictError,
  Discussion,
  idOf,
  Library,
  memoryStore,
  Message,
  MoodError,
  Node,
  Recording,
  Reference,
  Repository,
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

  it("gives a node that moves the name that is asked for", async () => {
    const { repository } = await open(tree);
    const [a, b, d] = ["a", "b", "d"].map((id) => repository.get(id)!);
    expect(b!.move(d!, { name: "beta" }).path).toBe("d/beta");
    expect(b!.move(d!, { name: "gamma" }).path).toBe("d/gamma");
    expect(b!.move(d!).path).toBe("d/gamma");
    expect(a!.content).toContain("[C](../d/gamma/c/index.md)");
    expect(repository.validate()).toEqual([]);
    a!.move(d!);
    for (const name of ["A", "", "x/y", "_index"])
      expect(() => b!.move(d!, { name }), name).toThrow("cannot be the folder");
    expect(b!.path).toBe("d/gamma");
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

  it("replace a built-in one wherever the library creates it", async () => {
    class Talk extends Discussion {
      static override type = "discussion";
      static override schema = Discussion.schema.extend({ kind: z.string().optional() });
    }
    const { repository } = await open(tree, { classes: [Talk] });
    const message = repository.get("a")!.discuss("Hello");
    expect(message.discussion).toBeInstanceOf(Talk);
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

describe("new nodes", () => {
  const NOW = new Date("2026-12-30T12:00:00Z");

  it("can be made outside any repository", () => {
    const node = Book.make(
      { title: "Emma", authors: ["Jane Austen"] },
      { content: "Notes.", id: "emma", now: NOW },
    );
    expect(node.repository).toBeNull();
    expect(node.toString()).toBe(
      "---\nid: emma\ntype: book\ntitle: Emma\nauthors: [Jane Austen]\ncreated_at: 2026-12-30T12:00:00Z\nmodified_at: 2026-12-30T12:00:00Z\n---\n\nNotes.\n",
    );
    expect(Node.make({}).id).toMatch(/^\w{26}$/);
    expect(() => Book.make({ title: 3 } as never)).toThrow(MoodError);
  });

  it("have the identifier, the text and the folder that are given", async () => {
    const { repository } = await open(tree);
    const node = repository.add(
      Node,
      { title: "E" },
      { id: "e", content: "Text.", folder: "group", name: "some-name" },
    );
    expect(node).toMatchObject({ id: "e", content: "Text.", path: "group/some-name" });
    const change = (id: string, name: string) => () =>
      repository.add(Node, { title: "F" }, { id, name });
    expect(change("a", "f")).toThrow("already used");
    for (const name of ["a", "A", "", "x/y", "_x"]) expect(change("f", name)).toThrow("folder");
    expect(repository.get("f")).toBeUndefined();
  });

  it("can be the root of a new repository", async () => {
    const { repository, store } = await open({ "notes.txt": "Kept." });
    const root = repository.create(Library, { title: "Home" }, { at: "", content: "Hello." });
    expect(root.path).toBe("");
    const emma = root.add(Book, { title: "Emma" });
    expect(emma.parent).toBe(root);
    await repository.save();
    expect((await store.list()).sort()).toEqual(["emma/index.md", "index.md", "notes.txt"]);
    expect(() => repository.create(Node, { title: "Other" }, { at: "" })).toThrow("already");
  });

  it("can be put in a folder that only groups nodes, which they then contain", async () => {
    const { repository } = await open({
      "index.md": file({ id: "root", type: "node", title: "Root" }),
      "group/emma/index.md": file({ id: "emma", type: "book", title: "Emma" }),
      "notes/a/index.md": file({ id: "a", type: "node", title: "A" }),
      "file.txt": "Text.",
    });
    const [root, emma] = [repository.get("root")!, repository.get("emma")!];
    expect(emma.parent).toBe(root);
    const library = repository.create(Library, { title: "Books" }, { at: "group" });
    expect([library.path, library.parent, emma.parent]).toEqual(["group", root, library]);
    expect(repository.validate()).toEqual([]);

    const { changes } = repository;
    const at = (path: string) => () => repository.create(Library, { title: "L" }, { at: path });
    expect(at("group")).toThrow("already the folder of “Books”");
    expect(at("notes")).toThrow("A node of type “library” cannot contain a “node”.");
    expect(at("group/emma/x")).toThrow("A node of type “book” cannot contain a “library”.");
    for (const path of ["_x", "a/../b", "/x", "x/", "file.txt"])
      expect(at(path), path).toThrow("cannot be the folder");
    expect(repository.changes).toEqual(changes);
  });

  it("are discussions in the folder of the discussions", async () => {
    const { repository } = await open(tree, { discussionsFolder: "talks" });
    const message = repository.get("a")!.discuss("Why?");
    expect(message.path).toBe("talks/why/1");
  });
});

describe("a store changed by someone else", () => {
  const write = (id: string, text: string): string =>
    file({ id, type: "node", title: id.toUpperCase() }, text);

  it("is read again, without what did not change", async () => {
    const { repository, store } = await open(tree);
    const [b, c, d] = ["b", "c", "d"].map((id) => repository.get(id)!);
    let calls = 0;
    repository.subscribe(() => calls++);
    await repository.refresh();
    await Promise.resolve();
    expect(calls).toBe(0);

    await store.write("a/b/c/index.md", write("c", "Changed."));
    await store.write("e/index.md", write("e", "New."));
    await store.remove("d/index.md");
    await repository.refresh();
    await Promise.resolve();
    expect(calls).toBe(1);
    expect(repository.get("b")).toBe(b);
    expect(repository.get("c")!.content).toBe("Changed.");
    expect(repository.get("c")).not.toBe(c);
    expect(repository.get("e")!.content).toBe("New.");
    expect(d!.repository).toBeNull();
    expect(repository.changes).toEqual([]);
  });

  it("says what an operation would change, without anyone noticing", async () => {
    const { repository, store } = await open(tree);
    const seen: (string | undefined)[] = [];
    repository.subscribe(() => seen.push(repository.get("a")?.title));
    const { title } = repository.get("a")!;
    const changes = await repository.preview(async () => {
      repository.get("a")!.update({ title: "Better" });
      await Promise.resolve();
      expect(repository.get("a")!.title).toBe("Better");
    });
    expect(changes).toEqual([
      { op: "write", path: "a/index.md", text: expect.stringContaining("Better") as string },
    ]);
    await Promise.resolve();
    expect(seen).toEqual([title]);
    expect(repository.get("a")!.title).toBe(title);
    expect(repository.changes).toEqual([]);
    expect(store.files.get("a/index.md")).toBe(tree["a/index.md"]);

    const fail = (): never => {
      repository.get("a")!.update({ title: "Worse" });
      throw new Error("No.");
    };
    await expect(repository.preview(fail)).rejects.toThrow("No.");
    expect(repository.get("a")!.title).toBe(title);

    // What is not saved yet would be lost.
    repository.get("a")!.write("Mine.");
    await expect(repository.preview(() => undefined)).rejects.toThrow("not saved yet");
    expect(repository.get("a")!.content).toBe("Mine.");
  });

  it("only reads the files whose stamp changed", async () => {
    const memory = memoryStore(tree);
    const read: string[] = [];
    const store = {
      ...memory,
      read: (path: string) => (read.push(path), memory.read(path)),
      stamp: (path: string) => `${memory.files.get(path)!.length}`,
    };
    const repository = await Repository.open(store);
    read.length = 0;
    await store.write("d/index.md", write("d", "Changed by someone else."));
    await repository.refresh();
    expect(read).toEqual(["d/index.md"]);
    expect(repository.get("d")!.content).toBe("Changed by someone else.");
  });

  it("does not lose the changes that are not saved, nor hide a conflict", async () => {
    const { repository, store } = await open(tree);
    repository.get("a")!.write("Mine.");
    await store.write("d/index.md", write("d", "Theirs."));
    await repository.refresh();
    expect(repository.get("a")!.content).toBe("Mine.");
    expect(repository.get("d")!.content).toBe("Theirs.");
    await repository.save();

    repository.get("a")!.write("Mine again.");
    await store.write("a/index.md", write("a", "Theirs."));
    await repository.refresh();
    expect(repository.get("a")!.content).toBe("Mine again.");
    await expect(repository.save()).rejects.toThrow(ConflictError);

    await repository.refresh({ discard: true });
    expect(repository.get("a")!.content).toBe("Theirs.");
    expect(repository.changes).toEqual([]);
  });

  it("can hold the changes already, when another program wrote them", async () => {
    const { repository, store } = await open(tree);
    repository.get("b")!.rename("Better");
    for (const change of repository.changes) {
      if (change.op === "write") await store.write(change.path, change.text);
      else if (change.op === "move") await store.move(change.from, change.to);
      else await store.remove(change.path);
    }
    const b = repository.get("b");
    await repository.refresh();
    expect(repository.changes).toEqual([]);
    expect(repository.get("b")).toBe(b);
    expect(repository.at("a/better/c")!.id).toBe("c");
  });

  it("gives back what a cancelled change moved", async () => {
    const { repository } = await open(tree);
    repository.get("b")!.move(repository.get("d")!);
    repository.get("a")!.remove();
    await repository.refresh({ discard: true });
    expect(repository.tree().map((n) => n.path)).toEqual(["a", "a/b", "a/b/c", "d"]);
    expect(repository.get("a")!.content).toContain("(b/c/index.md)");
    expect(repository.changes).toEqual([]);
  });
});
