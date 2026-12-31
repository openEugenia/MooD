import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AiError,
  Discussion,
  Library,
  MoodError,
  Node,
  Recording,
  Reference,
  Repository,
  Section,
  type AiProvider,
  type OutlineProgress,
} from "../src/index.ts";
import { folder } from "../src/fs.ts";
import { fake, file, open } from "./helpers.ts";

const TEXT = `Lilith is a female demon of Jewish tradition.

## Origins

Lilith comes from Mesopotamian spirits.

### Lilitu

The Lilitu were spirits of the wind.

## Middle Ages

The Alphabet of Ben Sira makes her the first wife of Adam.

\`\`\`
# not a heading
\`\`\``;

const files = {
  "l/index.md": file({ id: "l", type: "library", title: "Library" }, "See [this](a/index.md)."),
  "l/a/index.md": file({ id: "a", type: "reference", title: "Lilith", authors: ["Doe"] }, TEXT),
};

const outline = {
  title: "Whatever",
  description: "Lilith, a demon of Jewish tradition, comes from Mesopotamian spirits.",
  children: [
    {
      title: "Origins",
      description: "Lilith comes from Mesopotamian spirits.",
      children: [
        { title: "Lilitu", description: "The Lilitu were spirits of the wind.", children: [] },
      ],
    },
    {
      title: "Ben Sira",
      description: "In this Alphabet, Lilith is the first wife of Adam.",
      children: [],
    },
  ],
};

const reference = (repository: Repository, id = "a"): Reference => repository.get(id) as Reference;
const shape = (sections: readonly Section[]): unknown[] =>
  sections.map((s) => [
    s.title,
    ...shape(s.children.filter((n): n is Section => n instanceof Section)),
  ]);

