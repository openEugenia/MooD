import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  Discussion,
  idOf,
  Message,
  Node,
  Reference,
  Repository,
  type NodeClass,
} from "@openeugenia/mood";
import { folder } from "@openeugenia/mood/fs";
import { Author } from "../examples/author/classes.ts";
import { Category, classes, Flashcard, Knowledge, Quiz } from "../examples/eugenia/classes.ts";
import {
  actionsOf,
  matchingActions,
  matchingNodes,
  needsForm,
  readAction,
  withCommands,
} from "../src/graph/actions.ts";
import { fieldsOf, fromInput, toInput } from "../src/graph/fields.ts";
import {
  draftUnder,
  Graph,
  neighbor,
  remember,
  type Card,
  type Extra,
  type View,
} from "../src/graph/graph.ts";
import { layoutTree, type TreeItem } from "../src/graph/layout.ts";
import { countsOf, kindOf, labelOf, pluralOf, styleOf } from "../src/graph/style.ts";
import { fake, file, open } from "./helpers.ts";

const path = fileURLToPath(new URL("../examples/eugenia/repository", import.meta.url));

const names = (cards: readonly Card[]): string[] =>
  cards.map((c) =>
    c.kind === "node" ? c.node.title : `(${c.family?.title ?? c.group ?? c.kind} ${c.count})`,
  );

