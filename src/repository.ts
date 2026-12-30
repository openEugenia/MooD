/**
 * A repository: the tree of nodes made by the folders of a `FileStore`. Changes stay in memory
 * until `save()`, which writes only what differs.
 */
import type { AiProvider, Embedder, Transcriber } from "./ai.ts";
import { installClasses } from "./classes.ts";
import { AiError, ConflictError, MoodError } from "./errors.ts";
import {
  attributeIssues,
  Discussion,
  documentOf,
  issuesMessage,
  Node,
  place,
  rewriteBody,
  type NewAttributes,
  type NodeClass,
  type Placement,
  type Scope,
} from "./node.ts";
import { embedNodes, type EmbedOptions } from "./search/embeddings.ts";
import { search, searchedNodes, type SearchOptions, type SearchResult } from "./search/search.ts";
import type { FileChange, FileStore } from "./store.ts";
import { MarkdownDocument } from "./text/document.ts";
import {
  directoryMapper,
  encodeLinkPath,
  rewriteLinksForMove,
  unlinkTargets,
} from "./text/links.ts";
import {
  basename,
  DERIVED_FOLDER,
  dirname,
  isReservedName,
  isUnder,
  joinPath,
  rebase,
} from "./text/paths.ts";
import { slugify } from "./text/slug.ts";
import { timestamp } from "./text/time.ts";
import { ulid } from "./text/ulid.ts";
import { validateRepository, type Problem } from "./validate.ts";

export interface RepositoryOptions {
  /**
   * The user's own classes. The core and shared classes are always there; a class given here
   * replaces the one of the same type.
   */
  classes?: readonly NodeClass[];
  /** Model chosen by the user. Without it, the fallbacks answer. */
  ai?: AiProvider;
  /** Model that computes embeddings, to search by meaning. */
  embedder?: Embedder;
  /** Model that transcribes recordings, chosen by the user too. */
  transcriber?: Transcriber;
  /** Clock, for tests. */
  now?: () => Date;
}

/** Text of a Markdown file, or place in the store of a file of another kind. */
type Entry = { text: string } | { origin: string };

interface Structure {
  parents: Map<Node, Node | null>;
  children: Map<Node, Node[]>;
  byId: Map<string, Node>;
  /** Every node, in the order of the folders. */
  all: Node[];
}

const INDEX = "index.md";
/** `2` comes before `10`. */
const natural = new Intl.Collator("en", { numeric: true });

const isMarkdown = (path: string): boolean => path.toLowerCase().endsWith(".md");

export class Repository implements Scope {
  /** Folder of the discussions. */
  readonly discussionsFolder = "discussions";
  /** Installed classes, by type. */
  readonly classes: ReadonlyMap<string, NodeClass>;
  readonly ai: AiProvider | undefined;
  readonly embedder: Embedder | undefined;
  readonly transcriber: Transcriber | undefined;
  readonly now: () => Date;

  readonly #store: FileStore;
  /** The files as they are in the store: their text, or `null` for those that are not read. */
  #saved = new Map<string, string | null>();
  #files = new Map<string, Entry>();
  /** The nodes by folder. */
  #nodes = new Map<string, Node>();
  #structure: Structure | undefined;
  #revision = 0;
  readonly #listeners = new Set<() => void>();
  #notified = true;
  /** The last `save()`: two of them never write at the same time. */
  #saving: Promise<unknown> = Promise.resolve();

  private constructor(store: FileStore, options: RepositoryOptions) {
    this.#store = store;
    this.classes = installClasses(options.classes ?? []);
    this.ai = options.ai;
    this.embedder = options.embedder;
    this.transcriber = options.transcriber;
    this.now = options.now ?? (() => new Date());
  }

  static async open(store: FileStore, options: RepositoryOptions = {}): Promise<Repository> {
    const repository = new Repository(store, options);
    await repository.#load();
    return repository;
  }

  async #load(): Promise<void> {
    const paths = await this.#store.list();
    const batch = 64;
    for (let i = 0; i < paths.length; i += batch) {
      const texts = await Promise.all(
        paths
          .slice(i, i + batch)
          .map(
            async (path) => [path, isMarkdown(path) ? await this.#store.read(path) : null] as const,
          ),
      );
      for (const [path, text] of texts) {
        this.#saved.set(path, text);
        this.#files.set(path, text === null ? { origin: path } : { text });
        if (text !== null && isNodeFile(path)) this.#addNode(path, MarkdownDocument.parse(text));
      }
    }
  }

