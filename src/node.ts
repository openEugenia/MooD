/**
 * The core classes: a Markdown file is a `Node`, and every node can be discussed. `Discussion` and
 * `Message` are in this file because `Node` creates them and they extend it.
 *
 * The attributes and methods of nodes are in snake_case, like the keys of the frontmatter and the
 * `/` commands of the interface.
 */
import { z } from "zod";
import { askAi, type AiCall, type WritingOptions } from "./ai.ts";
import type { Commands } from "./commands.ts";
import { writeDerived, type DerivedStatus } from "./derived.ts";
import {
  describedNodes,
  describedText,
  descriptionFile,
  descriptionSources,
  descriptionStatus,
  readDescription,
} from "./description.ts";
import { AiError, MoodError } from "./errors.ts";
import { idOf, listReferences, type NodeReference } from "./references.ts";
import type { Repository } from "./repository.ts";
import { answer, citedNotes, linkNotes } from "./search/answer.ts";
import {
  findContradictions,
  findReferences,
  type CompareOptions,
  type Finding,
} from "./search/compare.ts";
import {
  embeddedText,
  embeddingStatus,
  rankByMeaning,
  readEmbedding,
  type StoredEmbedding,
} from "./search/embeddings.ts";
import { searchedNodes, type SearchOptions, type SearchResult } from "./search/search.ts";
import { MarkdownDocument } from "./text/document.ts";
import { internalLinks, type ResolvedLink } from "./text/links.ts";
import { firstParagraph, truncate } from "./text/markdown.ts";
import { basename } from "./text/paths.ts";
import { humanize, slugify, uniqueName } from "./text/slug.ts";
import { timestamp } from "./text/time.ts";
import { ulid } from "./text/ulid.ts";

export type Visibility = "public" | "private";

/**
 * Shape of a card: a plain `card`, a `folder` that holds others, a small `slip`, a `sheet` with
 * square corners, a dashed `part` of something, or the `bubble` of a message.
 */
export type Shape = "card" | "folder" | "slip" | "sheet" | "part" | "bubble";

/**
 * How the interface draws the nodes of a class. A subclass has the color, the shape and the field
 * of its parent class, unless it gives its own.
 */
export interface Style {
  /** Any CSS color. Without one, the interface chooses it. */
  color?: string;
  shape?: Shape;
  /** Name of the class on the cards (by default, its type), and its plural. */
  label?: string;
  plural?: string;
  /** What a message written on the node does, in a few words. */
  field?: string;
}

/** Nodes that a method may read: a node and what it contains, or a whole repository. */
export interface Scope {
  tree(): Node[];
}

/** A class of nodes: `Node` or one of its subclasses. */
export type NodeClass = typeof Node;

/** Attributes that MooD writes itself. */
export type ManagedAttribute =
  "id" | "type" | "type_version" | "created_at" | "modified_at" | "imported_from";

export const MANAGED: ReadonlySet<string> = new Set<ManagedAttribute>([
  "id",
  "type",
  "type_version",
  "created_at",
  "modified_at",
  "imported_from",
]);

/** Where a node was copied from, by `Repository.import()`. */
export const Origin = z.object({
  /** Address of the repository. */
  repo: z.url({ protocol: /^https?$/ }),
  /** Its file in that repository, and the commit that was read. */
  path: z.string(),
  commit: z.string().optional(),
  /** Fingerprint of that file when it was copied. */
  sha: z.string(),
  /** Fingerprint of the copy, which tells whether it was changed here. */
  copy: z.string().optional(),
});
export type Origin = z.infer<typeof Origin>;

/** What a class needs to be told to create one of its nodes. */
export type NewAttributes<C extends NodeClass> = Omit<z.input<C["schema"]>, ManagedAttribute>;

export interface Placement {
  /** Folder that only groups nodes, under the parent: `participants`. */
  folder?: string;
  /**
   * Name of the folder of the node. By default, its class makes it from the title of a new node,
   * and one that moves keeps its own.
   */
  name?: string;
}

/** Where a new node goes: in a new folder, or in one that is already there. */
export type NewPlace =
  | (Placement & { parent?: Node; at?: undefined })
  | {
      /**
       * Folder that has no node yet, and whose nodes are now in this one: `""` for the root of the
       * repository, `authors` for a folder that only groups nodes.
       */
      at: string;
      parent?: undefined;
      folder?: undefined;
      name?: undefined;
    };

export interface NewNodeOptions {
  /** Markdown text. */
  content?: string;
  /** Its identifier, if the app gave it one already. */
  id?: string;
}