describe("the graph", () => {
  let repository: Repository;
  let graph: Graph;
  const node = (title: string): Node => repository.tree().find((n) => n.title === title)!;
  const view = (address: string): View => graph.view(address)!;
  const branch = (address: string): string[] => names(graph.branch(address)!);
  const under = (v: View): string[] => names(v.cards.filter((c) => c.parent === v.active.key));

  beforeEach(async () => {
    repository = await Repository.open(folder(path), { classes });
    graph = new Graph(repository);
  });

  it("shows the branch of the active card, its siblings and its children", () => {
    const shown = view(graph.addressOf(node("Science")));
    expect(branch(shown.active.key)).toEqual(["Demo wiki", "Science"]);
    expect(names(shown.cards.filter((c) => c.depth === 1))).toEqual([
      "(references 2)",
      "Religion and beliefs",
      "Science",
    ]);
    expect(under(shown)).toEqual(["Astronomy"]);
    expect(names(shown.cards.filter((c) => c.depth === 0))).toEqual(["Demo wiki"]);
  });

  it("starts with every root", () => {
    const [first] = graph.roots();
    const shown = view(first!.key);
    expect(names(shown.cards.filter((c) => c.depth === 0))).toEqual(["Library", "Demo wiki"]);
    expect(neighbor(shown, "down")!.node.title).toBe("Demo wiki");
    expect(neighbor(shown, "up")).toBeNull();
    expect(neighbor(shown, "left")).toBeNull();
  });

  it("folds the references above the children, and the discussions below", () => {
    const lilith = graph.addressOf(node("Lilith"));
    expect(under(view(lilith))).toEqual([
      "(references 2)",
      expect.stringMatching(/^What is the name of the female demon/),
      "(discussions 1)",
    ]);
    expect(under(view(`${graph.addressOf(node("Demo wiki"))}/references`))).toEqual([
      "Lilith",
      "Black Moon",
    ]);
    expect(under(view(`${lilith}/discussions`))).toEqual(["Lilith and the Black Moon"]);
  });

  it("groups the references by class when there are several", () => {
    const lilith = graph.addressOf(node("Lilith"));
    const references = `${lilith}/references`;
    const shown = view(references);
    expect(under(shown)).toEqual(["(References 1)", "(Knowledge items 1)"]);
    expect(neighbor(shown, "right")!.key).toBe(`${references}/+reference`);
    expect(under(view(`${references}/+reference`))).toEqual(["Article on Lilith"]);
    expect(names(view(`${references}/+knowledge`).cards)).toEqual([
      "Demo wiki",
      "Religion and beliefs",
      "Lilith",
      "(references 2)",
      "(References 1)",
      "(Knowledge items 1)",
      "Black Moon",
    ]);
    expect(graph.view(`${references}/+quiz`)).toBeNull();

    // An address without the class leads to the same card, and a node is found in the other group.
    const moon = `${references}/+knowledge/${graph.addressOf(node("Black Moon"))}`;
    expect(view(`${references}/${graph.addressOf(node("Black Moon"))}`).active.key).toBe(moon);
    const article = `${references}/+reference/${graph.addressOf(node("Article on Lilith"))}`;
    expect(graph.addressNear(node("Black Moon"), article)).toBe(moon);

    // With one class left, there is no group to go through.
    node("Black Moon").remove({ recursive: true });
    graph = new Graph(repository);
    expect(under(view(references))).toEqual(["Article on Lilith"]);
    expect(view(`${references}/+reference`).active.key).toBe(references);
    expect(view(article).active.key).toBe(article.replace("/+reference", ""));
  });

  it("groups the references of a class named “draft”, or that is not installed", async () => {
    class Draft extends Node {
      static override type = "draft";
    }
    const { repository: other } = await open(
      {
        "a/index.md": file({ id: "a", title: "A" }, "[B](../b/index.md) [C](../c/index.md)"),
        "b/index.md": file({ id: "b", type: "draft", title: "B" }),
        "c/index.md": file({ id: "c", type: "field study", title: "C" }),
      },
      { classes: [Draft] },
    );
    graph = new Graph(other);
    expect(under(view("a/references"))).toEqual(["(Drafts 1)", "(Field studies 1)"]);
    expect(under(view("a/references/+draft"))).toEqual(["B"]);
    expect(under(view("a/references/+field%20study"))).toEqual(["C"]);
  });

  it("shows a node again among references, with all it contains", () => {
    const from = `${graph.addressOf(node("Black Moon"))}/references/+reference`;
    const article = node("Wikipedia: Black Moon Lilith");
    const section = article.children.find((n) => n.title === "The name")!;
    const address = `${from}/${graph.addressOf(section)}`;
    expect(branch(address).slice(-3)).toEqual([
      expect.stringMatching(/^\(References/),
      article.title,
      "The name",
    ]);
    const shown = view(address);
    expect(neighbor(shown, "left")!.key).toBe(`${from}/${graph.addressOf(article)}`);
    expect(new Set(shown.cards.map((c) => c.key)).size).toBe(shown.cards.length);
    // Not in the references of this node
    expect(graph.branch(`${from}/${graph.addressOf(node("Science"))}`)).toBeNull();
  });

  it("puts a discussion under the node it is about, and replies under messages", () => {
    const last = repository.find(Message).find((m) => m.content.startsWith("Thanks"))!;
    expect(branch(graph.addressOf(last))).toEqual([
      "Demo wiki",
      "Religion and beliefs",
      "Lilith",
      "(discussions 1)",
      "Lilith and the Black Moon",
      ...last.thread().map((m) => m.title),
    ]);
  });

  it("keeps a discussion about nothing within reach", async () => {
    node("Lilith").remove({ recursive: true });
    graph = new Graph(repository);
    expect(names(graph.roots())).toContain("Lilith and the Black Moon");
  });

  it("files a reference beside the node that it refers to", async () => {
    class Filed extends Reference {
      static override type = "filed";
      static override schema = Reference.schema.extend({ category: idOf(Node) });
    }
    const { repository: other } = await open(
      {
        "a/index.md": file({ id: "a", title: "A" }),
        "b/index.md": file({ id: "b", type: "filed", title: "B", category: "a" }),
      },
      { classes: [Filed] },
    );
    expect(names(new Graph(other).view("a/references")!.cards)).toEqual([
      "A",
      "(references 1)",
      "B",
    ]);
  });

  it("gives every card an address that leads back to it, with the same branch", () => {
    const seen = new Set<string>();
    const queue = graph.roots().map((c) => c.key);
    for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
      if (seen.has(key) || key.split("/references/").length > 3) continue;
      seen.add(key);
      const shown = graph.view(key)!;
      expect(shown?.active.key, key).toBe(key);
      expect(new Set(shown.cards.map((c) => c.key)).size).toBe(shown.cards.length);
      for (const child of shown.cards.filter((c) => c.parent === key)) {
        expect(view(child.key).branch).toEqual([...shown.branch, child.key]);
        queue.push(child.key);
      }
    }
    expect(seen.size).toBeGreaterThan(repository.tree().length);
  });

  describe("of an app that shows more than the tree", () => {
    /** The items to extract from a reference, with their flashcard, and those already extracted. */
    class AppGraph extends Graph {
      override contentsOf(node: Node): readonly (Node | Extra)[] {
        if (!(node instanceof Reference)) return super.contentsOf(node);
        const lilith = this.repository.find(Knowledge).find((k) => k.title === "Lilith")!;
        const card = { name: "card", title: "Q", kind: "Flashcard to add" };
        const item = { name: "a/b", title: "To add", kind: "To add", children: [card] };
        return [...super.contentsOf(node), lilith, item];
      }
      override placeOf(discussion: Discussion): Node {
        return discussion.about ?? node("Demo wiki");
      }
    }
    let source: string;
    beforeEach(() => {
      graph = new AppGraph(repository);
      source = graph.addressOf(node("Wikipedia: Black Moon Lilith"));
    });

    it("shows its cards, and nodes that are elsewhere, with all they contain", () => {
      const shown = view(source);
      expect(under(shown).slice(-2)).toEqual(["Lilith", "(extra 1)"]);
      const last = shown.cards.filter((c) => c.parent === source).slice(-2);
      const lilith = graph.addressOf(node("Lilith"));
      expect(last.map((c) => c.key)).toEqual([`${source}/shown/${lilith}`, `${source}/+a%2Fb`]);
      const card = `${source}/+a%2Fb/+card`;
      expect(branch(card).slice(-3)).toEqual([
        "Wikipedia: Black Moon Lilith",
        "(extra 1)",
        "(extra 0)",
      ]);
      expect(view(card).active.extra!.title).toBe("Q");
      expect(graph.branch(`${source}/+c`)).toBeNull();
      // Its flashcard, seen from there
      const [flashcard] = node("Lilith").children;
      const near = graph.addressNear(flashcard!, `${source}/shown/${lilith}`);
      expect(near).toBe(`${source}/shown/${graph.addressOf(flashcard!)}`);
      expect(branch(near).slice(-3)).toEqual([
        "Wikipedia: Black Moon Lilith",
        "Lilith",
        flashcard!.title,
      ]);
      expect(graph.addressNear(node("Science"), source)).toBe(graph.addressOf(node("Science")));
      expect(graph.addressNear(node("Lilith"), `${source}/+a%2Fb`)).toBe(
        `${source}/shown/${lilith}`,
      );
    });

    it("gives every card an address that leads back to it", () => {
      const seen = new Set<string>();
      const queue = [source];
      for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
        if (seen.has(key) || key.split("/references").length > 2) continue;
        seen.add(key);
        const shown = view(key);
        expect(shown.active.key).toBe(key);
        for (const child of shown.cards.filter((c) => c.parent === key)) {
          expect(view(child.key).branch, child.key).toEqual([...shown.branch, child.key]);
          queue.push(child.key);
        }
      }
      expect(seen.size).toBeGreaterThan(10);
    });

    it("can place a discussion about nothing", () => {
      node("Lilith").remove({ recursive: true });
      graph = new AppGraph(repository);
      expect(names(graph.roots())).toEqual(["Library", "Demo wiki"]);
      const placed = graph.discussionsOf(node("Demo wiki")).map((d) => d.title);
      expect(placed).toContain("Lilith and the Black Moon");
    });

    it("still shows the active card when it is left out", () => {
      class Without extends Graph {
        override contentsOf(): readonly Node[] {
          return [];
        }
      }
      const science = view(graph.addressOf(node("Science"))).active.key;
      const shown = new Without(repository).view(science)!;
      expect(shown.cards.map((c) => c.key)).toContain(science);
    });
  });

  it("does not follow an address that leads nowhere", () => {
    const lilith = graph.addressOf(node("Lilith"));
    for (const address of ["", "nobody", "%", `${lilith}/other`, `${lilith}/references/nobody`])
      expect(graph.view(address)).toBeNull();
    expect(graph.view(`${graph.addressOf(node("Science"))}/discussions`)).toBeNull();
  });

  it("reaches nodes without an identifier, or with the one of another node", async () => {
    const { repository: other } = await open({
      "a b/index.md": "By hand",
      "c/index.md": file({ id: "c/d" }),
      "e/index.md": file({ id: "c/d" }),
    });
    const others = new Graph(other);
    const keys = others.roots().map((c) => c.key);
    expect(keys).toEqual([".%2Fa%20b", "c%2Fd", ".%2Fe"]);
    for (const key of keys) expect(others.view(key)!.active.key).toBe(key);
  });

  it("goes back to the child visited last, which stays on the line", () => {
    const root = graph.addressOf(node("Demo wiki"));
    expect(neighbor(view(root), "right")!.node.title).toBe("Religion and beliefs");
    const science = view(graph.addressOf(node("Science")));
    const trail = remember(new Map(), science.branch);
    expect(remember(trail, science.branch)).toBe(trail);
    const back = graph.view(root, { trail })!;
    expect(neighbor(back, "right", trail)!.node.title).toBe("Science");
    expect(back.line).toEqual(science.branch);
  });

  it("shows a text being written under its card, then the card itself", () => {
    const message = graph.addressOf(repository.find(Message)[0]!);
    const drafts = new Set([message]);
    const shown = graph.view(draftUnder(message), { drafts })!;
    expect(shown.active.kind).toBe("draft");
    expect(neighbor(shown, "left")!.key).toBe(message);
    expect(graph.view(draftUnder(message))!.active.key).toBe(message);
  });
});

