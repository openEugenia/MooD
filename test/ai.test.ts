import { describe, expect, it } from "vitest";
import {
  AiError,
  Library,
  Node,
  type AiProvider,
  type AiRequest,
  type NodeClass,
} from "../src/index.ts";
import { file, open } from "./helpers.ts";

class Item extends Node {
  static override type = "item";
  static override children: NodeClass[] = [];
}
class Category extends Node {
  static override type = "category";
  static override children: NodeClass[] = [Category, Item];
  static override described_from = "children" as const;
}

const files = {
  "w/index.md": file({ id: "w", type: "category", title: "Wiki" }),
  "w/s/index.md": file({ id: "s", type: "category", title: "Science" }),
  "w/s/moon/index.md": file({ id: "moon", type: "item", title: "Moon" }, "It orbits the Earth."),
  "w/h/index.md": file({ id: "h", type: "category", title: "History" }),
  "l/index.md": file({ id: "l", type: "library", title: "Library" }),
};

/** A model that answers what it is told to, and remembers what it was asked. */
function fake(answer: (request: AiRequest) => unknown): AiProvider & { asked: AiRequest[] } {
  const asked: AiRequest[] = [];
  return {
    model: "fake-1",
    asked,
    generate: async (request) => {
      asked.push(request);
      return answer(request);
    },
  };
}

const classes = [Category, Item];

describe("requests to an AI", () => {
  it("use the fallback without a model, and nothing else", async () => {
    const { repository } = await open(files, { classes });
    const moon = repository.get("moon")!;
    expect(await moon.infer_title()).toBe("It orbits the Earth.");
    expect(await repository.get("s")!.infer_description()).toBe("Moon");
    expect(await moon.infer_category(repository)).toBeNull();
    expect(await repository.get("s")!.describe()).toBe("Moon");
    expect(repository.changes).toEqual([]);
  });

  it("report a model that fails or breaks the format, without hiding it", async () => {
    const broken = await open(files, { classes, ai: fake(() => 42) });
    await expect(broken.repository.get("moon")!.infer_title()).rejects.toThrow(/expected format/);
    const failing = await open(files, {
      classes,
      ai: fake(() => {
        throw new Error("no credit left");
      }),
    });
    const error = await failing.repository
      .get("moon")!
      .infer_title()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AiError);
    expect(String(error)).toContain("fake-1 did not answer: no credit left");
  });

  it("propose a place in the scope, among the nodes that accept this one", async () => {
    const ai = fake(() => "h");
    const { repository } = await open(files, { classes, ai });
    const moon = repository.get("moon")!;
    expect((await moon.infer_category(repository))!.title).toBe("History");
    expect(ai.asked[0]!.schema).toMatchObject({
      anyOf: [{ enum: ["w", "h", "s"] }, { type: "null" }],
    });
    expect(moon.path).toBe("w/s/moon"); // only a proposal
    // Nothing outside the scope can be proposed.
    await expect(moon.infer_category(repository.get("s")!)).rejects.toThrow(AiError);
    expect(ai.asked[1]!.prompt).not.toContain("History");
    expect(await moon.infer_category(repository.find(Library)[0]!)).toBeNull();
    expect(ai.asked).toHaveLength(2);
  });
});

describe("descriptions", () => {
  it("are stored with their origin, and become stale up the tree", async () => {
    let n = 0;
    const { repository, store } = await open(files, {
      classes,
      ai: fake(() => `Description ${++n}`),
    });
    const [w, s, h, moon] = ["w", "s", "h", "moon"].map((id) => repository.get(id)!);
    const stale = async (): Promise<string[]> =>
      (await repository.staleDescriptions()).map((node) => node.id);

    // (An item is described by its own content: nothing to write.)
    expect(await stale()).toEqual(["h", "s", "l", "w"]);
    for (const node of [s!, h!, repository.get("l")!, w!]) await node.describe();
    expect(await stale()).toEqual([]);
    expect(s!.description).toBe("Description 1");
    await repository.save();
    expect(store.files.get("w/s/_summary.md")).toMatch(
      /^---\ntype: summary\nmodel: fake-1\ngenerated_at: 2026-12-30T12:00:00Z\nmade_from:\n {2}s: "?[0-9a-f]{7}"?\n {2}moon: "?[0-9a-f]{7}"?\n---\n\nDescription 1\n$/,
    );

    // The category and those above it, not its sister.
    moon!.write("It orbits the Earth in 27 days.");
    expect(await stale()).toEqual(["s", "w"]);
    await s!.describe();
    expect(await stale()).toEqual(["w"]);
    await w!.describe();

    // What says nothing about the subject changes nothing.
    moon!.update({ visibility: "public" });
    expect(await stale()).toEqual([]);
    moon!.move(h!);
    expect(await stale()).toEqual(["h", "s", "w"]);
  });
});