export interface AttributeIssue {
  /** Attribute concerned: `["authors", 0]`. */
  attribute: (string | number)[];
  message: string;
}

/** Where a description comes from, when `describe()` did not write it. */
export interface DescriptionOptions {
  /** Whom it is for: with `public`, it is made from public nodes only. */
  audience?: Visibility;
  /** Model that wrote it; none for a text of the user. */
  model?: string;
  /** Keeps this text, even when what the node says or contains changes. */
  locked?: boolean;
}

const DESCRIPTION_LENGTH = 220;

/** Discussions stay grey, so that the content stands out. */
const GREY = "#898781";

/** For the repository only: puts a node at a path. */
export let place: (node: Node, repository: Repository | null, path: string) => void;
/** For the repository only: replaces the text of a node whose links were rewritten. */
export let rewriteBody: (node: Node, body: string) => void;
/** For the repository only: the document of a node. */
export let documentOf: (node: Node) => MarkdownDocument;

export class Node {
  /** Value of the `type` key of the frontmatter. */
  static type = "node";
  /** To increase when the class changes, with a `migrate()` for the existing nodes. */
  static version = 1;
  /** Attributes, in the frontmatter. */
  static schema = z.object({
    /** Never changes, whatever happens to the title and the folder. */
    id: z.string().min(1),
    type: z.string().optional(),
    type_version: z.int().positive().optional(),
    title: z.string().optional(),
    tags: z.array(z.string()).optional(),
    visibility: z.enum(["public", "private"]).optional(),
    created_at: z.iso.datetime({ offset: true }).optional(),
    modified_at: z.iso.datetime({ offset: true }).optional(),
    imported_from: Origin.optional(),
  });
  /** Classes of the nodes it can contain (their subclasses are accepted too). */
  static children: NodeClass[] = [Node];
  /** What the description sums up: the content of the node, or the nodes it contains. */
  static described_from: "content" | "children" = "content";
  /**
   * Attribute that orders the nodes of this class among their siblings. Without it, or for those
   * that do not have this attribute, the order is the one of the folder names.
   */
  static order_by: string | undefined = undefined;
  /** False for nodes that searches leave out, with everything they contain. */
  static searched = true;
  /**
   * True for a node that only groups others, such as a library: they can be public while it is
   * private.
   */
  static only_groups = false;
  /** Attributes that are never published, nor the attached files that they name. */
  static personal: readonly string[] = [];
  /**
   * Attributes that are published when the node is private, so that public nodes can cite it. By
   * default, nothing is.
   */
  static record: readonly string[] = [];
  /**
   * Attributes that say what the user does with the node, not what the node says. When an imported
   * node is updated, they stay as they are, like the attribute that orders it (`order_by`).
   */
  static local: readonly string[] = ["visibility"];
  static style: Style = { shape: "card", field: "Start a discussion" };
  /** Text proposed for a new node, in the interface. */
  static template = "";
  /** Methods offered behind `/`. A subclass inherits those of its parent class, and adds its own. */
  static commands: Commands = {
    discuss: {
      description: "Start a discussion about it",
      text: "message",
      // Otherwise, writing a message is enough.
      available: (node) => node.say !== Node.prototype.say,
      run: (node, { input }) => node.discuss(input),
    },
    search: {
      description: "Search in it",
      text: "what to look for",
      run: async (node, { input, reading }) =>
        (await node.search(input, reading)).map((r) => ({
          node: r.node,
          reason: `Found by ${r.found_by.join(" and ")}`,
        })),
    },
    describe: {
      description: "Write its description",
      available: (node) => node.repository?.ai !== undefined,
      run: async (node) => void (await node.describe()),
    },
    find_references: {
      description: "Find the references that back it",
      choice: "where to look",
      choices: (node) => node.other_branches(),
      run: async (node, { input, reading }) => {
        const found = await node.find_references(input, kindsOf(reading));
        return found.map((f) => ({ node: f.passage, reason: f.reason }));
      },
    },
    find_contradictions: {
      description: "Find what contradicts it",
      choice: "where to look",
      available: (node) => node.repository?.ai !== undefined,
      choices: (node) => node.other_branches(),
      run: async (node, { input, reading }) => {
        const found = await node.find_contradictions(input, kindsOf(reading));
        return found.map((f) => ({ node: f.passage, reason: f.reason }));
      },
    },
    rename: {
      description: "Change its title",
      text: "new title",
      run: (node, { input }) => node.rename(input),
    },
    move: {
      description: "Put it in another node",
      choice: "new parent",
      // A discussion follows the node it is about.
      available: (node) => node.path !== "" && !(node instanceof Discussion),
      choices: (node) => node.possible_parents(),
      run: (node, { input }) => node.move(input),
    },
    remove: {
      description: "Delete it",
      available: (node) => node.path !== "",
      confirm: (node) => {
        const contained = node.tree().length - 1;
        return `Delete “${node.title}”${contained > 0 ? ` and the ${contained} node(s) it contains` : ""}?`;
      },
      run: (node) => {
        const next = node.parent ?? (node instanceof Discussion ? node.about : undefined);
        node.remove({ recursive: true });
        return next;
      },
    },
  };

