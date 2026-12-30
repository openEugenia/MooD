/** Hybrid search: by keywords, by meaning and by reading the tree, alone or together. */
import { embedTexts, type AiProvider, type Embedder } from "../ai.ts";
import { AiError, MoodError } from "../errors.ts";
import type { Node, Scope } from "../node.ts";
import type { Repository } from "../repository.ts";
import { rankByMeaning } from "./embeddings.ts";
import { searchByKeywords } from "./keywords.ts";
import { searchTree, type Places } from "./tree.ts";

/**
 * `keywords`: the words of the query, without any model. `meaning`: the embeddings, whatever the
 * words. `tree`: an AI reads the descriptions and goes down the relevant branches.
 */
export type SearchKind = "keywords" | "meaning" | "tree";

export interface SearchOptions {
  /** Nodes to search. By default, those that a method may read where it is called. */
  scope?: Scope;
  /** Kinds of search to run together. By default, all those whose model is given. */
  kinds?: readonly SearchKind[];
  /** Maximum number of results (default: 10). */
  limit?: number;
  /** Maximum number of requests to the AI for the search by reading the tree (default: 12). */
  maxRequests?: number;
  /** Models of this search. By default, those of the repository. */
  ai?: AiProvider;
  embedder?: Embedder;
  /** The user may stop the search. */
  signal?: AbortSignal;
  /** Where the nodes are, for an app that shows them elsewhere than in their folder. */
  places?: Places;
  /** Called while the search goes on, to show what is being read. */
  onStep?: (step: SearchStep) => void;
}

/**
 * `found`: by keywords or by meaning. `opened`: the AI looks at what these nodes contain. `kept`: it
 * finds them useful.
 */
export interface SearchStep {
  kind: "found" | "opened" | "kept";
  nodes: readonly Node[];
}

export interface SearchResult {
  node: Node;
  /** The searches that found it. */
  found_by: SearchKind[];
}

/** Results of the other searches that the AI judges when it reads the tree. */
const JUDGED = 10;
/** Every node has a rank by meaning, even the farthest one: only the first ones are results. */
const DEPTH = 30;

/** The nodes of a scope that take part in a search. */
export function searchedNodes(scope: Scope): Node[] {
  const isSearched = (node: Node): boolean =>
    node.class.searched && (!node.parent || isSearched(node.parent));
  return [...new Set(scope.tree())].filter(isSearched);
}

export async function search(
  repository: Repository,
  query: string,
  options: SearchOptions & { scope: Scope },
): Promise<SearchResult[]> {
  const { limit = 10, signal } = options;
  const { ai = repository.ai, embedder = repository.embedder } = options;
  if (query.trim() === "") return [];
  const nodes = searchedNodes(options.scope);
  const isAsked = (kind: SearchKind): boolean => options.kinds?.includes(kind) ?? false;
  const runs = (kind: SearchKind): boolean => !options.kinds || isAsked(kind);
  if (isAsked("tree") && !ai) throw new AiError("Searching by reading the tree needs a model.");
  if (isAsked("meaning") && !embedder)
    throw new AiError("Searching by meaning needs a model that computes embeddings.");

  const depth = Math.max(limit, DEPTH);
  const lists = new Map<SearchKind, Node[]>();
  if (runs("keywords")) lists.set("keywords", searchByKeywords(query, nodes).slice(0, depth));
  if (runs("meaning") && embedder && nodes.length > 0) {
    const [vector] = await embedTexts(embedder, [query], signal ? { signal } : {});
    const closest = await rankByMeaning(embedder.model, vector!, nodes);
    if (closest.length === 0 && isAsked("meaning"))
      throw new MoodError(`No node of this scope has an embedding made by ${embedder.model}.`);
    lists.set("meaning", closest.slice(0, depth));
  }
  const found = fuse([...lists.values()]);
  if (found.length > 0) options.onStep?.({ kind: "found", nodes: found.slice(0, limit) });
  if (runs("tree") && ai && nodes.length > 0)
    lists.set("tree", await searchTree(ai, query, nodes, found.slice(0, JUDGED), options));

  // What the AI keeps comes first: it has judged what the other searches found.
  const order = new Set([...(lists.get("tree") ?? []), ...found]);
  return [...order].slice(0, limit).map((node) => ({
    node,
    found_by: [...lists].flatMap(([kind, list]) => (list.includes(node) ? [kind] : [])),
  }));
}

/**
 * Puts rankings together (reciprocal rank fusion): only the ranks count, since the scores of
 * different searches cannot be compared. A node ranked high in several lists comes first.
 */
function fuse(lists: readonly (readonly Node[])[]): Node[] {
  const scores = new Map<Node, number>();
  for (const list of lists)
    list.forEach((node, i) => scores.set(node, (scores.get(node) ?? 0) + 1 / (60 + i + 1)));
  return [...scores].sort((a, b) => b[1] - a[1]).map(([node]) => node);
}
