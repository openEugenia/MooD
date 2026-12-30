/**
 * Nodes copied from another repository. The files bring what the nodes say, and the classes are
 * those of the user. Each copy remembers where it comes from (`imported_from`), with a fingerprint
 * of both files, so that a change in the source can be offered, and one made here is never lost.
 *
 * A copy keeps its identifier: the links between nodes that are imported apart still work, and a
 * node is never imported twice.
 */
import { attributesWithout, documentWith, indexOf, isDerived } from "./copy.ts";
import { fingerprint, parseDerived } from "./derived.ts";
import { descriptionFile } from "./description.ts";
import { MoodError } from "./errors.ts";
import { Discussion, Message, Origin, type Node, type NodeClass, type Placement } from "./node.ts";
import type { Repository } from "./repository.ts";
import type { FileStore } from "./store.ts";
import { MarkdownDocument } from "./text/document.ts";
import { rewriteLinksForMove, unlinkTargets } from "./text/links.ts";
import {
  basename,
  DERIVED_FOLDER,
  dirname,
  isReservedName,
  joinPath,
  normalizePath,
} from "./text/paths.ts";
import { ulid } from "./text/ulid.ts";
import type { Problem } from "./validate.ts";

/** A repository that nodes are imported from. */
export interface ImportSource {
  /** Its address on the web, kept in the copies: `https://github.com/jane-doe/site`. */
  repo: string;
  /** The commit that is read, if it is known. */
  commit?: string;
  /** Its files. They are read once: make another source to see what has changed since. */
  store: FileStore;
}

export interface ImportPlace extends Placement {
  parent?: Node;
}

export interface UpdateOptions {
  /**
   * Where to put a node that the imported ones name in their attributes, such as a reference that
   * they cite. A node without a place is left out, and so are the attributes that name it.
   */
  cited?: (node: Node) => ImportPlace | undefined;
}

export type ImportOptions = ImportPlace & UpdateOptions;

export interface Import {
  /** The copy of the node that was asked for. */
  node: Node;
  /** Every node that was written. None if they were all here. */
  nodes: Node[];
  /** What the classes of the user do not accept in them, and what could not be brought. */
  problems: Problem[];
}

/**
 * `update`: only the source has changed. `conflict`: the copy has too, and the user chooses.
 * `gone`: the source does not exist any more. `unknown`: it could not be read.
 */
export type ImportStatus = "current" | "update" | "conflict" | "gone" | "unknown";

export interface ImportCheck {
  node: Node;
  status: ImportStatus;
  /** Address of the repository it comes from. */
  repo: string;
  /** That repository, if it still exists, and the node as it is there now. */
  source?: ImportSource;
  theirs?: Node;
  /** What its source also contains, and that is not here. */
  added: Node[];
  /** Why the source could not be read. */
  error?: unknown;
}

/** What only the repository can do. */
export interface Hands {
  /** Folder of a new node. */
  free(type: NodeClass, title: string, place: ImportPlace, planned: Iterable<string>): string;
  /** Names used in a folder, in lowercase. */
  taken(dir: string): Set<string>;
  /** Creates or replaces the node of a folder. */
  put(path: string, text: string): Node;
}

/** A node of the source, and where it is written here. */
interface Copy {
  theirs: Node;
  path: string;
  /** The node it replaces. */
  mine?: Node;
  /** Derived from another copy, that it follows. */
  derived?: boolean;
  /** The node that was asked for, or one that is cited: its order is not among the same nodes. */
  apart?: boolean;
}

/**
 * The files of a source, to read only. A path such as `a/../../b` or `a\..\b`, which would lead
 * out of the folder of a copy, is left out.
 */
export function readOnly(store: FileStore): FileStore {
  const refuse = async (): Promise<never> => {
    throw new MoodError("The repository that nodes are imported from does not change.");
  };
  return {
    list: async () => (await store.list()).filter((path) => normalizePath(path) === path),
    read: (path) => store.read(path),
    readBytes: (path) => store.readBytes(path),
    write: refuse,
    writeBytes: refuse,
    move: refuse,
    remove: refuse,
  };
}

/** Where a node was imported from. */
export function originOf(node: Node): Origin | undefined {
  const read = Origin.safeParse(node.frontmatter.imported_from);
  return read.success ? read.data : undefined;
}