describe("the index of a reference", () => {
  it("follows the headings without a model", async () => {
    const { repository, store } = await open(files);
    const a = reference(repository);
    expect(await a.tree_index_status()).toBe("missing");
    expect(shape(await a.make_tree_index())).toEqual([["Origins", ["Lilitu"]], ["Middle Ages"]]);
    expect(a.sections[0]!.content).toBe("Lilith comes from Mesopotamian spirits.");
    expect(a.description).toBe("Lilith is a female demon of Jewish tradition.");
    expect(await a.tree_index_status()).toBe("current");
    expect(repository.validate()).toEqual([]);
    await repository.save();
    expect([...store.files.keys()].filter((p) => p.includes("_index")).sort()).toEqual([
      "l/a/_index/index.md",
      "l/a/_index/middle-ages/index.md",
      "l/a/_index/origins/index.md",
      "l/a/_index/origins/lilitu/index.md",
    ]);
    expect(store.files.get("l/a/_index/index.md")).toMatch(
      /^---\ntype: summary\ngenerated_at: 2026-12-30T12:00:00Z\nmade_from:\n {2}a: "?[0-9a-f]{7}"?\n---\n\nLilith is a female demon of Jewish tradition\.\n$/,
    );
  });

  it("is written by the model, from the text of the reference alone", async () => {
    const ai = fake(() => outline);
    const { repository, store } = await open(files, { ai });
    const a = reference(repository);
    await a.make_tree_index();
    expect(ai.asked).toHaveLength(1);
    expect(ai.asked[0]!.prompt).toContain("# Lilith\n\nAuthors: Doe\n\nLilith is a female demon");
    expect(ai.asked[0]!.prompt).not.toContain("<part>");
    expect(shape(a.sections)).toEqual([["Origins", ["Lilitu"]], ["Ben Sira"]]);
    expect(a.description).toBe(outline.description);
    await repository.save();
    expect(store.files.get("l/a/_index/index.md")).toContain("model: fake-1\n");
    // Saved and read again, it is the same, and the sections are nodes like the others.
    const again = await Repository.open(store);
    expect(again.validate()).toEqual([]);
    expect(shape(reference(again).sections)).toEqual(shape(a.sections));
    expect(again.find(Section).map((s) => [s.title, s.parent!.title])).toEqual([
      ["Ben Sira", "Lilith"],
      ["Origins", "Lilith"],
      ["Lilitu", "Origins"],
    ]);
  });

  it("keeps the sections that are still there when it is made again", async () => {
    let answer = outline;
    const { repository, store } = await open(files, { ai: fake(() => answer) });
    const a = reference(repository);
    const [origins, sira] = await a.make_tree_index();
    const { id } = origins!;
    origins!.discuss("Which spirits?");
    const notes = a.add(Section, { title: "My notes" }, { content: "Written by hand." });
    a.write(`${TEXT}\n\n[Origins](_index/origins/index.md), [Sira](_index/ben-sira/index.md)`);
    expect(await a.tree_index_status()).toBe("stale");
    expect((await repository.staleDescriptions()).map((n) => n.id)).toContain("a");
    await repository.save();

    answer = {
      ...outline,
      children: [
        { title: "Middle Ages", description: "Lilith is the wife of Adam.", children: [] },
        { ...outline.children[0]!, children: [] },
      ],
    };
    await a.make_tree_index();
    expect(shape(a.sections)).toEqual([["Middle Ages"], ["Origins"], ["My notes"]]);
    expect(a.sections[1]).toBe(origins);
    expect(origins!.id).toBe(id);
    expect(repository.find(Discussion)[0]!.about).toBe(origins);
    expect(sira!.repository).toBeNull();
    expect(notes.content).toBe("Written by hand.");
    expect(a.content).toContain("[Origins](_index/origins/index.md), Sira");
    expect(repository.validate()).toEqual([]);
    await repository.save();
    expect(store.files.has("l/a/_index/origins/lilitu/index.md")).toBe(false);
  });

  it("follows the reference, and stays up to date when only a link changes", async () => {
    const { repository } = await open({
      ...files,
      "m/index.md": file({ id: "m", type: "library", title: "Other" }),
    });
    const a = reference(repository);
    a.write(`${TEXT}\n\n[Library](../index.md)`);
    await a.make_tree_index();
    a.move(repository.get("m")!);
    expect(a.content).toContain("[Library](../../l/index.md)");
    expect(a.sections[0]!.path).toBe("m/a/_index/origins");
    expect(await a.tree_index_status()).toBe("current");
    a.update({ visibility: "public", tags: ["myth"] });
    expect(await a.tree_index_status()).toBe("current");
    expect(a.sections[0]!.visibility).toBe("public");
    a.update({ authors: ["Smith"] });
    expect(await a.tree_index_status()).toBe("stale");
  });

  it("can be made elsewhere", async () => {
    const { repository } = await open({
      "a/index.md": file(
        { id: "a", type: "reference", title: "Lilith" },
        "Lilith comes from Sumer.",
      ),
    });
    const a = repository.get("a") as Reference;
    const origins = { title: "Origins", description: "She comes from Sumer.", children: [] };
    const outline = { title: "Lilith", description: "On Lilith.", children: [origins] };
    const [section] = await a.write_tree_index(outline, { model: "elsewhere-1" });
    expect(section!.path).toBe("a/_index/origins");
    expect(a.description).toBe("On Lilith.");
    expect(await a.tree_index_status()).toBe("current");
    expect(repository.read("a/_index/index.md")).toContain("model: elsewhere-1");
    // Made again: the section is still there, with its identifier.
    expect(await a.write_tree_index(outline)).toEqual([section]);
    // The text that was read is not the one of the reference any more.
    const text = a.indexed_text;
    a.write(`${a.content}\n\nMore.`);
    await a.write_tree_index(outline, { model: "elsewhere-1", text });
    expect(await a.tree_index_status()).toBe("stale");
  });

  it("tells the words of the AI from those of the text", async () => {
    const without = reference((await open(files)).repository);
    expect(without.description_author).toBeUndefined();
    await without.make_tree_index(); // from the headings
    expect(await without.description_status()).toBe("current");
    expect(without.description_author).toBeUndefined();
    await without.write_description("Mine.");
    expect(without.description_author).toBe("user");

    const { repository } = await open(files, {
      ai: fake(({ prompt }) => (prompt.includes("<source>") ? outline : "A description.")),
    });
    const a = reference(repository);
    await a.make_tree_index();
    expect(a.description_author).toBe("ai");
    await a.describe();
    expect(a.description_author).toBe("ai");
    expect(repository.create(Node, { title: "New" }).description_author).toBeUndefined();
  });

  it("gives the description, unless one was written after it", async () => {
    const { repository } = await open(files, {
      ai: fake(({ prompt }) => (prompt.includes("<source>") ? outline : "A description.")),
    });
    const a = reference(repository);
    await a.describe();
    expect(a.description).toBe("A description.");
    await a.make_tree_index();
    expect(a.description).toBe(outline.description);
    expect(repository.read("l/a/_summary.md")).toBeUndefined();
    await a.describe();
    expect(a.description).toBe("A description.");
    a.write("Something else.");
    expect(await a.description_status()).toBe("stale");
    await a.describe();
    expect(await a.description_status()).toBe("current");
    expect(await a.tree_index_status()).toBe("stale");
  });

  it("is stale if the text changed while the model was reading", async () => {
    const { repository } = await open(files, {
      ai: fake(() => {
        reference(repository).write(`${TEXT}\n\nA new paragraph.`);
        return outline;
      }),
    });
    await reference(repository).make_tree_index();
    expect(await reference(repository).tree_index_status()).toBe("stale");
  });

  it("changes nothing if it cannot be made", async () => {
    const failing = await open(files, {
      ai: fake(() => {
        throw new Error("no credit left");
      }),
    });
    await expect(reference(failing.repository).make_tree_index()).rejects.toThrow(AiError);
    expect(failing.repository.changes).toEqual([]);

    // The index of a model is not replaced by the one of the headings.
    const { repository, store } = await open(files, { ai: fake(() => outline) });
    await reference(repository).make_tree_index();
    await repository.save();
    const without = await Repository.open(store);
    await expect(reference(without).make_tree_index()).rejects.toThrow(/made by fake-1/);
    expect(without.changes).toEqual([]);

    const empty = without.find(Library)[0]!.add(Reference, { title: "Empty" });
    expect(await empty.tree_index_status()).toBe("empty");
    await expect(empty.make_tree_index()).rejects.toThrow(MoodError);
  });
});