describe("the layout", () => {
  const item = (key: string, parent: string | null, depth: number): TreeItem => ({
    key,
    parent,
    depth,
  });
  const items = [
    item("root", null, 0),
    item("a", "root", 1),
    item("b", "root", 1),
    item("c", "root", 1),
    ...["b1", "b2", "b3", "b4", "b5"].map((key) => item(key, "b", 2)),
  ];
  const size = (key: string) => ({ width: 100, height: key === "b" ? 200 : 40 });

  it("puts the branch on one line, and the siblings right beside", () => {
    const places = layoutTree(items, size, {
      line: ["root", "b", "b4"],
      rowGap: 10,
      columnGap: 50,
    });
    const middle = (key: string): number => places.get(key)!.y + size(key).height / 2;
    expect([middle("root"), middle("b"), middle("b4")]).toEqual([0, 0, 0]);
    expect(places.get("a")).toEqual({ x: 150, y: -150 });
    expect(places.get("c")).toEqual({ x: 150, y: 110 });
    expect(places.get("b5")).toEqual({ x: 300, y: 30 });
  });

  it("never lets two cards of a column overlap", () => {
    const places = layoutTree(
      [...items, ...["a1", "a2", "a3", "c1", "c2"].map((k) => item(k, k[0]!, 2))],
      size,
    );
    const column = [...places]
      .filter(([, p]) => p.x === places.get("b1")!.x)
      .sort(([, p], [, q]) => p.y - q.y);
    expect(column).toHaveLength(10);
    column.slice(1).forEach(([key, p], i) => {
      const [above, q] = column[i]!;
      expect(p.y, `${above} and ${key}`).toBeGreaterThanOrEqual(q.y + size(above).height);
    });
  });
});