/** The node here that is the same as one of the source. */
function mineOf(here: Repository, repo: string, theirs: Node): Node | undefined {
  if (theirs.id !== "") return here.get(theirs.id);
  // Written by hand without an identifier: only its place says which one it is.
  return here.tree().find((node) => {
    const origin = originOf(node);
    return origin?.repo === repo && origin.path === indexOf(theirs);
  });
}

/** The node of the source that one here was copied from. */
function theirsOf(source: Repository, mine: Node): Node | undefined {
  const same = source.get(mine.id);
  if (same) return same;
  const theirs = source.at(originOf(mine)?.path ?? "");
  return theirs?.id === "" ? theirs : undefined;
}

export async function importNode(
  here: Repository,
  hands: Hands,
  from: ImportSource,
  source: Repository,
  path: string,
  options: ImportOptions,
): Promise<Import> {
  const start = source.at(path);
  if (!start) throw new MoodError(`There is no node at “${path}” in ${from.repo}.`);
  if (start instanceof Discussion || start instanceof Message)
    throw new MoodError("A discussion stays in its repository: import the node it is about.");
  if (start.unreadable) throw new MoodError(`“${path}” cannot be read: ${start.unreadable}`);
  return bring(here, hands, from, source, options, (plan) => plan.start(start, options));
}

export async function updateImport(
  here: Repository,
  hands: Hands,
  from: ImportSource,
  source: Repository,
  mine: Node,
  options: UpdateOptions,
): Promise<Import> {
  const theirs = sourceNode(from, source, mine);
  const before = mine.title;
  const updated = await bring(here, hands, from, source, options, (plan) =>
    plan.replace(theirs, stillHere(here, mine)),
  );
  if (updated.node.title !== before && updated.node.path !== "") here.rename(updated.node);
  return updated;
}

/** Keeps the copy as it is: the source is known, and only its next change will be offered. */
export async function keepImport(
  here: Repository,
  hands: Hands,
  from: ImportSource,
  source: Repository,
  mine: Node,
): Promise<Node> {
  const theirs = sourceNode(from, source, mine);
  const sha = await fingerprint(source.read(indexOf(theirs))!);
  const kept = stillHere(here, mine);
  const document = MarkdownDocument.parse(kept.toString());
  document.patch({ imported_from: written(from, theirs, sha, originOf(kept)?.copy) });
  return hands.put(kept.path, document.toString());
}

/** The node as it is now: it may have changed, or be gone, while its source was read. */
function stillHere(here: Repository, mine: Node): Node {
  const node = here.get(mine.id);
  if (!node) throw new MoodError(`“${mine.title}” is not in this repository any more.`);
  return node;
}

function sourceNode(from: ImportSource, source: Repository, mine: Node): Node {
  const origin = originOf(mine);
  if (origin?.repo !== from.repo)
    throw new MoodError(`“${mine.title}” was not imported from ${from.repo}.`);
  const theirs = theirsOf(source, mine);
  if (!theirs || theirs.unreadable)
    throw new MoodError(`“${mine.title}” is not in ${from.repo} any more.`);
  return theirs;
}

export async function checkImport(
  here: Repository,
  from: ImportSource,
  source: Repository,
  mine: Node,
): Promise<ImportCheck> {
  const { repo } = from;
  const theirs = theirsOf(source, mine);
  if (!theirs || theirs.unreadable)
    return { node: mine, status: "gone", repo, source: from, added: [] };
  const origin = originOf(mine)!;
  const isSame = (await fingerprint(source.read(indexOf(theirs))!)) === origin.sha;
  const isChanged = async (): Promise<boolean> => (await printOf(mine)) !== origin.copy;
  const status = isSame ? "current" : (await isChanged()) ? "conflict" : "update";
  const added = theirs.children.filter(
    (n) => !isDerived(n.path) && !n.unreadable && !mineOf(here, repo, n),
  );
  return { node: mine, status, repo, source: from, theirs, added };
}

/** The value of `imported_from`. */
const written = (from: ImportSource, theirs: Node, sha: string, copy?: string): Origin => ({
  repo: from.repo,
  path: indexOf(theirs),
  ...(from.commit ? { commit: from.commit } : {}),
  sha,
  ...(copy ? { copy } : {}),
});

/**
 * Fingerprint of what a node says. Where it is does not count, nor what the user does with it: a
 * copy that is moved, or published, is not a copy that is changed.
 */
