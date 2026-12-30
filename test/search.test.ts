import { describe, expect, it } from "vitest";
import {
  AiError,
  embedTexts,
  memoryStore,
  Message,
  MoodError,
  Node,
  Repository,
  type AiRequest,
  type Embedder,
  type NodeClass,
  type SearchResult,
  type SearchStep,
} from "../src/index.ts";
import { words } from "../src/text/words.ts";
import { fake, file, open } from "./helpers.ts";

class Item extends Node {
  static override type = "item";
  static override children: NodeClass[] = [];
}
class Card extends Node {
  static override type = "card";
  static override searched = false;
}
const classes = [Item, Card];

const node = (id: string, title: string, content = "", more: Record<string, unknown> = {}) =>
  file({ id, type: "node", title, ...more }, content);

const files = {
  "w/index.md": node("w", "Wiki"),
  "w/sky/index.md": node("sky", "Sky", "What is seen above us."),
  "w/sky/moon/index.md": node("moon", "Moon", "It goes around the Earth in 27 days."),
  "w/sky/apogee/index.md": node("apogee", "Black Moon", "The apogee of the orbit of the Moon."),
  "w/myths/index.md": node("myths", "Myths", "Stories of demons and gods.", { tags: ["belief"] }),
  "w/myths/lilith/index.md": node("lilith", "Lilith", "A demon of Jewish tradition."),
  "w/myths/lilith/card/index.md": file({ id: "card", type: "card", title: "Lilith?" }, "Demon."),
  "l/index.md": file({ id: "l", type: "library", title: "Library" }),
  "l/a/index.md": file({ id: "a", type: "reference", title: "Article" }, "On Lilith, a demon."),
  "l/a/origins/index.md": file({ id: "o", type: "section", title: "Origins" }, "From Sumer."),
};

const ids = (results: readonly SearchResult[]): string[] => results.map((r) => r.node.id);

/** Meanings made of three subjects: the sky, the demons, the rest. */
function subjects(): Embedder & { asked: string[][] } {
  const asked: string[][] = [];
  const count = (text: string, list: string[]): number =>
    words(text).filter((word) => list.includes(word)).length;
  return {
    model: "subjects-1",
    asked,
    embed: async (texts) => {
      asked.push(texts);
      return texts.map((text) => [
        count(text, ["sky", "moon", "orbit", "earth", "satellite"]),
        count(text, ["demon", "demons", "lilith", "gods", "devil"]),
        0.1,
      ]);
    },
  };
}

/** Answers with the numbers of the nodes, given their titles. */
function reader(keep: Record<string, "answers" | "helps">, openTitles: string[]) {
  return ({ prompt }: AiRequest) => {
    const lines = [...prompt.matchAll(/^(\d+)\. (.+?) \((.*?)\):/gm)];
    const numbers = (match: (title: string, kind: string) => boolean): number[] =>
      lines.filter((l) => match(l[2]!, l[3]!)).map((l) => Number(l[1]));
    return {
      keep: Object.entries(keep).flatMap(([title, relevance]) =>
        numbers((t) => t === title).map((number) => ({ number, relevance })),
      ),
      open: numbers((t, kind) => openTitles.includes(t) && kind.includes("can be opened")),
    };
  };
}