describe("the style of a class", () => {
  it("comes from the class, then from its parent class", async () => {
    const { repository } = await open({}, { classes: [...classes, Author] });
    const style = (type: NodeClass) => styleOf(type, repository.classes);
    expect(style(Category).shape).toBe("folder");
    expect(style(Quiz)).toEqual(style(repository.classes.get("discussion")!));
    expect(style(repository.classes.get("book")!)).toEqual(style(Reference));
    expect(style(Flashcard).field).toBe("Your answer");
    // Chosen by the interface, unlike the one of a node without a class
    expect(style(Author).color).not.toBe(style(Node).color);
  });

  it("names classes, and what nodes contain", async () => {
    const { repository } = await open(
      {
        "a/index.md": file({ id: "a", type: "category" }),
        "a/b/index.md": file({ id: "b", type: "category" }),
        "a/c/index.md": file({ id: "c", type: "category" }),
        "a/d/index.md": file({ id: "d", type: "knowledge" }),
        "e/index.md": file({ id: "e", type: "black_moon" }),
      },
      { classes },
    );
    expect(countsOf(repository.get("a")!).map((c) => c.text)).toEqual([
      "2 categories",
      "1 knowledge item",
    ]);
    expect(kindOf(repository.get("e")!)).toBe("Black moon");
    expect([labelOf(Quiz), pluralOf(Quiz)]).toEqual(["Quiz", "Quizzes"]);
    expect(pluralOf(Reference)).toBe("References");
  });
});

