/** What the library offers to an interface: following the changes, commands, and texts as they come. */
import { describe, expect, it } from "vitest";
import {
  AiError,
  commandsOf,
  Discussion,
  Message,
  Node,
  Reference,
  type AiProvider,
  type Commands,
  type FileStore,
} from "@openeugenia/mood";
import { runCommand } from "../src/commands.ts";
import { classes, Flashcard, Quiz } from "../examples/eugenia/classes.ts";
import { fake, file, open } from "./helpers.ts";

const files = {
  "a/index.md": file({ id: "a", title: "A" }, "**Alpha** is the [first](../b/index.md) letter."),
  "a/c/index.md": file({ id: "c", title: "C" }, "Gamma."),
  "b/index.md": file({ id: "b", title: "B" }, "Beta."),
  "b/photo.png": "binary",
};
const call = { reading: {}, signal: new AbortController().signal, show: () => undefined };

describe("following the changes", () => {
  it("calls the listeners once for the changes made together", async () => {
    const { repository } = await open(files);
    const before = repository.revision;
    let calls = 0;
    const stop = repository.subscribe(() => calls++);
    repository.get("a")!.rename("Alpha").add(Node, { title: "New" });
    expect(repository.revision).toBeGreaterThan(before);
    expect(calls).toBe(0);
    await Promise.resolve();
    expect(calls).toBe(1);
    await repository.save();
    expect(calls).toBe(2);
    stop();
    repository.get("c")!.remove();
    await Promise.resolve();
    expect(calls).toBe(2);
  });

  it("orders again the nodes whose order changes", async () => {
    const { repository } = await open({
      "r/index.md": file({ id: "r", type: "reference" }),
      "r/1/index.md": file({ id: "s1", type: "section", order: 1 }),
      "r/2/index.md": file({ id: "s2", type: "section", order: 2 }),
    });
    const [reference] = repository.find(Reference);
    expect(reference!.children.map((n) => n.id)).toEqual(["s1", "s2"]);
    reference!.sections[0]!.update({ order: 3 });
    expect(reference!.children.map((n) => n.id)).toEqual(["s2", "s1"]);
  });
});

describe("saving while the user goes on", () => {
  /** Lets `during` run while the first file is being written. */
  const slow = (store: FileStore, during: () => void): void => {
    const { write, move } = store;
    let first = true;
    const wait = async (): Promise<void> => {
      if (first) during();
      first = false;
      await new Promise((resolve) => setTimeout(resolve, 5));
    };
    store.write = async (path, text) => (await wait(), write(path, text));
    store.move = async (from, to) => (await wait(), move(from, to));
  };

  it("keeps for later what changes in the meantime", async () => {
    const { repository, store } = await open(files);
    const a = repository.get("a")!;
    slow(store, () => a.write("Second."));
    a.write("First.");
    await repository.save();
    expect(store.files.get("a/index.md")).toContain("First.");
    expect(repository.changes).toHaveLength(1);
    await repository.save();
    expect(store.files.get("a/index.md")).toContain("Second.");
    expect(repository.changes).toEqual([]);
  });

  it("follows a file of another kind that moves twice", async () => {
    const { repository, store } = await open(files);
    const b = repository.get("b")!;
    slow(store, () => b.rename("Third"));
    b.rename("Second");
    await repository.save();
    expect(store.files.has("second/photo.png")).toBe(true);
    await repository.save();
    expect([...store.files.keys()].filter((path) => path.endsWith(".png"))).toEqual([
      "third/photo.png",
    ]);
    expect(repository.changes).toEqual([]);
  });

  it("never writes two versions at the same time", async () => {
    const { repository, store } = await open(files);
    slow(store, () => undefined);
    const a = repository.get("a")!;
    a.write("First.");
    const first = repository.save();
    a.write("Second.");
    await Promise.all([first, repository.save(), repository.save()]);
    expect(store.files.get("a/index.md")).toContain("Second.");
  });
});

