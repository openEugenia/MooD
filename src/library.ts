/** Shared classes: a library, the references it contains, and the sections of a reference. */
import { z } from "zod";
import { transcribe } from "./ai.ts";
import type { Commands } from "./commands.ts";
import {
  derivedStatus,
  fingerprint,
  readDerived,
  writeDerived,
  type DerivedStatus,
  type DerivedText,
  type Fingerprints,
} from "./derived.ts";
import { descriptionFile } from "./description.ts";
import { AiError, MoodError } from "./errors.ts";
import { Node, type NodeClass, type Role, type Style, type Visibility } from "./node.ts";
import { outlineByAi, outlineOfHeadings, type Outline, type OutlineOptions } from "./outline.ts";
import { firstParagraph, markdownToText, truncate } from "./text/markdown.ts";
import { basename, DERIVED_FOLDER, dirname, isUnder, joinPath } from "./text/paths.ts";
import { paragraphs } from "./text/split.ts";

const YELLOW = "light-dark(#eda100, #c98500)";

/** A part of a reference: its text says what the reference says there. */
export class Section extends Node {
  static override type = "section";
  static override style: Style = { color: YELLOW, shape: "part" };
  static override children: NodeClass[] = [Section];
  static override order_by = "order";
  static override schema = Node.schema.extend({
    /** Place among the sections beside it. */
    order: z.int().positive().optional(),
  });
  declare attributes: z.infer<typeof Section.schema>;

  /** “Origins” says little without the title of its reference. */
  override searched_text(): string {
    const place = this.ancestors().slice(-2);
    return [place.map((n) => n.title).join(" › "), super.searched_text()].join("\n\n");
  }
}

/** A document that nodes can cite. Its `kind` is enough when a subclass would add nothing. */
export class Reference extends Node {
  static override type = "reference";
  static override style: Style = { color: YELLOW, shape: "sheet" };
  static override commands: Commands<Reference> = {
    make_tree_index: {
      description: "Turn its text into a tree of sections",
      available: (node) => node.full_text !== "",
      run: async (node, { show }) => {
        await node.make_tree_index({
          onProgress: ({ done, total, gathering }) =>
            show(gathering ? "Gathering the topics" : `${done} of ${total} parts read`),
        });
        return node;
      },
    },
  };
  static override children: NodeClass[] = [Section];
  /** The copy of the user. */
  static override personal: readonly string[] = ["file"];
  static override record: readonly string[] = ["title", "kind", "authors", "published_at", "url"];
  static override schema = Node.schema.extend({
    kind: z.enum(["article", "book", "website", "video", "audio", "document", "other"]).optional(),
    authors: z.array(z.string()).optional(),
    /** A date or a year, as free text. */
    published_at: z.string().optional(),
    url: z.url().optional(),
    /** Name of an attached file, beside the `index.md`. */
    file: z
      .string()
      .regex(/^[^/\\]+$/, "The name of a file in the folder of the node")
      .optional(),
  });
  declare attributes: z.infer<typeof Reference.schema>;

  get sections(): Section[] {
    return this.children.filter((n) => n instanceof Section);
  }

  /** Written by `describe()`, or else the summary of its index, or else its beginning. */
  override get description(): string {
    const summary = this.#own_description ? null : this.#index;
    return summary ? summary.text : super.description;
  }

  override get description_author(): Role | undefined {
    if (this.#own_description) return super.description_author;
    // An index made from the headings only repeats what the author of the text wrote.
    return this.#index?.model ? "ai" : undefined;
  }

  override async description_status(audience: Visibility = "private"): Promise<DerivedStatus> {
    return audience === "public" || this.#own_description
      ? super.description_status(audience)
      : this.tree_index_status();
  }

  /**
   * Turns the text of the reference into a tree of sections, from a summary of the whole to the
   * details, in its `_index/` folder. A section that is still there keeps its identifier, and with
   * it the links and discussions about it. Without a model, the sections are those of the headings.
   */
  async make_tree_index(options: OutlineOptions = {}): Promise<Section[]> {
    const { ai } = this.attached();
    const { title, full_text } = this;
    if (full_text === "") throw new MoodError(`“${title}” has no text to index.`);
    const replaced = this.#index?.model;
    if (!ai && replaced)
      throw new AiError(
        `The index of “${title}” was made by ${replaced}: making it again needs a model.`,
      );
    // Before the request: a change made while the model answers has to make the index stale.
    const made_from = await this.#index_sources();
    const outline = ai
      ? await outlineByAi(ai, { title, text: this.indexed_text }, options)
      : outlineOfHeadings(title, full_text);
    return this.#keep_index(outline, ai?.model, made_from);
  }

  /**
   * Keeps an outline that another program made, as `make_tree_index()` does. Give the `text` it was
   * made from if the reference may have changed in the meantime.
   */
  async write_tree_index(
    outline: Outline,
    options: { model?: string; text?: string } = {},
  ): Promise<Section[]> {
    return this.#keep_index(outline, options.model, await this.#index_sources(options.text));
  }

  #keep_index(outline: Outline, model: string | undefined, made_from: Fingerprints): Section[] {
    const repository = this.attached();
    writeSections(this, outline.children);
    const text = outline.description || truncate(firstParagraph(this.full_text), 600) || this.title;
    writeDerived(repository, this.#index_file, { type: "summary", text, model, made_from });
    // The summary of the index replaces the description written before it.
    repository.write(descriptionFile(this), null);
    return this.sections;
  }

  /** Whether the index is up to date with the text of the reference. */
  async tree_index_status(): Promise<DerivedStatus> {
    if (this.full_text === "") return "empty";
    const index = this.#index;
    return index ? derivedStatus(index, await this.#index_sources()) : "missing";
  }

  get #index_file(): string {
    return joinPath(this.path, DERIVED_FOLDER, "index.md");
  }

  get #index(): DerivedText | null {
    return this.repository && readDerived(this.repository, this.#index_file);
  }

  get #own_description(): boolean {
    return this.repository?.read(descriptionFile(this)) !== undefined;
  }

