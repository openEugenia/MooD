import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  Discussion,
  idOf,
  MarkdownDocument,
  Node,
  Reference,
  type NodeClass,
  type Publication,
} from "../src/index.ts";
import { fake, file, open } from "./helpers.ts";

class Topic extends Node {
  static override type = "topic";
  static override described_from = "children" as const;
}

class Note extends Node {
  static override type = "note";
  static override schema = Node.schema.extend({
    cites: z
      .array(z.union([idOf(Reference), z.object({ reference: idOf(Reference), page: z.number() })]))
      .optional(),
    see: idOf(Node).optional(),
    source: idOf(Node).optional(),
  });
}

/** What the user answered is for the user only, whatever the file says. */
class Quiz extends Discussion {
  static override type = "quiz";
  override get visibility(): "private" {
    return "private";
  }
}

const classes: NodeClass[] = [Topic, Note, Quiz];
const PUBLIC = { visibility: "public" };

const files = {
  "wiki/index.md": file(
    { id: "wiki", type: "topic", title: "Wiki", ...PUBLIC },
    "See [Moon](moon/index.md), [Secret](secret/index.md) and [the web](https://example.org).",
  ),
  "wiki/moon/index.md": file(
    {
      id: "moon",
      type: "note",
      title: "Moon",
      cites: ["open", { reference: "closed", page: 3 }, "gone", { reference: "gone", page: 4 }],
      see: "secret",
      source: "closed",
    },
    "![photo](photo.png), [draft](../secret/draft.pdf), [article](../../library/closed/index.md).",
  ),
  "wiki/moon/photo.png": "PNG",
  "wiki/moon/notes.md": "To [Secret](../secret/index.md) and [Wiki](../index.md).\n",
  "wiki/moon/_embedding.json": "{}",
  "wiki/moon/_summary.md": file({ made_from: { moon: "1" } }, "For the user."),
  "wiki/moon/.env": "TOKEN=1",
  "wiki/secret/index.md": file({ id: "secret", type: "topic", visibility: "private" }, "Hidden"),
  "wiki/secret/draft.pdf": "PDF",
  "wiki/secret/below/index.md": file({ id: "below", type: "note" }, "Hidden too"),
  "library/index.md": file({ id: "library", type: "library" }),
  "library/open/index.md": file(
    { id: "open", type: "reference", title: "Open", file: "copy.pdf", ...PUBLIC },
    "# Origins\n\nWhat it says.",
  ),
  "library/open/copy.pdf": "PDF",
  "library/open/figure.png": "PNG",
  "library/closed/index.md": file(
    {
      id: "closed",
      type: "reference",
      title: "Closed",
      authors: ["Jane Doe"],
      url: "https://example.org/closed",
      file: "closed.pdf",
      tags: ["personal"],
      mood: "bored",
    },
    "Reading notes",
  ),
  "library/closed/closed.pdf": "PDF",
  "library/unused/index.md": file({ id: "unused", type: "reference", title: "Unused" }),
};

const textOf = ({ files }: Publication, path: string): string | undefined =>
  files.find((f) => f.path === path)?.text;
const pathsOf = ({ files }: Publication): string[] => files.map((f) => f.path).sort();

const publish = async (more: Record<string, string> = {}): Promise<Publication> =>
  (await open({ ...files, ...more }, { classes })).repository.publication();