function printOf(
  node: Node,
  document = MarkdownDocument.parse(node.toString()),
  path = node.path,
): Promise<string> {
  const ignored = new Set([...localOf(node), "type_version", "modified_at", "imported_from"]);
  const attributes = Object.entries(document.data)
    .filter(([key]) => !ignored.has(key))
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const text = unlinkTargets(document.content, joinPath(path, "index.md"), () => true);
  return fingerprint(JSON.stringify([attributes, text]));
}

const localOf = (node: Node): readonly string[] => [
  ...node.class.local,
  ...(node.class.order_by ? [node.class.order_by] : []),
];

/** Writes what is planned. Everything is read before the first change. */
async function bring(
  here: Repository,
  hands: Hands,
  from: ImportSource,
  source: Repository,
  options: UpdateOptions,
  prepare: (plan: Plan) => Node,
): Promise<Import> {
  if (!Origin.shape.repo.safeParse(from.repo).success)
    throw new MoodError(`“${from.repo}” is not the address of a repository on the web.`);
  for (;;) {
    const { revision } = here;
    const plan = new Plan(here, hands, from.repo, source);
    const start = prepare(plan);
    plan.follow(options.cited);
    const nodes: { path: string; text: string }[] = [];
    for (const copy of plan.copies) {
      const { document, missing } = plan.document(copy);
      const { theirs, path } = copy;
      for (const attribute of missing)
        plan.problems.push({
          level: "warning",
          code: "incomplete",
          message: `“${theirs.title}” is imported without this attribute, which names a node that is not here.`,
          path: joinPath(path, "index.md"),
          attribute,
        });
      if (!copy.derived) {
        const sha = await fingerprint(source.read(indexOf(theirs))!);
        const print = await printOf(theirs, document, path);
        document.patch({ imported_from: written(from, theirs, sha, print) });
      }
      nodes.push({ path, text: document.toString() });
    }
    const files: [string, Uint8Array][] = [];
    for (const [path, to] of plan.attached)
      if (source.read(path) === undefined) files.push([to, (await source.readBytes(path))!]);
    const { texts } = plan;
    // Something changed here in the meantime: where the nodes go may not be free any more.
    if (here.revision !== revision) continue;

    for (const section of plan.replaced)
      if (section.repository === here) section.remove({ recursive: true });
    const brought = nodes.map(({ path, text }) => hands.put(path, text));
    for (const [path, text] of texts) here.write(path, text);
    for (const [path, bytes] of files) here.writeBytes(path, bytes);
    const paths = new Set(nodes.map(({ path }) => joinPath(path, "index.md")));
    const problems = here.validate().filter((p) => paths.has(p.path));
    return {
      node: here.at(plan.places.get(start)!)!,
      nodes: brought,
      problems: [...problems, ...plan.problems],
    };
  }
}

/** What an import will write, computed from both repositories without changing them. */
class Plan {
  /** The nodes to write, those that contain others first. */
  readonly copies: Copy[] = [];
  /** Folder here of the nodes of the source: the copies, and those that were already here. */
  readonly places = new Map<Node, string>();
  /** Sections here that are not in the source any more. */
  readonly replaced: Node[] = [];
  readonly problems: Problem[] = [];

  readonly #here: Repository;
  readonly #hands: Hands;
  readonly #repo: string;
  readonly #source: Repository;
  readonly #mine: ReadonlySet<string>;
  readonly #theirs: ReadonlySet<string>;
  /** Identifiers that the copies may name. */
  readonly #brought = new Set<string>();
  #attached: Map<string, string> | undefined;

  constructor(here: Repository, hands: Hands, repo: string, source: Repository) {
    this.#here = here;
    this.#hands = hands;
    this.#repo = repo;
    this.#source = source;
    this.#mine = new Set(here.files());
    this.#theirs = new Set(source.files());
  }