describe("search by keywords", () => {
  it("ranks the nodes, whatever the case, accents and endings", async () => {
    const { repository } = await open(files, { classes });
    expect(ids(await repository.search("the MOON"))).toEqual(["apogee", "moon"]);
    expect(ids(await repository.search("What is a dèmon?")).sort()).toEqual([
      "a",
      "lilith",
      "myths",
    ]);
    expect(ids(await repository.search("belief"))).toEqual(["myths"]);
    expect(await repository.search("photosynthesis")).toEqual([]);
    expect(await repository.search("  ")).toEqual([]);
    expect(await repository.search("Moon", { limit: 1 })).toEqual([
      { node: repository.get("apogee"), found_by: ["keywords"] },
    ]);
    // A section is found with the title of its reference.
    expect(ids(await repository.search("Article"))).toEqual(["a", "o"]);
  });

  it("follows the changes, and stays in the scope", async () => {
    const { repository } = await open(files, { classes });
    const moon = repository.get("moon")!;
    const sky = repository.get("sky")!;
    expect(ids(await sky.search("demon"))).toEqual([]);
    moon.write("A demon, for some.");
    expect(ids(await sky.search("demon"))).toEqual(["moon"]);
    expect(ids(await sky.search("Lilith", { scope: repository.get("myths")! }))).toEqual([
      "lilith",
    ]);
    // In a discussion: the tree of its node, and its messages.
    const message = sky.discuss("Tell me about eclipses.");
    expect(ids(await message.search("eclipses demon")).sort()).toEqual([message.id, "moon"].sort());
  });

  it("works in a language written without spaces", async () => {
    const { repository } = await open({
      "a/index.md": node("a", "リリス", "ユダヤの伝承の悪魔である。"),
      "b/index.md": node("b", "月", "地球の周りを回る。"),
    });
    expect(ids(await repository.search("悪魔"))).toEqual(["a"]);
  });
});

describe("search by meaning", () => {
  it("finds other words, once the embeddings are computed", async () => {
    const embedder = subjects();
    const { repository, store } = await open(files, { classes, embedder });
    const meaning = { kinds: ["meaning"] as const };
    await expect(repository.search("satellite", meaning)).rejects.toThrow(MoodError);
    // By default, a search that is not ready is left out.
    expect(ids(await repository.search("satellite"))).toEqual([]);

    expect(await repository.get("moon")!.embedding_status()).toBe("missing");
    const progress: unknown[] = [];
    expect(await repository.embed({ onProgress: (p) => progress.push(p) })).toBe(9);
    expect(progress).toEqual([{ done: 9, total: 9 }]);
    expect(await repository.get("moon")!.embedding_status()).toBe("current");
    expect(ids(await repository.search("satellite", { ...meaning, limit: 3 })).sort()).toEqual([
      "apogee",
      "moon",
      "sky",
    ]);
    // Together: what both find comes first.
    const both = await repository.search("devil Myths");
    expect(both[0]).toEqual({ node: repository.get("myths"), found_by: ["keywords", "meaning"] });

    await repository.save();
    expect(JSON.parse(store.files.get("w/sky/moon/_embedding.json")!)).toMatchObject({
      type: "embedding",
      model: "subjects-1",
      made_from: { moon: expect.stringMatching(/^[0-9a-f]{7}$/) },
      encoding: "int8",
    });
    expect(store.files.has("w/myths/lilith/card/_embedding.json")).toBe(false);

    // Read again: nothing to compute, except what changed.
    const again = await Repository.open(store, { classes, embedder });
    expect(await again.embed()).toBe(0);
    expect(ids(await again.search("satellite", meaning))).toContain("moon");
    const moon = again.get("moon")!;
    const vector = (await moon.embedding)!;
    expect(vector).toHaveLength(3);
    expect(vector[0]).toBeCloseTo(2, 1);
    moon.move(again.get("myths")!);
    expect(await moon.embedding_status()).toBe("current");
    moon.write("A satellite.");
    expect(await moon.embedding_status()).toBe("stale");
    expect(await again.embed({ scope: again.get("sky")! })).toBe(0);
    expect(await again.embed()).toBe(1);
    expect(again.validate()).toEqual([]);
    // Another model cannot be compared with this one.
    const other = await Repository.open(store, {
      classes,
      embedder: { ...embedder, model: "subjects-2" },
    });
    expect(await other.get("moon")!.embedding_status()).toBe("stale");
    await expect(other.search("satellite", meaning)).rejects.toThrow(/subjects-2/);
  });

  it("follows the embeddings that another program writes, or that are given up", async () => {
    const memory = memoryStore(files);
    const store = { ...memory, stamp: (path: string) => memory.files.get(path) };
    const repository = await Repository.open(store, { classes, embedder: subjects() });
    const moon = repository.get("moon")!;
    expect(await moon.embedding_status()).toBe("missing");
    await repository.embed({ scope: moon });
    const [change] = repository.changes;
    await repository.refresh({ discard: true });
    expect(await moon.embedding_status()).toBe("missing");

    if (change?.op !== "write") throw new Error("An embedding was expected.");
    await store.write(change.path, change.text);
    await repository.refresh();
    expect(repository.get("moon")).toBe(moon);
    expect(await moon.embedding_status()).toBe("current");
    await store.write(change.path, "{}");
    await repository.refresh();
    expect(await moon.embedding_status()).toBe("missing");
  });

  it("can use another model, and compute again what is up to date", async () => {
    const { repository } = await open(files, { classes });
    const moon = repository.get("moon")!;
    const embedder = subjects();
    expect(await repository.embed({ embedder, scope: moon })).toBe(1);
    expect(await repository.embed({ embedder, scope: moon })).toBe(0);
    expect(await repository.embed({ embedder, scope: moon, force: true })).toBe(1);
    expect(await moon.read_embedding()).toMatchObject({ model: embedder.model });
    expect(moon.embedded_text()).toContain("Moon");
  });

  it("gives the closest nodes outside the branch", async () => {
    const { repository } = await open(files, { classes, embedder: subjects() });
    const lilith = repository.get("lilith")!;
    expect(await lilith.close_nodes(repository)).toEqual([]);
    await repository.embed();
    const [closest] = await lilith.close_nodes(repository, { limit: 1 });
    expect(closest!.id).toBe("a"); // “Myths” contains it
  });

  it("sends many texts in several requests, which the user can stop", async () => {
    const embedder = subjects();
    const texts = ["", ...Array.from({ length: 39 }, (_, i) => `Moon ${i}`)];
    const progress: number[] = [];
    const onProgress = ({ done }: { done: number }): unknown => progress.push(done);
    const vectors = await embedTexts(embedder, texts, { onProgress });
    expect(vectors).toHaveLength(40);
    expect(vectors[0]).toEqual([0, 0, 0.1]);
    expect(embedder.asked.map((batch) => batch.length)).toEqual([32, 8]);
    expect(progress).toEqual([32, 40]);
    // Some providers refuse an empty text.
    expect(embedder.asked[0]![0]).toBe("(empty)");

    const stopped = new AbortController();
    const stop = (): void => stopped.abort();
    const again = embedTexts(embedder, texts, { signal: stopped.signal, onProgress: stop });
    await expect(again).rejects.toThrow(AiError);
    expect(embedder.asked).toHaveLength(3);
  });

  it("reports what is missing or wrong", async () => {
    const without = await open(files, { classes });
    await expect(without.repository.embed()).rejects.toThrow(AiError);
    await expect(
      without.repository.search("moon", { kinds: ["keywords", "meaning"] }),
    ).rejects.toThrow(/computes embeddings/);
    const embedder = { model: "broken-1", embed: async () => [[1, 2]] };
    const broken = await open(files, { classes, embedder });
    await expect(broken.repository.embed()).rejects.toThrow(/a vector for each text/);
    expect(broken.repository.changes).toEqual([]);
    // An embedding that cannot be read is computed again.
    const damaged = await open(
      { ...files, "w/_embedding.json": "{" },
      { classes, embedder: subjects() },
    );
    expect(await damaged.repository.get("w")!.embedding_status()).toBe("missing");
  });
});