describe("the actions behind /", () => {
  const files = {
    "wiki/index.md": file({ id: "wiki", type: "category", title: "Wiki" }),
    "wiki/a/index.md": file({ id: "a", type: "category", title: "Astronomy" }),
    "wiki/a/k/index.md": file({ id: "k", type: "knowledge", title: "Black Moon" }, "A point."),
    "wiki/e/index.md": file({ id: "e", type: "category", title: "Étoiles" }),
    "library/index.md": file({ id: "l", type: "library", title: "Library" }),
    "library/r/index.md": file({ id: "r", type: "reference", title: "Article" }, "Text."),
  };
  const list = (node: Node): string[] => actionsOf(node).map((a) => a.name);

  it("are the methods of the class, the nodes to add, then the methods of `Node`", async () => {
    const { repository } = await open(files, { classes });
    expect(list(repository.get("a")!)).toEqual([
      "category",
      "knowledge",
      "search",
      "find_references",
      "rename",
      "move",
      "remove",
      "edit",
      "page",
    ]);
    expect(list(repository.get("r")!).slice(0, 2)).toEqual(["make_tree_index", "section"]);
    expect(list(repository.get("l")!).slice(0, 3)).toEqual(["reference", "book", "recording"]);
  });

  it("depend on what is possible", async () => {
    const { repository } = await open(files, { classes, ai: fake(() => "") });
    const names = list(repository.get("k")!);
    expect(names).toEqual(expect.arrayContaining(["describe", "find_contradictions"]));
    // Writing a message is enough to start a discussion, except on a flashcard.
    expect(names).not.toContain("discuss");
    const card = repository.get("k")!.add(Flashcard, { title: "Card" });
    expect(list(card)).toEqual(expect.arrayContaining(["discuss", "reveal"]));
    const message = repository.get("k")!.discuss("Why?");
    expect(list(message)[0]).toBe("answer");
    expect(list(message.discussion!)).not.toContain("move");
  });

  it("can be those of an app: first, or instead of the others", async () => {
    const { repository } = await open(
      { "k/index.md": file({ id: "k", type: "knowledge" }) },
      { classes },
    );
    const node = repository.get("k")!;
    const run = (): undefined => undefined;
    const own = {
      quiz: { description: "Quiz", run },
      rename: { description: "Its own", run },
      hidden: { description: "Hidden", available: () => false, run },
      remove: null,
      flashcard: null,
    };
    const all = withCommands(node, own, actionsOf(node));
    expect(all.slice(0, 2).map((a) => a.name)).toEqual(["quiz", "rename"]);
    expect(all.filter((a) => a.name === "rename").map((a) => a.description)).toEqual(["Its own"]);
    const names = all.map((a) => a.name);
    expect(names).toContain("move");
    for (const name of ["hidden", "remove", "flashcard"]) expect(names).not.toContain(name);
  });

  it("are filtered by what is written", async () => {
    const { repository } = await open(files, { classes });
    const actions = actionsOf(repository.get("a")!);
    const found = (written: string): string[] =>
      matchingActions(actions, written).map((a) => a.name);
    expect(found("")).toHaveLength(actions.length);
    expect(found("re")[0]).toBe("rename");
    expect(found("references")).toEqual(["find_references"]);
    expect(found("delete")).toEqual(["remove"]);
    expect(readAction("/move Astro nomy")).toEqual({ name: "move", input: "Astro nomy" });
    expect(readAction("/mo")).toEqual({ name: "mo", input: null });
    expect(readAction("and/or")).toBeNull();
  });

  it("offer the nodes that can be chosen", async () => {
    const { repository } = await open(files, { classes });
    const move = actionsOf(repository.get("k")!).find((a) => a.name === "move")!;
    expect(move.choices!().map((n) => n.title)).toEqual(["Wiki", "Étoiles"]);
    expect(matchingNodes(move.choices!(), "etoi").map((n) => n.id)).toEqual(["e"]);
    // By their place too, after those whose title starts with it
    expect(
      matchingNodes(repository.tree(), "a")
        .map((n) => n.id)
        .slice(0, 2),
    ).toEqual(["r", "a"]);
  });
});

describe("the form of a class", () => {
  it("has a field for each attribute", () => {
    expect(fieldsOf(Author).map((f) => [f.name, f.kind, f.list, f.required])).toEqual([
      ["title", "text", false, true],
      ["tags", "text", true, false],
      ["visibility", "choice", false, false],
      ["firstname", "text", false, true],
      ["lastname", "text", false, true],
      ["affiliation", "text", false, false],
    ]);
    const references = fieldsOf(Knowledge).find((f) => f.name === "references")!;
    expect(references).toMatchObject({ kind: "node", list: true, target: Reference });
    expect([Author, Flashcard, Category].map(needsForm)).toEqual([true, true, false]);
  });

  it("reads and writes values", () => {
    class Measure extends Node {
      static override type = "measure";
      static override schema = Node.schema.extend({
        value: z.number(),
        exact: z.boolean().default(false),
        place: z.object({ x: z.number() }).optional(),
      });
    }
    const field = (name: string) => fieldsOf(Measure).find((f) => f.name === name)!;
    expect(fromInput(field("value"), " 1.5 ")).toBe(1.5);
    expect(fromInput(field("value"), "many")).toBe("many");
    expect(fromInput(field("exact"), "true")).toBe(true);
    expect(fromInput(field("tags"), "a\n\n b ")).toEqual(["a", "b"]);
    expect(fromInput(field("tags"), " ")).toBeUndefined();
    expect(toInput(field("tags"), ["a", "b"])).toBe("a\nb");
    expect(field("place").kind).toBe("other");
    expect(field("exact").required).toBe(false);
  });
});