  #add(copy: Copy): void {
    this.copies.push(copy);
    this.places.set(copy.theirs, copy.path);
    if (copy.theirs.id !== "") this.#brought.add(copy.theirs.id);
  }

  /** Plans a node and what it contains. What is already here stays as it is. */
  start(theirs: Node, place: ImportPlace): Node {
    const mine = mineOf(this.#here, this.#repo, theirs);
    if (mine) this.places.set(theirs, mine.path);
    else {
      const { parent } = place;
      if (parent && parent.repository !== this.#here)
        throw new MoodError("The new parent is not in this repository.");
      // (A node whose class is not installed can be anywhere: nothing says where it belongs.)
      if (parent && theirs.type === theirs.class.type && !parent.class.accepts(theirs.class))
        throw new MoodError(`A node of type “${parent.type}” cannot contain a “${theirs.type}”.`);
      const planned = this.places.values();
      const path = this.#hands.free(theirs.class, theirs.title, place, planned);
      this.#add({ theirs, path, apart: true });
    }
    this.#fill(theirs);
    return theirs;
  }

  /** Plans the new version of a node, and of what is derived from it. */
  replace(theirs: Node, mine: Node): Node {
    this.#add({ theirs, path: mine.path, mine });
    // Without an index in the source, the one made here stays.
    if (this.#theirs.has(joinPath(theirs.path, DERIVED_FOLDER, "index.md")))
      this.#replaceSections(theirs, mine);
    return theirs;
  }

  #replaceSections(theirs: Node, mine: Node | undefined): void {
    const derived = (node: Node): readonly Node[] => node.children.filter((n) => isDerived(n.path));
    const old = new Map((mine ? derived(mine) : []).map((n) => [n.id, n]));
    const names = new Set<string>();
    for (const section of derived(theirs)) {
      const same = old.get(section.id);
      if (!same) continue;
      old.delete(section.id);
      names.add(same.path.toLowerCase());
    }
    this.replaced.push(...old.values());
    for (const section of derived(theirs)) {
      const same = mine?.children.find((n) => n.id === section.id && isDerived(n.path));
      let path = same?.path ?? "";
      if (!same) {
        const dir = joinPath(this.places.get(theirs)!, dirname(inside(theirs, section.path)));
        const taken = new Set(
          [...names].filter((p) => dirname(p) === dir.toLowerCase()).map(basename),
        );
        const name = basename(section.path);
        path = joinPath(
          dir,
          taken.has(name.toLowerCase()) ? section.class.folder_name(section.title, taken) : name,
        );
        names.add(path.toLowerCase());
      }
      this.#add({ theirs: section, path, derived: true, ...(same ? { mine: same } : {}) });
      this.#replaceSections(section, same);
    }
  }

  /** Plans what a node contains, and that is not here. */
  #fill(theirs: Node, derived = false): void {
    const place = this.places.get(theirs)!;
    /** The node was here: it may have been given other nodes, and lost some. */
    const mine = this.#here.at(place);
    for (const child of theirs.children) {
      const rest = inside(theirs, child.path);
      const isPart = derived || isDerived(rest);
      if (child.unreadable) {
        const message = `“${child.path}” cannot be read in ${this.#repo}: it is not imported.`;
        this.problems.push({
          level: "warning",
          code: "unreadable",
          message,
          path: joinPath(place, "index.md"),
        });
        continue;
      }
      const same = mineOf(this.#here, this.#repo, child);
      if (same) {
        this.places.set(child, same.path);
        // One that the user has elsewhere is not a part of this copy.
        if (mine && same.parent === mine && !isPart) this.#fill(child);
        continue;
      }
      if (isPart && mine) continue; // the index of a node that was here
      if (child.id !== "" && this.#brought.has(child.id)) continue;
      const dir = joinPath(place, dirname(rest));
      const taken = this.#hands.taken(dir);
      for (const path of this.places.values())
        if (dirname(path) === dir) taken.add(basename(path).toLowerCase());
      const isFree = !taken.has(basename(rest).toLowerCase());
      const name = isFree ? basename(rest) : child.class.folder_name(child.title, taken);
      this.#add({ theirs: child, path: joinPath(dir, name), derived: isPart });
      this.#fill(child, isPart);
    }
  }

  /** Plans the nodes that the copies name, and those that these name in turn. */
  follow(cited: UpdateOptions["cited"]): void {
    if (!cited) return;
    for (const { theirs } of this.copies)
      for (const { id } of theirs.references()) {
        const other = this.#source.get(id);
        if (!other || this.#isKnown(id) || other.unreadable) continue;
        const place = cited(other);
        if (place) this.start(other, place);
      }
  }

  #isKnown(id: string): boolean {
    return this.#brought.has(id) || this.#here.get(id) !== undefined;
  }

  /** The file of a copy, whose links and attributes only lead to nodes that are here. */
  document(copy: Copy): { document: MarkdownDocument; missing: string[] } {
    const { theirs, mine, path } = copy;
    const data = attributesWithout(theirs, (id) => !this.#isKnown(id));
    delete data.imported_from;
    if (theirs.id === "") data.id = mine?.id ?? ulid();
    if (mine) {
      for (const key of localOf(theirs)) {
        const value = mine.frontmatter[key];
        if (value === undefined) delete data[key];
        else data[key] = value;
      }
    } else {
      // It is as public as the place where the user puts it, but what is private stays so.
      if (data.visibility === "public") delete data.visibility;
      const { order_by, schema } = theirs.class;
      if (copy.apart && order_by) {
        const { [order_by]: _, ...others } = data;
        if (schema.safeParse(others).success) delete data[order_by];
      }
    }
    const { document, missing } = documentWith(theirs, data);
    document.body = this.#rewrite(document.body, indexOf(theirs), joinPath(path, "index.md"));
    return { document, missing };
  }

  /** Where a file or a folder of the source is here, if it is. */
  #target(path: string): string | undefined {
    const node = this.#source.at(path);
    if (node) {
      const place = this.places.get(node) ?? mineOf(this.#here, this.#repo, node)?.path;
      return place === undefined || path === node.path ? place : joinPath(place, "index.md");
    }
    const file = this.attached.get(path);
    if (file !== undefined) return file;
    const owner = this.#owner(path);
    const place = owner && (this.places.get(owner) ?? mineOf(this.#here, this.#repo, owner)?.path);
    if (place === undefined) return undefined;
    const target = joinPath(place, inside(owner!, path));
    return this.#mine.has(target) ? target : undefined;
  }

  #rewrite(text: string, from: string, to: string): string {
    const kept = unlinkTargets(text, from, (path) => this.#target(path) === undefined);
    return rewriteLinksForMove(kept, from, to, (path) => this.#target(path));
  }

  /** The node whose folder holds a file. */
  #owner(file: string): Node | undefined {
    for (let dir = file; dir !== "";) {
      dir = dirname(dir);
      const node = this.#source.at(dir === "" ? "index.md" : dir);
      if (node) return node;
    }
    return undefined;
  }

  /**
   * The attached files, and where they are copied: those that the nodes name, in a link or an
   * attribute. The folder of a node may hold other things, above all at the root of a repository.
   */
  get attached(): ReadonlyMap<string, string> {
    if (this.#attached) return this.#attached;
    const attached = new Map<string, string>();
    const copied = new Set(this.copies.map((c) => c.theirs));
    for (const { theirs } of this.copies) {
      const named = [
        ...theirs.links().map((link) => link.path),
        ...Object.values(theirs.frontmatter)
          .filter((value) => typeof value === "string")
          .map((name) => joinPath(theirs.path, name)),
      ];
      for (const file of named) {
        if (attached.has(file) || !this.#theirs.has(file) || this.#source.at(file)) continue;
        const owner = this.#owner(file);
        if (!owner || !copied.has(owner)) continue;
        const rest = inside(owner, file);
        if (rest.split("/").some(isReservedName)) continue;
        attached.set(file, joinPath(this.places.get(owner)!, rest));
      }
    }
    this.#attached = attached;
    return attached;
  }

  /**
   * The texts beside the copies: those that they name, and those that a program derived from them,
   * which are their description, their transcription and the summary of their index. The embeddings
   * are left out: those of two models cannot be compared.
   */
  get texts(): Map<string, string> {
    const derived = new Map<string, string[]>();
    for (const file of this.#theirs) {
      if (!basename(file).startsWith("_") || !file.toLowerCase().endsWith(".md")) continue;
      const files = derived.get(dirname(file));
      if (files) files.push(file);
      else derived.set(dirname(file), [file]);
    }
    const texts = new Map<string, string>();
    for (const [file, to] of this.attached) {
      const text = this.#source.read(file);
      if (text !== undefined) texts.set(to, this.#rewrite(text, file, to));
    }
    for (const { theirs, path, mine } of this.copies) {
      const summary = joinPath(theirs.path, DERIVED_FOLDER, "index.md");
      const files = [...(derived.get(theirs.path) ?? []), summary].filter(
        (file) => this.#theirs.has(file) && file !== descriptionFile(theirs, "public"),
      );
      for (const file of files) {
        const to = joinPath(path, inside(theirs, file));
        const old = mine && this.#here.read(to);
        // A description that the user wrote stays, and the one of the source is not for it.
        if (old !== undefined && parseDerived(old)?.locked) continue;
        texts.set(to, this.#rewrite(this.#source.read(file)!, file, to));
      }
    }
    return texts;
  }
}

/** A path as seen from the folder of a node that contains it. */
const inside = (node: Node, path: string): string =>
  node.path === "" ? path : path.slice(node.path.length + 1);