describe("search by reading the tree", () => {
  const tree = { kinds: ["tree"] as const };

  it("goes down the branches that the AI opens, and only those", async () => {
    const ai = fake(reader({ Lilith: "answers", Myths: "helps" }, ["Myths"]));
    const { repository } = await open(files, { classes, ai });
    const results = await repository.get("w")!.search("Tell me about Lilith", tree);
    expect(ids(results)).toEqual(["lilith", "myths"]);
    expect(results[0]!.found_by).toEqual(["tree"]);
    expect(ai.asked).toHaveLength(2);
    expect(ai.asked[0]!.prompt).toContain("In Wiki:\n2. Myths (node, can be opened): Stories of");
    expect(ai.asked[1]!.prompt).toContain("In Wiki › Myths:\n1. Lilith (node): A demon of");
    // What was not opened was not sent, nor what searches leave out.
    expect(ai.asked.map((r) => r.prompt).join()).not.toMatch(/apogee|Lilith\?|Article/);
  });

  it("judges what the other searches found, and puts first what it keeps", async () => {
    const ai = fake(reader({ Article: "answers" }, []));
    const { repository } = await open(files, { classes, ai });
    const results = await repository.search("demon", { kinds: ["keywords", "tree"] });
    expect(ai.asked).toHaveLength(1);
    expect(results[0]).toEqual({ node: repository.get("a"), found_by: ["keywords", "tree"] });
    expect(ids(results).slice(1).sort()).toEqual(["lilith", "myths"]);
  });

  it("reads a wide level in pages, within the number of requests allowed", async () => {
    const wide: Record<string, string> = { "w/index.md": node("w", "Wiki") };
    for (let i = 0; i < 120; i++) wide[`w/n${i}/index.md`] = node(`n${i}`, `Note ${i}`);
    const ai = fake(reader({ "Note 119": "answers" }, []));
    const { repository } = await open(wide, { ai });
    expect(ids(await repository.search("x", tree))).toEqual(["n119"]);
    expect(ai.asked).toHaveLength(3);
    expect(ids(await repository.search("x", { ...tree, maxRequests: 1 }))).toEqual([]);
    expect(ai.asked).toHaveLength(4);
  });

  it("shows what is being read, with the models of this search", async () => {
    const { repository } = await open(files, { classes });
    const ai = fake(reader({ Lilith: "answers", Myths: "helps" }, ["Myths"]));
    const steps: string[] = [];
    const onStep = ({ kind, nodes }: SearchStep): unknown =>
      steps.push(`${kind}: ${nodes.map((n) => n.id).join(", ")}`);
    const kinds = ["keywords", "tree"] as const;
    await repository.get("w")!.search("gods", { kinds, ai, embedder: subjects(), onStep });
    expect(steps).toEqual(["found: myths", "kept: myths", "opened: myths", "kept: lilith"]);

    const stopped = new AbortController();
    stopped.abort();
    await repository.search("gods", { ...tree, ai, signal: stopped.signal });
    expect(ai.asked.at(-1)!.signal).toBe(stopped.signal);
  });

  it("follows the places that an app gives to the nodes", async () => {
    const ai = fake(reader({ Origins: "answers" }, ["Myths", "Article"]));
    const { repository } = await open(files, { classes, ai });
    const myths = repository.get("myths")!;
    const article = repository.get("a")!;
    // This app shows the references in the subjects of the wiki.
    const places = {
      below: (n: Node) => (n === myths ? [...n.children, article] : n.children),
      above: (n: Node) =>
        [n, ...n.ancestors()].includes(article)
          ? [...myths.ancestors(), myths, ...n.ancestors().filter((a) => a.id !== "l")]
          : n.ancestors(),
    };
    const scope = { tree: () => [...repository.get("w")!.tree(), ...article.tree()] };
    const results = await repository.search("Where does she come from?", {
      ...tree,
      scope,
      places,
    });
    expect(ids(results)).toEqual(["o"]);
    expect(ai.asked).toHaveLength(3);
    expect(ai.asked[1]!.prompt).toContain("2. Article (reference, can be opened): On Lilith");
    expect(ai.asked[2]!.prompt).toContain("In Wiki › Myths › Article:\n1. Origins (section)");
  });

  it("ignores numbers that do not exist, and needs a model", async () => {
    const ai = fake(() => ({ keep: [{ number: 99, relevance: "answers" }], open: [0, 1, 42] }));
    const { repository } = await open(files, { classes, ai });
    expect(await repository.get("w")!.search("x", tree)).toEqual([]);
    const without = await open(files, { classes });
    await expect(without.repository.search("x", tree)).rejects.toThrow(AiError);
  });
});