describe("a long reference", () => {
  const words = "origins myths astrology lilith whole ".repeat(6);
  const text = Array.from({ length: 6 }, (_, i) => `Paragraph ${i}. ${words}`).join("\n\n");
  const long = {
    "a/index.md": file({ id: "a", type: "reference", title: "Lilith" }, text),
  };
  const topic = (title: string, description = `About ${title}.`) => ({
    title,
    description,
    children: [],
  });
  const partOf = (prompt: string): string | undefined => /<part>(.*?)<\/part>/.exec(prompt)?.[1];

  it("is read in parts, whose topics are gathered", async () => {
    const ai = fake(({ prompt }) => {
      if (prompt.includes("<parts>"))
        return {
          description: "The whole.",
          topics: [
            { title: "Origins", description: "Gathered.", members: ["P1.1", "p2.1"] },
            { title: "Sky", description: "", members: ["P2.2", "P9.9"] },
          ],
        };
      const children = partOf(prompt)?.startsWith("1")
        ? [topic("Origins"), topic("Myths")]
        : [topic("origins", "More on the origins."), topic("Astrology")];
      return { title: "Part", description: "", children };
    });
    const { repository } = await open(long, { ai });
    const progress: OutlineProgress[] = [];
    const sections = await reference(repository).make_tree_index({
      partSize: Math.ceil(text.length / 2) + 40,
      onProgress: (p) => progress.push(p),
    });
    expect(ai.asked.map((r) => partOf(r.prompt))).toEqual(["1 of 2", "2 of 2", undefined]);
    expect(ai.asked[2]!.prompt).toContain("- P2.2 | Astrology | About Astrology.");
    // The same topic is merged, the only member of a group stays itself, none is forgotten.
    expect(sections.map((s) => s.title)).toEqual(["Origins", "Astrology", "Myths"]);
    expect(sections[0]!.content).toBe("About Origins.\n\nMore on the origins.");
    expect(repository.get("a")!.description).toBe("The whole.");
    expect(progress[0]).toEqual({ done: 0, total: 2, gathering: false });
    expect(progress.at(-1)).toEqual({ done: 2, total: 2, gathering: true });
  });

  it("splits a part that is too much for one answer", async () => {
    const ai = fake(({ prompt }) => {
      if (prompt.includes("<parts>")) return "not a plan";
      const part = partOf(prompt);
      if (!part) throw new AiError("cut off", { reason: "format" });
      return { title: "", description: "", children: [topic(`Myths ${part[0]}`)] };
    });
    const { repository } = await open(long, { ai });
    const sections = await reference(repository).make_tree_index({ minPartSize: 100 });
    // Without a plan, the topics stay in the order of the text.
    expect(sections.map((s) => s.title)).toEqual(["Myths 1", "Myths 2"]);
    // Below the minimum, the error is reported.
    await expect(reference(repository).make_tree_index()).rejects.toThrow(/cut off/);
  });

  it("stops asking when a part fails", async () => {
    const ai = fake(() => {
      throw new Error("no credit left");
    });
    const { repository } = await open(long, { ai });
    const options = { partSize: 200, concurrency: 1 };
    await expect(reference(repository).make_tree_index(options)).rejects.toThrow("no credit left");
    expect(ai.asked).toHaveLength(1);
  });
});