describe("the public repository", async () => {
  const publication = await publish();

  it("holds the public nodes and their files, and nothing else", () => {
    expect(publication.problems).toEqual([]);
    expect(pathsOf(publication)).toEqual([
      "library/closed/index.md",
      "library/open/figure.png",
      "library/open/index.md",
      "wiki/index.md",
      "wiki/moon/index.md",
      "wiki/moon/notes.md",
      "wiki/moon/photo.png",
    ]);
    // A file of another kind is copied.
    expect(publication.files.find((f) => f.path === "wiki/moon/photo.png")).toEqual({
      path: "wiki/moon/photo.png",
    });
    expect(JSON.stringify(publication.files)).not.toMatch(/Hidden|secret|Unused|copy\.pdf/);
  });

  it("has no link to what is private", () => {
    expect(textOf(publication, "wiki/index.md")).toContain(
      "See [Moon](moon/index.md), Secret and [the web](https://example.org).",
    );
    expect(textOf(publication, "wiki/moon/index.md")).toContain(
      "![photo](photo.png), draft, [article](../../library/closed/index.md).",
    );
    expect(textOf(publication, "wiki/moon/notes.md")).toBe("To Secret and [Wiki](../index.md).\n");
  });

  it("has no attribute that names a private node", () => {
    const { data } = MarkdownDocument.parse(textOf(publication, "wiki/moon/index.md")!);
    expect(data).toEqual({
      id: "moon",
      type: "note",
      title: "Moon",
      cites: ["open", { reference: "closed", page: 3 }],
      source: "closed",
    });
  });

  it("keeps the record of a private reference that a public node cites", () => {
    const { data, content } = MarkdownDocument.parse(
      textOf(publication, "library/closed/index.md")!,
    );
    expect(data).toEqual({
      id: "closed",
      type: "reference",
      title: "Closed",
      authors: ["Jane Doe"],
      url: "https://example.org/closed",
      visibility: "private",
    });
    expect(content).toBe("");
    expect([...publication.records].map((n) => n.id)).toEqual(["closed"]);
  });

  it("can keep the records of all of them, or only publish a part", async () => {
    const { repository } = await open(files, { classes });
    const { records } = repository.publication({ records: "all" });
    expect([...records].map((n) => n.id)).toEqual(["closed", "unused"]);
    const part = repository.publication({ scope: repository.get("moon")! });
    expect(pathsOf(part)).toEqual([
      "wiki/moon/index.md",
      "wiki/moon/notes.md",
      "wiki/moon/photo.png",
    ]);
    expect(textOf(part, "wiki/moon/index.md")).not.toContain("closed");
  });

  it("can be read like any other", async () => {
    const written = Object.fromEntries(publication.files.map((f) => [f.path, f.text ?? "PNG"]));
    const { repository } = await open(written, { classes });
    expect(repository.validate()).toEqual([]);
    expect(repository.tree().map((n) => n.id)).toEqual(["closed", "open", "wiki", "moon"]);
  });
});