  static {
    place = (node, repository, path) => {
      node.#repository = repository;
      node.#path = path;
    };
    rewriteBody = (node, body) => {
      node.#document.body = body;
      node.#links = undefined;
    };
    documentOf = (node) => node.#document;
  }

  /** Reads a node alone, outside any repository. */
  static parse<C extends NodeClass>(this: C, markdown: string): InstanceType<C> {
    return new this(MarkdownDocument.parse(markdown)) as InstanceType<C>;
  }

  /** A new node, outside any repository. `Repository.create()` puts one in its place. */
  static make<C extends NodeClass>(
    this: C,
    attributes: NewAttributes<C>,
    options: NewNodeOptions & { now?: Date } = {},
  ): InstanceType<C> {
    const { now = new Date(), id = ulid(now.getTime()), content } = options;
    const data: Record<string, unknown> = {
      id,
      type: this.type,
      ...(this.version > 1 ? { type_version: this.version } : {}),
      ...(attributes as Record<string, unknown>),
      created_at: timestamp(now),
      modified_at: timestamp(now),
    };
    const parsed = this.schema.safeParse(data);
    if (!parsed.success) throw new MoodError(issuesMessage(this, attributeIssues(parsed.error)));
    return new this(MarkdownDocument.create(data, content)) as InstanceType<C>;
  }

  /** True if a node of this class can contain a node of the class `child`. */
  static accepts(child: NodeClass): boolean {
    return this.children.some((c) => child === c || child.prototype instanceof c);
  }

  /** The class, then those it inherits from, up to `Node`. */
  static lineage(): NodeClass[] {
    const parent = Object.getPrototypeOf(this) as NodeClass;
    return [this, ...(this === Node ? [] : parent.lineage())];
  }

  /** Name of the folder of a new node, among names already taken (in lowercase). */
  static folder_name(title: string, taken: ReadonlySet<string>): string {
    return uniqueName(slugify(title), taken);
  }

  /**
   * Brings to the current version what a node written with version `from` of the class holds. A
   * subclass that redefines it calls `super.migrate()` for the changes of its parent.
   */
  static migrate(
    node: { attributes: Record<string, unknown>; content: string },
    _from: number,
  ): { attributes: Record<string, unknown>; content: string } {
    return node;
  }

  /** The attributes, as the class describes them. As written if they are invalid (see `issues`). */
  attributes: z.infer<typeof Node.schema>;
  /** What the class does not accept in the attributes. */
  issues: readonly AttributeIssue[] = [];
  /** The node was written with an earlier version of its class, and migrated when it was read. */
  readonly outdated: boolean = false;

  #document: MarkdownDocument;
  #repository: Repository | null = null;
  #path = "";
  #links: ResolvedLink[] | undefined;

  constructor(document: MarkdownDocument) {
    this.#document = document;
    const { version } = this.class;
    const from = this.written_version;
    if (from < version) {
      const next = this.class.migrate(
        { attributes: structuredClone(document.data), content: document.content },
        from,
      );
      const removed = Object.keys(document.data).filter((key) => !(key in next.attributes));
      document.patch({
        ...Object.fromEntries(removed.map((key) => [key, undefined])),
        ...changedKeys(document.data, next.attributes),
        type_version: version,
      });
      if (next.content !== document.content) document.content = next.content;
      this.outdated = true;
    }
    this.attributes = this.#read();
  }