  /**
   * What the model reads. The address is left out: it says nothing more, and would invite the
   * model to recall the page instead of reading the text.
   */
  get indexed_text(): string {
    const { authors, published_at } = this.attributes;
    return [
      `# ${this.title}`,
      ...(authors?.length ? [`Authors: ${authors.join(", ")}`] : []),
      ...(published_at ? [`Published: ${published_at}`] : []),
      this.full_text,
    ].join("\n\n");
  }

  /** (Links are left out: moving a node does not change what the reference says.) */
  async #index_sources(text = this.indexed_text): Promise<Fingerprints> {
    return { [this.id]: await fingerprint(markdownToText(text)) };
  }
}

/** Replaces the derived sections of a node with those of an outline. */
function writeSections(parent: Node, outlines: readonly Outline[]): void {
  const repository = parent.repository!;
  const Class = (repository.classes.get(Section.type) ?? Section) as typeof Section;
  const folder = parent instanceof Section ? "" : DERIVED_FOLDER;
  const dir = joinPath(parent.path, folder);
  const names = new Set<string>();
  const planned = outlines.map((outline) => {
    const name = Class.folder_name(outline.title, names);
    names.add(name);
    return { name, outline };
  });
  const kept = new Map<string, Section>();
  for (const node of parent.children) {
    if (!isUnder(dir, node.path)) continue; // written by the user
    const name = basename(node.path);
    if (node instanceof Section && dirname(node.path) === dir && names.has(name))
      kept.set(name, node);
    else node.remove({ recursive: true });
  }
  planned.forEach(({ name, outline }, i) => {
    const { title, description } = outline;
    const order = i + 1;
    let section = kept.get(name);
    if (section) {
      const { attributes } = section;
      if (attributes.title !== title || attributes.order !== order)
        section.update({ title, order });
      if (section.content !== description) section.write(description);
    } else section = parent.add(Class, { title, order }, { folder, content: description });
    writeSections(section, outline.children);
  });
}

export class Book extends Reference {
  static override type = "book";
  static override record: readonly string[] = [...Reference.record, "isbn"];
  static override schema = Reference.schema.extend({
    isbn: z.string().optional(),
  });
  declare attributes: z.infer<typeof Book.schema>;
}

/** An audio or video recording, in the attached file. */
export class Recording extends Reference {
  static override type = "recording";
  static override commands: Commands<Recording> = {
    build_transcription: {
      description: "Write what is said in it",
      available: (node) =>
        node.attributes.file !== undefined && node.repository?.transcriber !== undefined,
      run: async (node) => {
        await node.build_transcription();
        return node;
      },
    },
  };

  /** What is said in the recording, once transcribed. */
  get transcription(): string {
    return this.#stored?.text ?? "";
  }

  override get full_text(): string {
    return [this.content, this.transcription].filter((text) => text !== "").join("\n\n");
  }

  /** Writes what is said in the recording in `_transcription.md`, cut in paragraphs. */
  async build_transcription(): Promise<string> {
    const { transcriber } = this.attached();
    const { file } = this.attributes;
    const bytes = await this.#read_file();
    if (!file || !bytes)
      throw new MoodError(
        file
          ? `The file “${file}” is not in the folder of “${this.title}”.`
          : `“${this.title}” has no \`file\` to transcribe.`,
      );
    if (!transcriber) throw new AiError(`Transcribing “${this.title}” needs a model.`);
    const text = paragraphs(await transcribe(transcriber, { name: file, bytes }));
    writeDerived(this.attached(), this.#transcription_file, {
      type: "transcription",
      text,
      model: transcriber.model,
      made_from: { [file]: await fingerprint(bytes) },
    });
    return text;
  }

  /** Whether the transcription is the one of the current file. */
  async transcription_status(): Promise<DerivedStatus> {
    const { file } = this.attributes;
    const bytes = await this.#read_file();
    if (!file || !bytes) return "empty";
    return derivedStatus(this.#stored, { [file]: await fingerprint(bytes) });
  }

  get #transcription_file(): string {
    return joinPath(this.path, "_transcription.md");
  }

  get #stored(): DerivedText | null {
    return this.repository && readDerived(this.repository, this.#transcription_file);
  }

  async #read_file(): Promise<Uint8Array | undefined> {
    const { file } = this.attributes;
    return file ? this.attached().readBytes(joinPath(this.path, file)) : undefined;
  }
}

export class Library extends Node {
  static override type = "library";
  static override style: Style = { color: YELLOW, shape: "folder", plural: "Libraries" };
  static override children: NodeClass[] = [Reference];
  static override described_from = "children" as const;
  /** Each reference has its own visibility. */
  static override only_groups = true;
}