describe("the discussions of the public repository", () => {
  const talk = (id: string, attributes: Record<string, unknown>): Record<string, string> => ({
    [`discussions/${id}/index.md`]: file({ id, type: "discussion", title: id, ...attributes }),
    [`discussions/${id}/1/index.md`]: file(
      { id: `${id}-1`, type: "message", author: "ai", based_on: ["moon", "below"] },
      "It says.",
    ),
  });

  it("are the public ones, about the nearest node that is published", async () => {
    const publication = await publish({
      ...talk("private", { about: "moon" }),
      ...talk("hidden", { about: "below", ...PUBLIC }),
      ...talk("record", { about: "unused", ...PUBLIC }),
      ...talk("quiz", { type: "quiz", about: "moon", ...PUBLIC }),
    });
    expect(publication.problems).toEqual([]);
    expect(pathsOf(publication).filter((p) => !/^(wiki|library\/(open|closed))\//.test(p))).toEqual(
      [
        "discussions/hidden/1/index.md",
        "discussions/hidden/index.md",
        "discussions/record/1/index.md",
        "discussions/record/index.md",
        "library/unused/index.md",
      ],
    );
    expect(textOf(publication, "discussions/hidden/index.md")).toContain("about: wiki\n");
    expect(textOf(publication, "discussions/record/index.md")).toContain('about: "unused"\n');
    expect(textOf(publication, "discussions/hidden/1/index.md")).toMatch(/based_on: \["?moon"?\]/);
  });

  it("are left out when nothing is published around them", async () => {
    const { repository } = await open(
      { "a/index.md": file({ id: "a", type: "node" }), ...talk("d", { about: "a", ...PUBLIC }) },
      { classes },
    );
    const publication = repository.publication();
    expect(publication.files).toEqual([]);
    expect(publication.problems.map((p) => [p.level, p.code])).toEqual([["warning", "incomplete"]]);
  });
});

describe("what is derived", () => {
  it("is published for the index of a public reference, and a public description", async () => {
    const { repository } = await open(files, { classes, ai: fake(() => "Everything.") });
    for (const node of repository.find(Reference)) {
      if (node.full_text === "") continue;
      const children = [{ title: "Origins", description: "From [here](../..).", children: [] }];
      await node.write_tree_index({ title: "", description: "The whole.", children });
    }
    const wiki = repository.get("wiki")!;
    await wiki.write_description("With [Secret](secret/index.md), for the user.");
    await wiki.write_description("With [Secret](secret/index.md), for all.", {
      audience: "public",
    });
    const publication = repository.publication();
    expect(publication.problems).toEqual([]);
    expect(pathsOf(publication).filter((p) => p.includes("_"))).toEqual([
      "library/open/_index/index.md",
      "library/open/_index/origins/index.md",
      "wiki/_summary.md",
    ]);
    expect(textOf(publication, "wiki/_summary.md")).toContain("With Secret, for all.");
  });

  it("is refused when a public description was made from a private node", async () => {
    const leak = await publish({
      "wiki/_summary.public.md": file({ made_from: { wiki: "1", secret: "2" } }, "Too much."),
    });
    expect(leak.problems.map((p) => [p.level, p.code])).toEqual([["error", "private-description"]]);
    expect(leak.files).toEqual([]);

    const old = await publish({
      "wiki/_summary.public.md": file({ made_from: { wiki: "1", gone: "2" } }, "Too old."),
    });
    expect(old.problems.map((p) => [p.level, p.code])).toEqual([
      ["warning", "outdated-description"],
    ]);
    expect(pathsOf(old)).toContain("wiki/index.md");
    expect(pathsOf(old)).not.toContain("wiki/_summary.md");
  });

  it("stays private with the transcription of a recording", async () => {
    const publication = await publish({
      "library/talk/index.md": file(
        { id: "talk", type: "recording", title: "Talk", file: "talk.mp3", ...PUBLIC },
        "A talk.",
      ),
      "library/talk/talk.mp3": "MP3",
      "library/talk/_transcription.md": file({ made_from: { "talk.mp3": "1" } }, "What is said."),
      "library/talk/_index/index.md": file({ made_from: { talk: "1" } }, "In short."),
      "library/talk/_index/start/index.md": file({ id: "start", type: "section" }, "At first."),
    });
    expect(publication.problems).toEqual([]);
    expect(pathsOf(publication).filter((p) => p.startsWith("library/talk"))).toEqual([
      "library/talk/index.md",
    ]);
  });
});

describe("a publication is refused", () => {
  const codes = async (more: Record<string, string>): Promise<string[]> => {
    const { files, problems } = await publish(more);
    expect(files).toEqual([]);
    return problems.filter((p) => p.level === "error").map((p) => p.code);
  };

  it("when a public node is in a private one", async () => {
    const leak = { "wiki/secret/leak/index.md": file({ id: "leak", type: "note", ...PUBLIC }) };
    expect(await codes(leak)).toEqual(["public-under-private"]);
  });

  it("when what is private is not certain", async () => {
    expect(await codes({ "wiki/moon/bad/index.md": "---\ntitle: [oops\n---\nText" })).toEqual([
      "unreadable",
    ]);
    // Its class, which is not installed, may keep something private.
    expect(await codes({ "wiki/x/index.md": file({ id: "x", type: "diary" }) })).toEqual([
      "unknown-type",
    ]);
    const copy = { "wiki/secret/copy/index.md": file({ id: "moon", type: "note" }) };
    expect(await codes(copy)).toEqual(["duplicate-id"]);
  });

  it("but not for a problem of what stays private", async () => {
    const { files, problems } = await publish({
      "wiki/secret/bad/index.md": "---\ntitle: [oops\n---\nText",
      "wiki/secret/x/index.md": file({ id: "x", type: "diary" }),
      "library/bad/index.md": "---\ntitle: [oops\n---\nReading notes",
    });
    expect(problems).toEqual([]);
    expect(JSON.stringify(files)).not.toMatch(/oops|diary|Reading notes/);
  });
});

it("says which attribute a class misses in the public repository", async () => {
  class Reply extends Node {
    static override type = "reply";
    static override schema = Node.schema.extend({ to: idOf(Node) });
  }
  const { repository } = await open(
    {
      "a/index.md": file({ id: "a", type: "reply", title: "A", to: "b", ...PUBLIC }),
      "b/index.md": file({ id: "b", type: "node" }),
    },
    { classes: [Reply] },
  );
  const { files, problems } = repository.publication();
  expect(problems).toMatchObject([
    { level: "warning", code: "incomplete", path: "a/index.md", attribute: "to" },
  ]);
  expect(files.map((f) => f.path)).toEqual(["a/index.md"]);
});