describe("the answer to a message", () => {
  const answering = (text: string) =>
    fake((request) =>
      request.prompt.includes("<notes>") ? text : reader({ Lilith: "answers" }, ["Myths"])(request),
    );

  it("relies on the tree of the node, and links to its sources", async () => {
    const ai = answering("Lilith is a demon [2]. She has stories [1, 9].");
    const { repository, store } = await open(files, { classes, ai });
    const question = repository.get("myths")!.discuss("Who is Lilith?");
    const answer = await question.answer();
    expect(answer.author).toBe("ai");
    expect(answer.parent).toBe(question);
    expect(answer.attributes.based_on).toEqual(["lilith", "myths"]);
    expect(answer.content).toBe(
      "Lilith is a demon [Lilith](../../../../w/myths/lilith/index.md). She has stories [Myths](../../../../w/myths/index.md).",
    );
    const { prompt } = ai.asked.at(-1)!;
    expect(prompt).toContain("[2] Lilith (node, in Wiki › Myths)\nA demon of Jewish tradition.");
    expect(prompt).toContain("<conversation>\nuser: Who is Lilith?\n</conversation>");
    expect(prompt).not.toContain("On Lilith"); // the article is outside the tree
    expect(repository.validate()).toEqual([]);
    await repository.save();
    expect((await Repository.open(store, { classes })).find(Message)).toHaveLength(2);
  });

  it("reads elsewhere if the user says so, but never its own discussion", async () => {
    const ai = answering("I do not know.");
    const { repository } = await open(files, { classes, ai });
    const other = repository.get("sky")!.discuss("Lilith again?");
    const question = repository.get("myths")!.discuss("Who is Lilith?");
    const first = await question.answer({ scope: repository, kinds: ["keywords"] });
    expect(first.attributes.based_on).toBeUndefined();
    const { prompt } = ai.asked.at(-1)!;
    expect(prompt).toContain("On Lilith, a demon.");
    expect(prompt).toContain(other.content);
    expect(prompt.match(/Who is Lilith\?/g)).toHaveLength(1);

    // The question before gives its subject to the next one.
    const next = await first.reply("And her origins?").answer({ kinds: ["keywords"] });
    expect(ai.asked.at(-1)!.prompt).toContain("] Lilith (node");
    expect(ai.asked.at(-1)!.prompt).toContain("ai: I do not know.\n\nuser: And her origins?");
    expect(next.thread()).toHaveLength(4);
  });

  it("needs a model, and adds nothing if it fails", async () => {
    const without = await open(files, { classes });
    const alone = without.repository.get("sky")!.discuss("Hello?");
    await expect(alone.answer()).rejects.toThrow(AiError);
    const { repository } = await open(files, { classes, ai: answering("") });
    const question = repository.get("sky")!.discuss("Hello?");
    await expect(question.answer()).rejects.toThrow(/expected format/);
    expect(question.replies).toEqual([]);
  });
});