  #read(): z.infer<typeof Node.schema> {
    const { data } = this.#document;
    const parsed = this.class.schema.safeParse(data);
    this.issues = parsed.success ? [] : attributeIssues(parsed.error);
    return parsed.success ? parsed.data : (data as z.infer<typeof Node.schema>);
  }

  // -------------------------------------------------------------------------
  // What the node is
  // -------------------------------------------------------------------------

  get class(): NodeClass {
    return this.constructor as NodeClass;
  }

  get id(): string {
    return typeof this.attributes.id === "string" ? this.attributes.id : "";
  }

  /** The `type` of its file: the one of its class, unless that class is not installed. */
  get type(): string {
    const { type } = this.#document.data;
    return typeof type === "string" && type !== "" ? type : this.class.type;
  }

  /** Version of the class the node was last written with. */
  get written_version(): number {
    const version = this.#document.data.type_version;
    return typeof version === "number" ? version : 1;
  }

  get title(): string {
    const { title } = this.attributes;
    if (typeof title === "string" && title.trim() !== "") return title;
    return this.#path === "" ? "" : humanize(basename(this.#path));
  }

  /** The Markdown text, after the frontmatter. */
  get content(): string {
    return this.#document.content;
  }

  /** What an AI reads of this node: its content, and what a class derives from elsewhere. */
  get full_text(): string {
    return this.content;
  }

  /** The whole frontmatter, including the keys that the class does not know. */
  get frontmatter(): Readonly<Record<string, unknown>> {
    return this.#document.data;
  }

  /** Problem that prevents the frontmatter from being read, if any. */
  get unreadable(): string | undefined {
    return this.#document.error;
  }

  get tags(): readonly string[] {
    return Array.isArray(this.attributes.tags) ? this.attributes.tags : [];
  }

  /** Its own visibility, or else the one of its parent. Private by default. */
  get visibility(): Visibility {
    const { visibility } = this.attributes;
    if (visibility === "public" || visibility === "private") return visibility;
    return this.parent?.visibility ?? "private";
  }

  /** True if everyone can see it: it is public, and so are the nodes that contain it. */
  get is_public(): boolean {
    return (
      this.visibility === "public" &&
      this.ancestors().every((n) => n.visibility === "public" || n.class.only_groups)
    );
  }

  /** What the node is about, in a few sentences: written by `describe()`, or else its beginning. */
  get description(): string {
    const stored = this.#repository && readDescription(this.#repository, this);
    return stored ? stored.text : truncate(firstParagraph(this.full_text), DESCRIPTION_LENGTH);
  }

  /** Its description for everyone, made from public nodes only; `undefined` if it has none. */
  get public_description(): string | undefined {
    if (this.visibility !== "public") return undefined;
    return (this.#repository && readDescription(this.#repository, this, "public"))?.text;
  }

  // -------------------------------------------------------------------------
  // Where it is
  // -------------------------------------------------------------------------

  /** Repository of the node; `null` for a node read alone or removed. */
  get repository(): Repository | null {
    return this.#repository;
  }

  /** Folder of the node, relative to the repository (empty: its root). */
  get path(): string {
    return this.#path;
  }

  /** The node that contains it. */
  get parent(): Node | null {
    return this.#repository?.parentOf(this) ?? null;
  }

  /** The nodes it contains. Its discussions are apart. */
  get children(): readonly Node[] {
    return this.#repository?.childrenOf(this) ?? [];
  }

  /** The discussions about this node. */
  get discussions(): Discussion[] {
    return this.#repository?.discussions.filter((d) => d.attributes.about === this.id) ?? [];
  }

  /** The nodes that contain it, from the top of the tree. */
  ancestors(): Node[] {
    const { parent } = this;
    return parent ? [...parent.ancestors(), parent] : [];
  }

  /** The node and everything it contains, parents first. */
  tree(): Node[] {
    return [this, ...this.children.flatMap((child) => child.tree())];
  }

  /** What an AI reads by default when a method is called on this node. */
  current_tree(): Node[] {
    return this.tree();
  }

  /** The nodes it can be moved to. */
  possible_parents(): Node[] {
    const own = new Set(this.tree());
    return (this.#repository?.tree() ?? []).filter(
      (n) => n !== this.parent && !own.has(n) && n.class.accepts(this.class),
    );
  }

  /** The nodes that contain others, outside its own tree. */
  other_branches(): Node[] {
    const own = new Set(this.tree());
    return (this.#repository?.tree() ?? []).filter(
      (n) => !own.has(n) && n.children.length > 0 && !(n instanceof Message),
    );
  }

  /** The identifiers of other nodes in its attributes. */
  references(): NodeReference[] {
    return listReferences(this.class.schema, this.#document.data);
  }

  /** The relative links of its text. */
  links(): readonly ResolvedLink[] {
    this.#links ??= internalLinks(this.#document.body, this.#file);
    return this.#links;
  }

  /** The nodes it refers to, in its attributes or its text. */
  get relative_nodes(): Node[] {
    const repository = this.#repository;
    if (!repository) return [];
    const nodes = new Set<Node | undefined>([
      ...this.references().map((r) => repository.get(r.id)),
      ...this.links().map((l) => repository.at(l.path)),
    ]);
    nodes.delete(undefined);
    nodes.delete(this);
    return [...nodes] as Node[];
  }

  /** The nodes that refer to it. */
  backlinks(): Node[] {
    return (this.#repository?.tree() ?? []).filter((n) => n.relative_nodes.includes(this));
  }

  get #file(): string {
    return this.#path === "" ? "index.md" : `${this.#path}/index.md`;
  }

  // -------------------------------------------------------------------------
  // Searching
  // -------------------------------------------------------------------------

  /** Markdown that searches compare with a query: what the node is, then its text. */
  searched_text(): string {
    return [this.title, this.tags.join(", "), this.full_text]
      .filter((text) => text !== "")
      .join("\n\n");
  }

  /**
   * Searches the current tree of this node, or the `scope` that is given, by keywords, by meaning
   * and by reading the tree. The most relevant nodes come first.
   */
  search(query: string, options: SearchOptions = {}): Promise<SearchResult[]> {
    const scope = options.scope ?? { tree: () => this.current_tree() };
    return this.attached().search(query, { ...options, scope });
  }

  /** Vector that stands for the meaning of the node, if `Repository.embed()` computed it. */
  get embedding(): Promise<Float32Array | null> {
    return readEmbedding(this).then((stored) => stored?.vector ?? null);
  }

  /** Text whose meaning the vector holds. */
  embedded_text(): string {
    return embeddedText(this);
  }

  /** The same, with the model that computed it. Only vectors of one model can be compared. */
  read_embedding(): Promise<StoredEmbedding | null> {
    return readEmbedding(this);
  }

  /** Whether the vector is the one of the current text, for a model (the one of the repository). */
  embedding_status(model = this.attached().embedder?.model): Promise<DerivedStatus> {
    return embeddingStatus(this, model);
  }

  /** The nodes of `scope` whose meaning is the closest, apart from its own branch. */
  async close_nodes(scope: Scope, options: { limit?: number } = {}): Promise<Node[]> {
    const own = await readEmbedding(this);
    if (!own) return [];
    const branch = new Set([...this.tree(), ...this.ancestors()]);
    const others = searchedNodes(scope).filter((n) => !branch.has(n));
    return (await rankByMeaning(own.model, own.vector, others)).slice(0, options.limit ?? 10);
  }

  // -------------------------------------------------------------------------
  // Changes: kept in the repository until it is saved
  // -------------------------------------------------------------------------

  /**
   * Changes attributes; `undefined` removes one. Refused if the class does not accept them. A file
   * written by hand without an identifier gets one.
   */
  update(attributes: Partial<Omit<this["attributes"], ManagedAttribute>>): this {
    const managed = Object.keys(attributes).filter((key) => MANAGED.has(key));
    if (managed.length > 0) throw new MoodError(`MooD writes ${managed.join(", ")} itself.`);
    return this.#patch(attributes);
  }

  #patch(changes: Record<string, unknown>): this {
    // A file written by hand gets its identifier the first time MooD changes it.
    const attributes = this.id === "" ? { id: ulid(), ...changes } : changes;
    const parsed = this.class.schema.safeParse({ ...this.#document.data, ...attributes });
    if (!parsed.success) {
      // Problems that were already there do not prevent another attribute from being fixed.
      const known = new Set(this.issues.map((i) => i.attribute.join(".")));
      const broken = attributeIssues(parsed.error).filter(
        (i) => String(i.attribute[0]) in attributes || !known.has(i.attribute.join(".")),
      );
      if (broken.length > 0) throw new MoodError(issuesMessage(this.class, broken));
    }
    this.#document.patch({ ...attributes, modified_at: this.#now() });
    this.attributes = this.#read();
    this.#repository?.record(this);
    return this;
  }

  /** Replaces the text. */
  write(content: string): this {
    this.#document.content = content;
    this.#links = undefined;
    return this.#patch({});
  }

  /** Changes the title, and the folder with it. The links to the node follow. */
  rename(title: string): this {
    this.#patch({ title });
    if (this.#path !== "") this.#repository?.rename(this);
    return this;
  }

  /** Puts the node, and all it contains, in another one. The links to them follow. */
  move(parent: Node, placement: Placement = {}): this {
    this.attached().move(this, parent, placement);
    return this;
  }

  /**
   * Deletes the node. The links to it become text; the attributes that refer to it are left as
   * they are, and `validate()` reports them.
   */
  remove(options: { recursive?: boolean } = {}): void {
    const contained = this.tree().length - 1;
    if (contained > 0 && !options.recursive) {
      throw new MoodError(
        `“${this.title}” contains ${contained} node(s): pass { recursive: true } to delete them too.`,
      );
    }
    this.attached().remove(this);
  }

  /** Creates a node inside this one. */
  add<C extends NodeClass>(
    type: C,
    attributes: NewAttributes<C>,
    options: Placement & NewNodeOptions = {},
  ): InstanceType<C> {
    return this.attached().create(type, attributes, { ...options, parent: this });
  }

  /**
   * What writing a message on this node does, in the interface: the most natural thing for its
   * class. By default, a discussion starts. Returns the node to show.
   */
  say(message: string): Node | Promise<Node> {
    return this.discuss(message);
  }

  /** Starts a discussion about this node, and returns its first message. */
  discuss(message: string, options: { title?: string; author?: Role } = {}): Message {
    const repository = this.attached();
    if (this.id === "") this.#patch({}); // written by hand: it gets the identifier it needs
    const title = options.title ?? truncate(firstParagraph(message) || message, 60);
    const discussion = repository.create(
      Discussion,
      { title, about: this.id },
      { folder: repository.discussionsFolder },
    );
    return discussion.add(Message, { author: options.author ?? "user" }, { content: message });
  }

  /** The file, as it is written in the repository. */
  toString(): string {
    return this.#document.toString();
  }

  /** The repository of the node, for a method that needs one. */
  protected attached(): Repository {
    if (!this.#repository) throw new MoodError("This node is not in a repository.");
    return this.#repository;
  }

  #now(): string {
    return timestamp(this.#repository?.now() ?? new Date());
  }

  // -------------------------------------------------------------------------
  // Rules
  // -------------------------------------------------------------------------

  /**
   * Rules of the class that attributes cannot express: one sentence for each rule that this node
   * breaks. A subclass adds its own to `super.rules()`.
   */
  rules(): string[] {
    return [];
  }

  // -------------------------------------------------------------------------
  // Requests to an AI
  // -------------------------------------------------------------------------

  /** Asks the model chosen by the user, or the fallback if there is none. */
  ai<T extends z.ZodType>(call: AiCall<T>): Promise<z.output<T>> {
    return askAi(this.#repository?.ai, call);
  }

  /** Proposes a title for the content. */
  infer_title(): Promise<string> {
    return this.ai({
      prompt: `Give a title of at most ten words to this text, in the language of the text.\n\n<text>\n${this.full_text}\n</text>`,
      output: z.string().trim().min(1).max(120),
      fallback: () => truncate(firstParagraph(this.full_text), 80) || this.title,
    });
  }

  /**
   * Sums up the node: its content, or what it contains if its class says so. For a `public`
   * audience, the model only reads public nodes.
   */
  infer_description(audience: Visibility = "private"): Promise<string> {
    const children = describedNodes(this, audience);
    const about = (c: Node): string =>
      audience === "private" || c.class.described_from === "content"
        ? c.description
        : (c.public_description ?? truncate(firstParagraph(c.full_text), DESCRIPTION_LENGTH));
    const contained = children.map((c) => `- ${c.title}: ${about(c)}`).join("\n");
    return this.ai({
      prompt: [
        `Describe “${this.title}” in at most three sentences, in the language of the text. Only say what is written below.`,
        `<text>\n${this.full_text}\n</text>`,
        ...(contained ? [`<contains>\n${contained}\n</contains>`] : []),
      ].join("\n\n"),
      output: z.string().trim().min(1).max(1200),
      fallback: () =>
        truncate(firstParagraph(this.full_text), DESCRIPTION_LENGTH) ||
        children.map((c) => c.title).join(", "),
    });
  }

  /**
   * Proposes the node of `scope` that should contain this one, or `null`. The scope is required:
   * the place of a node is found outside the tree of that node.
   */
  async infer_category(scope: Scope): Promise<Node | null> {
    const own = new Set(this.tree());
    const candidates = scope
      .tree()
      .filter((n) => n.id !== "" && !own.has(n) && n.class.accepts(this.class));
    const [first, ...others] = candidates.map((n) => n.id);
    if (first === undefined) return null;
    const list = candidates
      .map((n) => {
        const place = [...n.ancestors(), n].map((a) => a.title).join(" › ");
        return `- ${n.id}: ${place}: ${n.description}`;
      })
      .join("\n");
    const id = await this.ai({
      prompt: [
        "Choose the most precise place for this text, and answer with its identifier. Answer null if none is suitable.",
        `<text>\n# ${this.title}\n\n${this.full_text}\n</text>`,
        `<places>\n${list}\n</places>`,
      ].join("\n\n"),
      output: z.enum([first, ...others]).nullable(),
      fallback: () => null,
    });
    return candidates.find((n) => n.id === id) ?? null;
  }

  // -------------------------------------------------------------------------
  // Derived description
  // -------------------------------------------------------------------------

  /**
   * Proposes the references of `scope` that back what this node says. Without a model, those that
   * share the most with it.
   */
  find_references(scope: Scope, options: CompareOptions = {}): Promise<Finding[]> {
    return findReferences(this.attached(), this, scope, options);
  }

  /** Finds the nodes of `scope` that contradict this one. */
  find_contradictions(scope: Scope, options: CompareOptions = {}): Promise<Finding[]> {
    return findContradictions(this.attached(), this, scope, options);
  }

  /**
   * Writes the description of the node beside it, with what tells later whether it is up to date.
   * Without a model, the description is returned but not kept. A public node can have another one
   * for a `public` audience, made from public nodes only.
   */
  async describe(audience: Visibility = "private"): Promise<string> {
    const repository = this.attached();
    this.#check_audience(audience);
    // Before the request: a change made while the model answers has to make the result stale.
    const made_from = await descriptionSources(repository, this, audience);
    const text = await this.infer_description(audience);
    const model = repository.ai?.model;
    if (model)
      writeDerived(repository, descriptionFile(this, audience), {
        type: "summary",
        text,
        model,
        made_from,
      });
    return text;
  }

  /** Keeps a description that the user, or a program, wrote for the node as it is now. */
  async write_description(text: string, options: DescriptionOptions = {}): Promise<void> {
    const { audience = "private", model, locked = false } = options;
    const repository = this.attached();
    this.#check_audience(audience);
    if (text.trim() === "") throw new MoodError("A description cannot be empty.");
    const made_from = await descriptionSources(repository, this, audience);
    const file = descriptionFile(this, audience);
    writeDerived(repository, file, { type: "summary", text, model, locked, made_from });
  }

  #check_audience(audience: Visibility): void {
    if (audience === "public" && this.visibility !== "public")
      throw new MoodError(`“${this.title}” is private: it has no public description.`);
  }

  /** Whether the stored description is up to date. */
  description_status(audience: Visibility = "private"): Promise<DerivedStatus> {
    return descriptionStatus(this.attached(), this, audience);
  }

  /**
   * Who wrote the description: the user, or the AI. Nothing when it is only the beginning of the
   * text.
   */
  get description_author(): Role | undefined {
    const stored = this.repository && readDescription(this.repository, this);
    if (!stored) return undefined;
    return stored.model ? "ai" : "user";
  }

  /** Text that a description is made from: when it changes, the description is stale. */
  described_text(): string {
    return describedText(this);
  }
}

/** The searches chosen by the user, for a method that is given its scope. */
const kindsOf = ({ kinds }: SearchOptions): CompareOptions => (kinds ? { kinds } : {});

export type Role = "user" | "ai";

/** A reply in a discussion. It contains the messages that answer it: a discussion can branch. */
export class Message extends Node {
  static override type = "message";
  static override children: NodeClass[] = [Message];
  static override style: Style = { color: GREY, shape: "bubble", field: "Reply" };
  static override commands: Commands<Message> = {
    answer: {
      description: "Ask the AI for an answer",
      available: (node) => node.author === "user" && node.repository?.ai !== undefined,
      writes: true,
      run: (node, { reading, signal, show }) => node.answer({ ...reading, signal, onText: show }),
    },
  };
  static override schema = Node.schema.extend({
    author: z.enum(["user", "ai"]),
    /** The nodes that an answer of the AI relies on. */
    based_on: z.array(idOf(Node)).optional(),
  });
  declare attributes: z.infer<typeof Message.schema>;

  /** A number: each reply adds a level, and some systems limit the length of paths. */
  static override folder_name(_title: string, taken: ReadonlySet<string>): string {
    const numbers = [...taken].filter((name) => /^\d+$/.test(name)).map(Number);
    return String(Math.max(0, ...numbers) + 1);
  }

  /** Its title, or else its beginning. */
  override get title(): string {
    return this.attributes.title || truncate(firstParagraph(this.content), 60) || super.title;
  }

  get author(): Role {
    return this.attributes.author;
  }

  get replies(): Message[] {
    return this.children.filter((n) => n instanceof Message);
  }

  get discussion(): Discussion | undefined {
    return this.ancestors().find((n) => n instanceof Discussion);
  }

  /** The messages that lead to this one, included. */
  thread(): Message[] {
    return [...this.ancestors(), this].filter((n) => n instanceof Message);
  }

  override say(message: string): Message {
    return this.reply(message);
  }

  /** Adds an answer to this message. Several answers make as many branches. */
  reply(message: string, options: { author?: Role; based_on?: readonly Node[] } = {}): Message {
    const { author = "user", based_on = [] } = options;
    return this.add(
      Message,
      { author, ...(based_on.length > 0 ? { based_on: based_on.map((n) => n.id) } : {}) },
      { content: message },
    );
  }

  /** The tree of the node being discussed, and the messages that lead to this one. */
  override current_tree(): Node[] {
    return [...(this.discussion?.about?.tree() ?? []), ...this.thread()];
  }

  /**
   * Adds the answer of the AI to this message. It is based on the node being discussed and on what
   * a search finds in its tree, or in the `scope` that is given. The nodes it relies on are linked
   * in the text, and listed in `based_on`.
   */
  async answer(options: SearchOptions & WritingOptions = {}): Promise<Message> {
    const { ai = this.attached().ai } = options;
    if (!ai) throw new AiError("Answering a message needs a model.");
    const { onText: _, ...searching } = options;
    const { discussion } = this;
    const about = discussion?.about;
    const thread = this.thread();
    // The model reads this discussion anyway: it cannot be its own source.
    const own = new Set<Node>(discussion?.tree());
    const scope = options.scope ?? { tree: () => about?.tree() ?? [] };
    // "And its cycle?" only makes sense with the question before it.
    const questions = thread.filter((m) => m.author === "user").slice(-2);
    const results = await this.search(questions.map((m) => m.content).join("\n\n"), {
      ...searching,
      scope: { tree: () => scope.tree().filter((n) => !own.has(n)) },
    });
    const notes = new Set([...(about ? [about] : []), ...results.map((r) => r.node)]);
    const said = await answer(
      ai,
      thread.map((m) => ({ author: m.author, text: m.content })),
      [...notes],
      options,
    );
    options.signal?.throwIfAborted();
    const reply = this.reply(said.text, { author: "ai", based_on: citedNotes(said) });
    return reply.write(linkNotes(said, reply.path));
  }

  /** (Without a title of its own, its title is the beginning of its text.) */
  override searched_text(): string {
    return this.attributes.title ? super.searched_text() : this.full_text;
  }

  override rules(): string[] {
    return this.parent instanceof Message || this.parent instanceof Discussion
      ? super.rules()
      : [...super.rules(), "A message belongs to a discussion or to the message it answers."];
  }
}

/** A tree of messages about a node. */
export class Discussion extends Node {
  static override type = "discussion";
  static override children: NodeClass[] = [Message];
  static override style: Style = { color: GREY, shape: "bubble", field: "Reply" };
  static override schema = Node.schema.extend({
    about: idOf(Node),
  });
  declare attributes: z.infer<typeof Discussion.schema>;

  /** The node being discussed. */
  get about(): Node | undefined {
    return this.repository?.get(this.attributes.about);
  }

  /** Private unless it says otherwise, even about a public node. */
  override get visibility(): Visibility {
    return this.attributes.visibility === "public" ? "public" : "private";
  }

  /** Its description, or else the beginning of its first message. */
  override get description(): string {
    return super.description || (this.messages[0]?.description ?? "");
  }

  /** The messages that start it. Each one contains its replies. */
  get messages(): Message[] {
    return this.children.filter((n) => n instanceof Message);
  }

  /** Replies to the latest message. */
  override say(message: string): Message {
    const messages = this.tree().filter((n) => n instanceof Message);
    const written = (m: Message): string => m.attributes.created_at ?? "";
    const latest = messages.reduce<Message | undefined>(
      (a, b) => (a && written(a) > written(b) ? a : b),
      undefined,
    );
    return latest?.reply(message) ?? this.add(Message, { author: "user" }, { content: message });
  }

  override current_tree(): Node[] {
    return this.about?.tree() ?? [];
  }
}

export function attributeIssues(error: z.ZodError): AttributeIssue[] {
  return error.issues.map((issue) => ({
    attribute: issue.path.map((key) => (typeof key === "number" ? key : String(key))),
    message: issue.message,
  }));
}

export function issuesMessage(type: NodeClass, issues: readonly AttributeIssue[]): string {
  const list = issues.map((i) => `${i.attribute.join(".") || "attributes"}: ${i.message}`);
  return `Invalid ${type.type}: ${list.join("; ")}`;
}

function changedKeys(
  before: Readonly<Record<string, unknown>>,
  after: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(after).filter(
      ([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key]),
    ),
  );
}