  #addNode(file: string, document: MarkdownDocument): Node {
    const { type } = document.data;
    // A node whose class is not installed is read as a `Node`.
    const Class = (typeof type === "string" ? this.classes.get(type) : undefined) ?? Node;
    const node = new Class(document);
    place(node, this, dirname(file));
    this.#nodes.set(node.path, node);
    this.#structure = undefined;
    return node;
  }

  // -------------------------------------------------------------------------
  // Following the changes
  // -------------------------------------------------------------------------

  /** Increases with each change, to know whether what was computed from the nodes still holds. */
  get revision(): number {
    return this.#revision;
  }

  /** Calls `listener` after changes, once for those made together. Returns how to stop. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  #changed(): void {
    this.#revision++;
    if (!this.#notified) return;
    this.#notified = false;
    queueMicrotask(() => {
      this.#notified = true;
      for (const listener of [...this.#listeners]) listener();
    });
  }

  // -------------------------------------------------------------------------
  // Reading
  // -------------------------------------------------------------------------

  get #tree(): Structure {
    if (this.#structure) return this.#structure;
    const all = [...this.#nodes.values()].sort((a, b) => comparePaths(a.path, b.path));
    const parents = new Map<Node, Node | null>();
    const children = new Map<Node, Node[]>();
    const byId = new Map<string, Node>();
    for (const node of all) {
      if (node.id !== "" && !byId.has(node.id)) byId.set(node.id, node);
      const parent = node instanceof Discussion ? null : this.#container(node.path);
      parents.set(node, parent);
      if (!parent) continue;
      const siblings = children.get(parent);
      if (siblings) siblings.push(node);
      else children.set(parent, [node]);
    }
    for (const siblings of children.values())
      if (siblings.some((n) => n.class.order_by)) siblings.sort(compareOrders);
    this.#structure = { parents, children, byId, all };
    return this.#structure;
  }

  /** The node of the nearest folder above `path`. */
  #container(path: string): Node | null {
    for (let dir = path; dir !== "";) {
      dir = dirname(dir);
      const node = this.#nodes.get(dir);
      if (node) return node;
    }
    return null;
  }

  /** Every node of the repository, discussions included. */
  tree(): Node[] {
    return [...this.#tree.all];
  }

  /** The nodes that no other contains, without the discussions. */
  get roots(): Node[] {
    return this.#tree.all.filter((n) => !(n instanceof Discussion) && !this.parentOf(n));
  }

  get discussions(): Discussion[] {
    return this.#tree.all.filter((n) => n instanceof Discussion);
  }

  /** The nodes of a class and of its subclasses. */
  find<C extends NodeClass>(type: C): InstanceType<C>[] {
    return this.#tree.all.filter((n) => n instanceof type) as InstanceType<C>[];
  }

  /** The node with this identifier. */
  get(id: string): Node | undefined {
    return this.#tree.byId.get(id);
  }

  /** The node at this path: its folder, or its `index.md`. */
  at(path: string): Node | undefined {
    return this.#nodes.get(basename(path) === INDEX ? dirname(path) : path);
  }

  parentOf(node: Node): Node | null {
    return this.#tree.parents.get(node) ?? null;
  }

  childrenOf(node: Node): readonly Node[] {
    return this.#tree.children.get(node) ?? [];
  }

  /** Every file and folder. */
  paths(): Set<string> {
    const paths = new Set([""]);
    for (const file of this.#files.keys())
      for (let path = file; !paths.has(path); path = dirname(path)) paths.add(path);
    return paths;
  }

  /** Text of a Markdown file, with the changes that are not saved. */
  read(path: string): string | undefined {
    const entry = this.#files.get(path);
    return entry && "text" in entry ? entry.text : undefined;
  }

  /** Content of a file of any kind, or `undefined` if there is none at this path. */
  async readBytes(path: string): Promise<Uint8Array | undefined> {
    const entry = this.#files.get(path);
    if (!entry) return undefined;
    return "text" in entry
      ? new TextEncoder().encode(entry.text)
      : this.#store.readBytes(entry.origin);
  }

  /** Checks every node: attributes, places, references, links and rules. */
  validate(): Problem[] {
    return validateRepository(this);
  }

  /** Nodes whose description is to write again, the deepest first. */
  async staleDescriptions(): Promise<Node[]> {
    const stale: Node[] = [];
    for (const node of this.#tree.all) {
      const status = await node.description_status();
      const missing = status === "missing" && node.class.described_from === "children";
      if (status === "stale" || missing) stale.push(node);
    }
    const depth = (n: Node): number => (n.path === "" ? 0 : n.path.split("/").length);
    return stale.sort((a, b) => depth(b) - depth(a));
  }

  // -------------------------------------------------------------------------
  // Searching
  // -------------------------------------------------------------------------

  /** Searches the whole repository, or the `scope` that is given. */
  search(query: string, options: SearchOptions = {}): Promise<SearchResult[]> {
    return search(this, query, { ...options, scope: options.scope ?? this });
  }

  /**
   * Computes the embeddings that are missing or stale, to search by meaning, and returns their
   * number. Those already computed are kept if a request fails.
   */
  async embed(options: EmbedOptions & { scope?: Scope } = {}): Promise<number> {
    if (!this.embedder) throw new AiError("Computing embeddings needs a model.");
    return embedNodes(this, this.embedder, searchedNodes(options.scope ?? this), options);
  }

  // -------------------------------------------------------------------------
  // Changing
  // -------------------------------------------------------------------------

  /** Creates a node that no other contains, in `folder` or at the root of the repository. */
  add<C extends NodeClass>(
    type: C,
    attributes: NewAttributes<C>,
    options: Placement & { content?: string } = {},
  ): InstanceType<C> {
    return this.create(type, attributes, options);
  }

  /** Creates a node, in `parent` if it is given. */
  create<C extends NodeClass>(
    type: C,
    attributes: NewAttributes<C>,
    options: Placement & { content?: string; parent?: Node } = {},
  ): InstanceType<C> {
    if (this.classes.get(type.type) !== type)
      throw new MoodError(`The class “${type.type}” is not installed in this repository.`);
    const parent = options.parent ?? null;
    if (parent && !parent.class.accepts(type))
      throw new MoodError(`A node of type “${parent.type}” cannot contain a “${type.type}”.`);
    const now = timestamp(this.now());
    const data: Record<string, unknown> = {
      id: ulid(this.now().getTime()),
      type: type.type,
      ...(type.version > 1 ? { type_version: type.version } : {}),
      ...(attributes as Record<string, unknown>),
      created_at: now,
      modified_at: now,
    };
    const parsed = type.schema.safeParse(data);
    if (!parsed.success) throw new MoodError(issuesMessage(type, attributeIssues(parsed.error)));
    const dir = this.#destination(parent, options.folder);
    const title = typeof data.title === "string" ? data.title : type.type;
    const path = joinPath(dir, type.folder_name(title, this.#taken(dir)));
    const file = joinPath(path, INDEX);
    const node = this.#addNode(file, MarkdownDocument.create(data, options.content));
    this.record(node);
    return node as InstanceType<C>;
  }

  /** Puts a node, and all it contains, in another one. */
  move(node: Node, parent: Node, placement: Placement = {}): void {
    if (node instanceof Discussion)
      throw new MoodError("A discussion follows the node it is about: change `about` instead.");
    if (parent.repository !== this)
      throw new MoodError("The new parent is not in this repository.");
    if (node.path === "")
      throw new MoodError("The node at the root of the repository cannot move.");
    if (isUnder(node.path, parent.path))
      throw new MoodError("A node cannot be moved into itself or into a node it contains.");
    if (!parent.class.accepts(node.class))
      throw new MoodError(`A node of type “${parent.type}” cannot contain a “${node.type}”.`);
    const dir = this.#destination(parent, placement.folder);
    if (dir === dirname(node.path)) return;
    const taken = this.#taken(dir);
    const name = basename(node.path);
    const free = !taken.has(name.toLowerCase());
    this.#relocate(node, joinPath(dir, free ? name : node.class.folder_name(node.title, taken)));
  }

  /** Gives a node the folder name of its title. */
  rename(node: Node): void {
    const dir = dirname(node.path);
    const current = basename(node.path);
    const taken = this.#taken(dir);
    taken.delete(current.toLowerCase());
    const next = node.class.folder_name(node.title, taken);
    // The number that tells two nodes with the same title apart is kept.
    if (next !== current && !isNumbered(current, slugify(node.title)))
      this.#relocate(node, joinPath(dir, next));
  }

  /** Deletes a node and all it contains; the links to them become text. */
  remove(node: Node): void {
    if (node.path === "")
      throw new MoodError("The node at the root of the repository cannot be deleted.");
    const removed = [...this.#nodes.values()].filter((n) => isUnder(node.path, n.path));
    for (const path of [...this.#files.keys()])
      if (isUnder(node.path, path)) this.#files.delete(path);
    for (const n of removed) {
      this.#nodes.delete(n.path);
      place(n, null, n.path);
    }
    this.#structure = undefined;
    this.#rewriteLinks(node.path, (text, path) =>
      unlinkTargets(text, path, (target) => isUnder(node.path, target)),
    );
    this.#changed();
  }

  /** Writes a text file that is not a node, such as a derived attribute; `null` deletes it. */
  write(path: string, text: string | null): void {
    if (isNodeFile(path)) throw new MoodError("A node is changed with its own methods.");
    if (text === null) this.#files.delete(path);
    else this.#files.set(path, { text });
    this.#changed();
  }

  /** Keeps the current state of a node, to be saved. */
  record(node: Node): void {
    this.#files.set(joinPath(node.path, INDEX), { text: node.toString() });
    // An identifier or an order that changes moves the node among the others.
    if (this.#structure?.byId.get(node.id) !== node || node.class.order_by)
      this.#structure = undefined;
    this.#changed();
  }

  /** Keeps the nodes written with an earlier version of their class, now up to date. */
  migrate(): Node[] {
    const outdated = this.#tree.all.filter((n) => n.outdated);
    for (const node of outdated) this.record(node);
    return outdated;
  }

  /** Folder where a node is put: the one of its parent, or a folder that only groups nodes. */
  #destination(parent: Node | null, folder = ""): string {
    const names = folder.split("/").filter((name) => name !== "");
    if (names.some((n) => isReservedName(n) && n !== DERIVED_FOLDER) || folder.includes("\\"))
      throw new MoodError(`“${folder}” cannot be used as a folder of nodes.`);
    const dir = joinPath(parent?.path ?? "", ...names);
    const container = this.#nodes.get(dir) ?? this.#container(dir);
    if (parent && container !== parent)
      throw new MoodError(`“${folder}” is a node: add to that node instead.`);
    return dir;
  }

  /** Names used in a folder, in lowercase: some systems do not tell `Lilith` from `lilith`. */
  #taken(dir: string): Set<string> {
    const names = new Set<string>();
    for (const path of this.#files.keys()) {
      if (path === dir || !isUnder(dir, path)) continue;
      const rest = dir === "" ? path : path.slice(dir.length + 1);
      names.add(rest.split("/")[0]!.toLowerCase());
    }
    return names;
  }

  #relocate(node: Node, to: string): void {
    const from = node.path;
    const map = directoryMapper(from, to);
    // The links first, while every file is still at its place.
    const files = new Map<string, Entry>();
    for (const [path, entry] of this.#files) {
      const next = map(path) ?? path;
      if (
        !("text" in entry) ||
        !isMarkdown(path) ||
        (next === path && !mentions(entry.text, from))
      ) {
        files.set(next, entry);
        continue;
      }
      const rewrite = (text: string): string => rewriteLinksForMove(text, path, next, map);
      files.set(next, { text: this.#rewrite(path, entry.text, rewrite) });
    }
    this.#files = files;
    const nodes = [...this.#nodes.values()];
    this.#nodes.clear();
    for (const n of nodes) {
      place(n, this, rebase(n.path, from, to));
      this.#nodes.set(n.path, n);
    }
    this.#structure = undefined;
    this.#changed();
  }

  /** Rewrites the links of the files that mention a folder. */
  #rewriteLinks(folder: string, rewrite: (text: string, path: string) => string): void {
    for (const [path, entry] of this.#files) {
      if (!("text" in entry) || !isMarkdown(path) || !mentions(entry.text, folder)) continue;
      const text = this.#rewrite(path, entry.text, (t) => rewrite(t, path));
      if (text !== entry.text) this.#files.set(path, { text });
    }
  }

  /** Rewrites a file; for a node, only its text, never its frontmatter. */
  #rewrite(path: string, text: string, rewrite: (text: string) => string): string {
    const node = isNodeFile(path) ? this.#nodes.get(dirname(path)) : undefined;
    if (!node) return rewrite(text);
    const { body } = documentOf(node);
    const next = rewrite(body);
    // (Also when the text is the same: the paths its links lead to are computed again.)
    rewriteBody(node, next);
    return next === body ? text : node.toString();
  }

  // -------------------------------------------------------------------------
  // Saving
  // -------------------------------------------------------------------------

  /** What `save()` will do. */
  get changes(): FileChange[] {
    return this.#changesOf(this.#files);
  }

  #changesOf(files: ReadonlyMap<string, Entry>): FileChange[] {
    const moves: FileChange[] = [];
    const writes: FileChange[] = [];
    const kept = new Set<string>();
    for (const [path, entry] of files) {
      if ("origin" in entry) {
        kept.add(entry.origin);
        if (entry.origin !== path) moves.push({ op: "move", from: entry.origin, to: path });
      } else {
        kept.add(path);
        if (this.#saved.get(path) !== entry.text)
          writes.push({ op: "write", path, text: entry.text });
      }
    }
    const deletes = [...this.#saved.keys()]
      .filter((path) => !kept.has(path))
      .map((path): FileChange => ({ op: "delete", path }));
    return [...moves, ...writes, ...deletes];
  }

  /**
   * Writes the changes to the store, and returns them. Nothing is written if one of the files
   * was changed by someone else in the meantime. What changes while the files are being written is
   * left for the next call.
   */
  save(): Promise<FileChange[]> {
    const saved = this.#saving.then(() => this.#save());
    this.#saving = saved.catch(() => undefined);
    return saved;
  }

  async #save(): Promise<FileChange[]> {
    const files = new Map(this.#files);
    const changes = this.#changesOf(files);
    if (changes.length === 0) return changes;
    await this.#checkConflicts(changes);

    const moves = changes.filter((c) => c.op === "move");
    const writes = changes.filter((c) => c.op === "write");
    const deletes = changes.filter((c) => c.op === "delete");
    // Two files may take each other's place: those go through a temporary name.
    const origins = new Set(moves.map((m) => m.from));
    const temporary = new Map<string, string>();
    for (const { from, to } of moves) {
      if (!origins.has(to)) continue;
      temporary.set(from, `${to}.${ulid()}.tmp`);
      await this.#store.move(from, temporary.get(from)!);
    }
    for (const { from, to } of moves) await this.#store.move(temporary.get(from) ?? from, to);
    // On some systems, `Lilith/index.md` and `lilith/index.md` are the same file: delete it before
    // writing it again. Otherwise, delete last, so that a failure loses nothing.
    const written = new Set(writes.map((w) => w.path.toLowerCase()));
    const first = deletes.filter((d) => written.has(d.path.toLowerCase()));
    for (const { path } of first) await this.#store.remove(path);
    for (const { path, text } of writes) await this.#store.write(path, text);
    for (const d of deletes) if (!first.includes(d)) await this.#store.remove(d.path);

    this.#saved = new Map(
      [...files].map(([path, entry]) => [path, "text" in entry ? entry.text : null]),
    );
    const moved = new Map(moves.map((m) => [m.from, m.to]));
    for (const [path, entry] of this.#files) {
      const to = "origin" in entry ? moved.get(entry.origin) : undefined;
      if (to !== undefined) this.#files.set(path, { origin: to });
    }
    this.#changed();
    return changes;
  }

  async #checkConflicts(changes: readonly FileChange[]): Promise<void> {
    const present = new Set(await this.#store.list());
    const conflicts = new Set<string>();
    /** The file is still as it was read. */
    const check = async (path: string): Promise<void> => {
      const saved = this.#saved.get(path);
      if (saved === undefined ? present.has(path) : !present.has(path)) conflicts.add(path);
      else if (typeof saved === "string" && (await this.#store.read(path)) !== saved)
        conflicts.add(path);
    };
    for (const change of changes) {
      if (change.op === "move") {
        await check(change.from);
        await check(change.to);
      } else await check(change.path);
    }
    if (conflicts.size > 0) throw new ConflictError([...conflicts]);
  }
}

/**
 * True for the `index.md` of a node: no folder on its path has a reserved name, except the one of
 * the derived nodes. The `index.md` of that folder itself is their summary, not a node.
 */
function isNodeFile(path: string): boolean {
  if (basename(path) !== INDEX) return false;
  const folders = dirname(path).split("/");
  return (
    folders.at(-1) !== DERIVED_FOLDER &&
    !folders.some((name) => isReservedName(name) && name !== DERIVED_FOLDER)
  );
}

/** Order of two siblings: by the attribute that their class gives, then as they were. */
function compareOrders(a: Node, b: Node): number {
  const [left, right] = [a, b].map((n) => n.class.order_by && n.frontmatter[n.class.order_by]);
  if (left == null || right == null) return Number(left == null) - Number(right == null);
  return natural.compare(String(left), String(right));
}

function comparePaths(a: string, b: string): number {
  const left = a.split("/");
  const right = b.split("/");
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const order = natural.compare(left[i]!, right[i]!);
    if (order !== 0) return order;
  }
  return left.length - right.length;
}

/** True if a link of this text may lead to the folder: it has to contain its name. */
function mentions(text: string, folder: string): boolean {
  const name = basename(folder);
  return (
    text.includes(name) || text.includes(encodeLinkPath(name)) || text.includes(encodeURI(name))
  );
}

/** `lilith-2` is `lilith` with a number. */
function isNumbered(name: string, base: string): boolean {
  return name.startsWith(`${base}-`) && /^\d+$/.test(name.slice(base.length + 1));
}