describe("comparisons", () => {
  it("propose the references that back a node", async () => {
    const ai = fake(() => [
      { number: 2, reason: "It says so." },
      { number: 1, reason: "It says so too." },
    ]);
    const { repository } = await open(files, { classes, ai });
    const lilith = repository.get("lilith")!;
    lilith.write("A demon of Jewish tradition, whose origins are in Sumer.");
    const found = await lilith.find_references(repository);
    // One proposal for each reference, with the passage that was read.
    expect(found).toHaveLength(1);
    expect(found[0]!.node.id).toBe("a");
    expect(["a", "o"]).toContain(found[0]!.passage.id);
    expect(ai.asked).toHaveLength(1);
    expect(ai.asked[0]!.prompt).not.toContain("Stories of demons");
    expect(lilith.references()).toEqual([]); // only a proposal

    const without = await open(files, { classes });
    const close = await without.repository.get("lilith")!.find_references(without.repository);
    expect(close.map((f) => [f.node.id, f.reason])).toEqual([["a", ""]]);
  });

  it("find the contradictions, or say that a model is needed", async () => {
    const ai = fake(() => [{ number: 1, reason: "It says 30 days." }]);
    const { repository } = await open(
      { ...files, "x/index.md": node("x", "Moon", "It goes around the Earth in 30 days.") },
      { classes, ai },
    );
    const found = await repository.get("moon")!.find_contradictions(repository);
    expect(found.map((f) => [f.node.id, f.reason])).toEqual([["x", "It says 30 days."]]);
    // Nothing to compare with: no request.
    expect(await repository.get("moon")!.find_contradictions(repository.get("l")!)).toEqual([]);
    expect(ai.asked).toHaveLength(1);
    const without = await open(files, { classes });
    await expect(
      without.repository.get("moon")!.find_contradictions(without.repository),
    ).rejects.toThrow(AiError);
  });
});