describe("a recording", () => {
  const talk = {
    "l/index.md": file({ id: "l", type: "library", title: "Library" }),
    "l/t/index.md": file({ id: "t", type: "recording", title: "Talk", file: "talk.mp3" }),
    "l/t/talk.mp3": "sound",
  };
  const transcriber = (text: string) => ({
    model: "listener-1",
    heard: [] as { name: string; bytes: Uint8Array }[],
    async transcribe(recording: { name: string; bytes: Uint8Array }) {
      this.heard.push(recording);
      return text;
    },
  });

  it("is transcribed, then indexed like any other reference", async () => {
    const sentence = "Lilith comes from Mesopotamian spirits. ";
    const model = transcriber(sentence.repeat(40));
    const ai = fake(() => outline);
    const { repository, store } = await open(talk, { ai, transcriber: model });
    const recording = repository.find(Recording)[0]!;
    expect(recording.transcription).toBe("");
    expect(await recording.transcription_status()).toBe("missing");
    await expect(recording.make_tree_index()).rejects.toThrow(/no text/);

    const text = await recording.build_transcription();
    expect(model.heard[0]!.name).toBe("talk.mp3");
    expect(new TextDecoder().decode(model.heard[0]!.bytes)).toBe("sound");
    expect(text.split("\n\n").length).toBeGreaterThan(2);
    expect(text.split("\n\n").every((p) => p.length <= 600)).toBe(true);
    expect(recording.transcription).toBe(text);
    expect(recording.content).toBe("");
    expect(recording.description).toMatch(/^Lilith comes from/);
    expect(await recording.transcription_status()).toBe("current");

    await recording.make_tree_index();
    expect(ai.asked[0]!.prompt).toContain(sentence.trim());
    // (What the recording does not say is left out: here, Ben Sira.)
    expect(recording.sections.map((s) => s.title)).toEqual(["Origins"]);
    await repository.save();
    expect(store.files.get("l/t/_transcription.md")).toMatch(
      /^---\ntype: transcription\nmodel: listener-1\ngenerated_at: .*\nmade_from:\n {2}talk\.mp3: "?[0-9a-f]{7}"?\n---\n\nLilith/,
    );
    expect(repository.validate()).toEqual([]);

    // Another file: the transcription is no longer the right one. No file: it is all that is left.
    const status = async () =>
      (await Repository.open(store)).find(Recording)[0]!.transcription_status();
    await store.write("l/t/talk.mp3", "another sound");
    expect(await status()).toBe("stale");
    await store.remove("l/t/talk.mp3");
    expect(await status()).toBe("empty");
  });

  it("says why it cannot be transcribed", async () => {
    const { repository } = await open(talk);
    const recording = repository.find(Recording)[0]!;
    await expect(recording.build_transcription()).rejects.toThrow(/needs a model/);
    recording.update({ file: "other.mp3" });
    await expect(recording.build_transcription()).rejects.toThrow(/“other.mp3” is not in/);
    recording.update({ file: undefined });
    await expect(recording.build_transcription()).rejects.toThrow(/no `file`/);
    expect(() => recording.update({ file: "../secret.mp3" })).toThrow(MoodError);

    const silent = await open(talk, { transcriber: transcriber("  ") });
    await expect(silent.repository.find(Recording)[0]!.build_transcription()).rejects.toThrow(
      /understood nothing/,
    );
    expect(silent.repository.changes).toEqual([]);
  });

  it("is read as it is on disk", async () => {
    const root = await mkdtemp(join(tmpdir(), "mood-"));
    try {
      const store = folder(root);
      await store.write("t/index.md", talk["l/t/index.md"]);
      await writeFile(join(root, "t/talk.mp3"), new Uint8Array([0xff, 0x00, 0xfe]));
      const model = transcriber("Hello.");
      const repository = await Repository.open(store, { transcriber: model });
      await repository.find(Recording)[0]!.build_transcription();
      expect([...model.heard[0]!.bytes]).toEqual([0xff, 0x00, 0xfe]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("what the text does not say", () => {
  const index = async (text: string, answer: unknown): Promise<Reference> => {
    const ai: AiProvider = fake(() => answer);
    const { repository } = await open(
      { "a/index.md": file({ id: "a", type: "reference", title: "Lilith" }, text) },
      { ai },
    );
    await reference(repository).make_tree_index();
    return reference(repository);
  };

  it("is left out of the index", async () => {
    const a = await index(
      "Article on the figure of Lilith, from Mesopotamian mythology to medieval Jewish traditions.",
      {
        title: "Lilith",
        description:
          "Lilith goes from Mesopotamian mythology to medieval Jewish traditions. Feminists later turned this child-killing monster into a symbol of independence.",
        children: [
          { title: "Kabbalah", description: "She rules the sitra achra.", children: [] },
          { title: "", description: "", children: [{ ...outline.children[0], children: [] }] },
        ],
      },
    );
    expect(a.description).toBe(
      "Lilith goes from Mesopotamian mythology to medieval Jewish traditions.",
    );
    // (A topic without a title is replaced by those it contains.)
    expect(a.sections.map((s) => s.title)).toEqual(["Origins"]);
  });

  it("is recognized in a language written without spaces", async () => {
    const a = await index("リリスはユダヤの伝承に登場する女性の悪魔である。", {
      title: "リリス",
      description: "リリスは女性の悪魔である。",
      children: [{ title: "起源", description: "量子力学と相対性理論を統合した。", children: [] }],
    });
    expect(a.description).toBe("リリスは女性の悪魔である。");
    expect(a.sections).toEqual([]);
  });
});