describe("a text shown while it is written", () => {
  const writer = (pieces: string[]): AiProvider & { prompts: string[] } => {
    const prompts: string[] = [];
    return {
      model: "writer",
      prompts,
      generate: async () => ({ keep: [], open: [] }),
      async *stream({ prompt }) {
        prompts.push(prompt);
        yield* pieces;
      },
    };
  };

  it("gives an answer piece by piece, without the numbers of the notes", async () => {
    const ai = writer(["Alpha ", "is first [", "1], ", "says A."]);
    const { repository } = await open(files, { ai });
    const shown: string[] = [];
    const question = repository.get("a")!.discuss("What is alpha?");
    const answer = await question.answer({ onText: (text) => shown.push(text) });
    expect(shown).toEqual([
      "Alpha ",
      "Alpha is first",
      "Alpha is first, ",
      "Alpha is first, says A.",
    ]);
    expect(answer.content).toBe("Alpha is first [A](../../../../a/index.md), says A.");
    // The links of the notes would lead nowhere in the answer.
    expect(ai.prompts[0]).toContain("[1] A (node)\n**Alpha** is the first letter.\n");
  });

  it("writes nothing when it is stopped, empty or broken", async () => {
    const { repository } = await open(files, { ai: writer(["One ", "two"]) });
    const question = repository.get("a")!.discuss("What is alpha?");
    const controller = new AbortController();
    const onText = (): void => controller.abort();
    await expect(question.answer({ onText, signal: controller.signal })).rejects.toThrow();
    expect(question.replies).toEqual([]);

    const silent = (await open(files, { ai: writer([" "]) })).repository;
    const other = silent.get("a")!.discuss("What is alpha?");
    await expect(other.answer({ onText: () => undefined })).rejects.toThrow(AiError);
  });

  it("does without it when the model cannot", async () => {
    const ai = fake(({ prompt }) =>
      prompt.includes("<notes>") ? "First." : { keep: [], open: [] },
    );
    const { repository } = await open(files, { ai });
    const { signal } = new AbortController();
    const question = repository.get("a")!.discuss("What is alpha?");
    const answer = await question.answer({ onText: () => undefined, signal });
    expect(answer.content).toBe("First.");
    expect(ai.asked.at(-1)!.signal).toBe(signal);
  });
});

describe("what a message does", () => {
  it("starts a discussion, and replies in one", async () => {
    const { repository } = await open(files);
    const message = (await repository.get("a")!.say("Hello")) as Message;
    expect(message.discussion!.about!.id).toBe("a");
    expect(message.say("Hello you").parent).toBe(message);
    const latest = message.reply("Again");
    expect(message.discussion!.say("To the latest").parent).toBe(latest);
    const empty = repository.add(Discussion, { title: "Empty", about: "a" });
    expect(empty.say("First").parent).toBe(empty);
  });

  it("gives an identifier to a node written by hand, to discuss it", async () => {
    const { repository } = await open({ "x/index.md": "By hand" });
    const [node] = repository.roots;
    expect(node!.discuss("Why?").discussion!.about).toBe(node);
    expect(repository.validate().filter((p) => p.level === "error")).toEqual([]);
  });

  it("depends on the class: it answers the question of a flashcard", async () => {
    const { repository } = await open(
      {
        "k/index.md": file({ id: "k", type: "knowledge" }, "Lilith is a demon."),
        "k/q/index.md": file(
          { id: "q", type: "flashcard" },
          "## Question\n\nWho?\n\n## Expected answer\n\nLilith",
        ),
      },
      { classes },
    );
    const [card] = repository.find(Flashcard);
    expect(card!.title).toBe("Who?");
    const expected = card!.say("Eve?");
    expect(expected.thread().map((m) => [m.author, m.content])).toEqual([
      ["ai", "Who?"],
      ["user", "Eve?"],
      ["ai", "The expected answer is: Lilith"],
    ]);
    expect(expected.discussion).toBeInstanceOf(Quiz);
    expect(card!.discussions).toHaveLength(1);
    expect(repository.validate().filter((p) => p.level === "error")).toEqual([]);
  });
});

describe("commands", () => {
  it("are inherited, and can be replaced", async () => {
    class Poem extends Node {
      static override type = "poem";
      static override commands: Commands<Poem> = {
        count_lines: {
          description: "Count its lines",
          run: (poem) => `${poem.content.split("\n").length} lines`,
        },
        rename: { description: "Sign it", text: "name", run: (poem, { input }) => input },
      };
    }
    const { repository } = await open(
      { "p/index.md": file({ id: "p", type: "poem" }, "One\ntwo") },
      { classes: [Poem] },
    );
    const poem = repository.get("p")!;
    const commands = commandsOf(poem);
    expect([...commands.keys()].slice(0, 3)).toEqual(["count_lines", "rename", "search"]);
    expect(await runCommand(commands.get("count_lines")!, poem, { ...call, input: "" })).toBe(
      "2 lines",
    );
    expect(await runCommand(commands.get("rename")!, poem, { ...call, input: "Me" })).toBe("Me");
  });

  it("of `Node` search, move and delete", async () => {
    const { repository } = await open(files);
    const run = (id: string, name: string, input: string | Node = "") => {
      const node = repository.get(id)!;
      return runCommand(commandsOf(node).get(name)!, node, { ...call, input });
    };
    expect(await run("a", "search", "gamma")).toEqual([
      { node: repository.get("c"), reason: "Found by keywords" },
    ]);
    expect(await run("c", "move", repository.get("b")!)).toBe(repository.get("c"));
    expect(repository.get("c")!.path).toBe("b/c");
    const b = repository.get("b")!;
    expect(commandsOf(b).get("remove")!.confirm!(b)).toBe(
      "Delete “B” and the 1 node(s) it contains?",
    );
    expect(await run("c", "remove")).toBe(b);
    expect(repository.get("c")).toBeUndefined();
  });
});
