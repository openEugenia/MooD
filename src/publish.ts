/**
 * The public repository, made from the private one: only the nodes that are public, without a trace
 * of the others. A link to a private node becomes text, and an attribute that names one is removed.
 *
 * A class says what is special about its nodes: what is `personal` even when they are public, and
 * the `record` that is left of a private one, so that public nodes can still cite it.
 */
import { attributesWithout, documentWith, indexOf, isDerived } from "./copy.ts";
import { descriptionFile, descriptionProblems } from "./description.ts";
import { Discussion, type Node, type Scope } from "./node.ts";
import type { Repository } from "./repository.ts";
import { MarkdownDocument } from "./text/document.ts";
import { unlinkTargets } from "./text/links.ts";
import { DERIVED_FOLDER, dirname, isReservedName, joinPath } from "./text/paths.ts";
import { hasErrors, type Problem } from "./validate.ts";

export interface PublicationOptions {
  /** Nodes that can be published, if they are public (by default, those of the repository). */
  scope?: Scope;
  /** Private nodes whose record is published: those that public nodes cite (default), or all. */
  records?: "cited" | "all";
}

export interface PublishedFile {
  path: string;
  /** Its text. Without it, the file is copied as it is, from the same path. */
  text?: string;
}

export interface Publication {
  /** The files of the public repository. None if a problem is an error. */
  files: PublishedFile[];
  nodes: ReadonlySet<Node>;
  /** Private nodes of which only the record is published. */
  records: ReadonlySet<Node>;
  problems: Problem[];
}

export function publicationOf(
  repository: Repository,
  options: PublicationOptions = {},
): Publication {
  const all = (options.scope ?? repository).tree();
  const nodes = new Set(all.filter((node) => node.is_public && !saysMore(node)));
  const records = new Set(
    all.filter((n) => !nodes.has(n) && n.class.record.length > 0 && !n.unreadable),
  );
  const problems: Problem[] = [];
  const places = new Map<Discussion, string>();
  for (const node of nodes) {
    if (!(node instanceof Discussion)) continue;
    const { about } = node;
    const place = about && records.has(about) ? about : placeOf(node, nodes);
    if (place) places.set(node, place.id);
    else {
      for (const n of node.tree()) nodes.delete(n);
      const message = `“${node.title}” is not published: neither is what it is about.`;
      problems.push({ level: "warning", code: "incomplete", message, path: indexOf(node) });
    }
  }

  if (options.records !== "all") {
    const cited = new Set([...nodes].flatMap((node) => node.relative_nodes));
    for (const node of records) if (!cited.has(node)) records.delete(node);
  }

  problems.push(...doubts(repository, all, nodes, records));
  /** Texts beside the nodes, by path. */
  const texts = new Map<string, string>();
  for (const node of nodes) {
    const index = joinPath(node.path, DERIVED_FOLDER, "index.md");
    const summary = node.full_text === node.content ? repository.read(index) : undefined;
    if (summary !== undefined) texts.set(index, summary);
    const description = repository.read(descriptionFile(node, "public"));
    if (description === undefined) continue;
    const found = descriptionProblems(repository, node);
    problems.push(...found);
    if (found.length === 0) texts.set(descriptionFile(node), description);
  }
  const copies: string[] = [];
  for (const path of repository.files()) {
    if (!isAttached(repository, path, nodes)) continue;
    const text = repository.read(path);
    if (text === undefined) copies.push(path);
    else texts.set(path, text);
  }

  const paths = new Set([...texts.keys(), ...copies]);
  for (const node of [...nodes, ...records]) paths.add(node.path).add(indexOf(node));
  const publicText = (text: string, path: string): string =>
    unlinkTargets(text, path, (target) => !paths.has(target));

  const files: PublishedFile[] = [];
  for (const node of [...nodes, ...records]) {
    const path = indexOf(node);
    const { document, missing } = publishedNode(node, { nodes, records, places });
    for (const attribute of missing)
      problems.push({
        level: "warning",
        code: "incomplete",
        message: `“${node.title}” is published without this attribute, which names a private node.`,
        path,
        attribute,
      });
    document.body = publicText(document.body, path);
    files.push({ path, text: document.toString() });
  }
  for (const [path, text] of texts) files.push({ path, text: publicText(text, path) });
  for (const path of copies) files.push({ path });

  return { files: hasErrors(problems) ? [] : files, nodes, records, problems };
}

/**
 * True for a node derived from more than what is published: the sections of a recording say what
 * its transcription says, and the transcription stays private.
 */
function saysMore(node: Node): boolean {
  if (!isDerived(node.path)) return false;
  const origin = node.ancestors().findLast((n) => !isDerived(n.path));
  return origin === undefined || origin.full_text !== origin.content;
}

/** What a discussion is about, for everyone: the nearest node that is published. */
function placeOf(discussion: Discussion, nodes: ReadonlySet<Node>): Node | undefined {
  const { about, repository } = discussion;
  const above = [...(about?.ancestors() ?? []), ...(about ? [about] : [])];
  return above.findLast((n) => nodes.has(n)) ?? repository!.roots.find((n) => nodes.has(n));
}

/** Problems that make it uncertain what is public. */
function doubts(
  repository: Repository,
  all: readonly Node[],
  nodes: ReadonlySet<Node>,
  records: ReadonlySet<Node>,
): Problem[] {
  const inScope = new Set(all);
  const published = new Set([...nodes, ...records].map((n) => n.id));
  return repository.validate().flatMap((problem): Problem[] => {
    const node = repository.at(problem.path);
    if (!node || !inScope.has(node)) return [];
    switch (problem.code) {
      case "public-under-private":
        return [problem];
      case "duplicate-id":
        return published.has(node.id) ? [problem] : [];
      case "unreadable":
      case "unknown-type": {
        if (!nodes.has(node)) return [];
        const message = `${problem.message} What it keeps private is unknown.`;
        return [{ ...problem, level: "error", message }];
      }
      default:
        return [];
    }
  });
}

/** An attached file is as public as its node, unless it is personal. */
function isAttached(repository: Repository, path: string, nodes: ReadonlySet<Node>): boolean {
  if (path.split("/").some(isReservedName)) return false;
  let dir = dirname(path);
  while (dir !== "" && !repository.at(dir)) dir = dirname(dir);
  const node = repository.at(dir);
  if (!node || !nodes.has(node) || path === indexOf(node)) return false;
  return node.class.personal.every((key) => {
    const file = node.frontmatter[key];
    return typeof file !== "string" || joinPath(node.path, file) !== path;
  });
}

/** Attributes of a record that say which node it is, and how to read it. */
const IDENTITY = ["id", "type", "type_version"];

/** The file of a node, without what it says of nodes that are not published. */
function publishedNode(
  node: Node,
  selected: {
    nodes: ReadonlySet<Node>;
    records: ReadonlySet<Node>;
    places: ReadonlyMap<Discussion, string>;
  },
): { document: MarkdownDocument; missing: string[] } {
  const { nodes, records, places } = selected;
  const data = attributesWithout(node, (id) => {
    const other = node.repository!.get(id);
    return !other || !(nodes.has(other) || records.has(other));
  });
  const place = node instanceof Discussion ? places.get(node) : undefined;
  if (place) data.about = place;
  for (const key of node.class.personal) delete data[key];

  if (records.has(node)) {
    const kept = [...IDENTITY, ...node.class.record].filter((key) => data[key] !== undefined);
    const attributes = Object.fromEntries(kept.map((key) => [key, data[key]]));
    return {
      document: MarkdownDocument.create({ ...attributes, visibility: "private" }),
      missing: [],
    };
  }
  return documentWith(node, data);
}
