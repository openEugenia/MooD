/**
 * A Markdown file with a YAML frontmatter. Only what changes is written again: the comments, the
 * order of the keys and the rest of the text stay as the author wrote them.
 */
import { Document, isCollection, isMap, isNode, isScalar, isSeq, parseDocument } from "yaml";
import { MoodError } from "../errors.ts";

const FRONTMATTER_RE = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;

const YAML_OPTIONS = { lineWidth: 0, minContentWidth: 0, flowCollectionPadding: false } as const;

export class MarkdownDocument {
  #error: string | undefined;
  #yaml: Document;
  /** Text of the frontmatter, with its `---` lines (empty: no frontmatter). */
  #head: string;
  #body: string;
  #data: Record<string, unknown> | undefined;

  private constructor(yaml: Document, head: string, body: string, error?: string) {
    this.#yaml = yaml;
    this.#head = head;
    this.#body = body;
    this.#error = error;
  }

  static parse(text: string): MarkdownDocument {
    const source = text.replace(/^\uFEFF/, "");
    const match = FRONTMATTER_RE.exec(source);
    if (!match) return new MarkdownDocument(new Document({}), "", source, "No YAML frontmatter.");
    const head = match[0];
    const body = source.slice(head.length);
    const yaml = parseDocument(match[1] ?? "");
    const failure = yaml.errors[0];
    if (failure) {
      const reason = failure.message.split("\n")[0];
      return new MarkdownDocument(
        new Document({}),
        head,
        body,
        `Invalid YAML frontmatter: ${reason}`,
      );
    }
    if (yaml.contents === null) return new MarkdownDocument(new Document({}), head, body);
    if (!isMap(yaml.contents)) {
      const error = "The frontmatter must be a YAML mapping.";
      return new MarkdownDocument(new Document({}), head, body, error);
    }
    return new MarkdownDocument(yaml, head, body);
  }

  static create(attributes: Record<string, unknown>, content = ""): MarkdownDocument {
    const document = new MarkdownDocument(new Document({}), "", "");
    document.patch(attributes);
    document.content = content;
    return document;
  }

  /** Problem of the frontmatter, if any. An invalid one can be read, not modified. */
  get error(): string | undefined {
    return this.#error;
  }

  /** The frontmatter, including the keys that no class describes. */
  get data(): Readonly<Record<string, unknown>> {
    this.#data ??= (this.#yaml.toJS() ?? {}) as Record<string, unknown>;
    return this.#data;
  }

  /** Sets keys of the frontmatter; `undefined` removes one. The others are not touched. */
  patch(attributes: Record<string, unknown>): void {
    if (this.#error !== undefined && this.#head !== "") throw new MoodError(this.#error);
    this.#error = undefined;
    for (const [key, value] of Object.entries(attributes)) {
      if (value === undefined || value === null) {
        this.#yaml.delete(key);
        continue;
      }
      const before = this.#yaml.get(key, true);
      const node = this.#yaml.createNode(value);
      if (isNode(before)) {
        node.comment = before.comment;
        node.commentBefore = before.commentBefore;
      }
      // Short lists on one line (`tags: [a, b]`), unless the author wrote them otherwise.
      if (isSeq(node) && node.items.every((item) => isScalar(item)))
        node.flow = isCollection(before) ? before.flow === true : true;
      this.#yaml.set(key, node);
    }
    this.#data = undefined;
    const yaml = Object.keys(this.data).length === 0 ? "" : this.#yaml.toString(YAML_OPTIONS);
    if (this.#head === "" && this.#body !== "" && !/^\r?\n/.test(this.#body))
      this.#body = `\n${this.#body}`;
    this.#head = `---\n${yaml}---\n`;
  }

  /** Everything after the frontmatter, exactly as written. */
  get body(): string {
    return this.#body;
  }

  set body(text: string) {
    this.#body = text;
  }

  /** The body, without the blank lines around it. */
  get content(): string {
    return this.#body.replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd();
  }

  set content(markdown: string) {
    const clean = markdown.replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd();
    this.#body = clean === "" ? "" : `\n${clean}\n`;
  }

  toString(): string {
    return this.#head + this.#body;
  }
}
