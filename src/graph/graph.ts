/**
 * The graph as one tree, around the active card. A node shows what it contains, and two groups:
 * its **references** above, its **discussions** below. Only the branch of the active card, its
 * siblings and its children are drawn.
 *
 * Every card has an address, from which its whole branch is known:
 *
 * - `A`: the node whose identifier is A, at its place in the tree. A discussion is under the node
 *   it is about;
 * - `A/references` and `A/discussions`: the two groups of A;
 * - `A/references/B`: the node B, seen from the references of A or inside one of them.
 */
import { Discussion, type Node } from "../node.ts";
import { Reference } from "../library.ts";
import type { Repository } from "../repository.ts";
import type { TreeItem } from "./layout.ts";

export type GroupKind = "references" | "discussions";

export interface Card extends TreeItem {
  /** Its address. */
  key: string;
  /** Address of the card on its left. */
  parent: string | null;
  kind: "node" | "group" | "draft";
  /** The node, the owner of the group, or the node that the draft answers. */
  node: Node;
  group?: GroupKind;
  /** Number of nodes it contains or folds. */
  count: number;
}

export interface View {
  /** The cards on the screen, those of a column from top to bottom. */
  cards: Card[];
  active: Card;
  /** Addresses of the cards from the root to the active one. */
  branch: string[];
  /** The branch, continued by the children visited before: one straight line. */
  line: string[];
}

/** The child last visited from each card, by address. */
export type Trail = ReadonlyMap<string, string>;

export type Direction = "left" | "right" | "up" | "down";

/** (Identifiers are encoded: none of them can contain a `+`.) */
const DRAFT = "+draft";

/** The nodes of a branch, and where it goes through discussions. */
type Step = Node | "discussions";

/** The graph of a repository, at one moment: to make again after a change. */
export class Graph {
  readonly #repository: Repository;
  #discussions: Map<string, Discussion[]> | undefined;
  #referring: Map<string, Node[]> | undefined;

  constructor(repository: Repository) {
    this.#repository = repository;
  }

  /** The address of a node, at its place in the tree. */
  addressOf(node: Node): string {
    // Two files can have the same identifier by mistake: the path tells them apart.
    const known = node.id !== "" && this.#repository.get(node.id) === node;
    return encodeURIComponent(known ? node.id : `./${node.path}`);
  }

  #nodeAt(address: string): Node | undefined {
    let id: string;
    try {
      id = decodeURIComponent(address);
    } catch {
      return undefined; // written by hand
    }
    const repository = this.#repository;
    return repository.get(id) ?? (id.startsWith("./") ? repository.at(id.slice(2)) : undefined);
  }

  /** The first cards: the nodes that no other contains, and the discussions about nothing. */
  roots(): Card[] {
    const lost = this.#repository.discussions.filter((d) => !d.about);
    return [...this.#repository.roots, ...lost].map((node) => this.#card(node, null, ""));
  }

  /** The discussions about a node, the latest first. */
  discussionsOf(node: Node): readonly Discussion[] {
    if (!this.#discussions) {
      const started = (d: Discussion): string => d.attributes.created_at ?? "";
      const all = this.#repository.discussions.sort((a, b) => started(b).localeCompare(started(a)));
      this.#discussions = new Map();
      for (const discussion of all)
        push(this.#discussions, discussion.attributes.about, discussion);
    }
    return node.id === "" ? [] : (this.#discussions.get(node.id) ?? []);
  }

  /**
   * The nodes that a card refers to, and the references filed in it (their attributes refer to it),
   * without those that are already on its branch or among its children.
   */
  referencesOf(card: Card, branch: readonly Card[]): Node[] {
    if (!this.#referring) {
      this.#referring = new Map();
      for (const reference of this.#repository.find(Reference))
        for (const { id } of reference.references()) push(this.#referring, id, reference);
    }
    const { node } = card;
    const shown = new Set<Node>([...branch.map((c) => c.node), node, ...node.children]);
    const nodes = [...node.relative_nodes, ...(this.#referring.get(node.id) ?? [])];
    return [...new Set(nodes)].filter((n) => !shown.has(n));
  }

  #card(node: Node, parent: Card | null, prefix: string): Card {
    return {
      key: prefix + this.addressOf(node),
      parent: parent?.key ?? null,
      depth: parent ? parent.depth + 1 : 0,
      kind: "node",
      node,
      count: node.children.length,
    };
  }

  #group(owner: Card, group: GroupKind, count: number): Card {
    return {
      key: `${owner.key}/${group}`,
      parent: owner.key,
      depth: owner.depth + 1,
      kind: "group",
      node: owner.node,
      group,
      count,
    };
  }

  /** The cards from the root to an address, or `null` if it leads nowhere (any more). */
  branch(address: string): Card[] | null {
    const [first, ...rest] = address.split("/");
    const node = this.#nodeAt(first!);
    if (!node) return null;
    const branch: Card[] = [];
    this.#follow(branch, stepsTo(node), "");
    while (rest.length > 0) {
      const owner = branch.at(-1)!;
      const [group, next] = rest.splice(0, 2);
      if (group === "discussions" && next === undefined) {
        const { length } = this.discussionsOf(owner.node);
        if (length === 0) return null;
        branch.push(this.#group(owner, group, length));
      } else if (group === "references") {
        const references = this.referencesOf(owner, branch);
        if (references.length === 0) return null;
        const folded = this.#group(owner, group, references.length);
        branch.push(folded);
        if (next === undefined) break;
        const target = this.#nodeAt(next);
        const steps = target ? stepsTo(target) : [];
        const from = steps.findLastIndex((s) => s !== "discussions" && references.includes(s));
        if (from < 0) return null;
        this.#follow(branch, steps.slice(from), `${folded.key}/`);
      } else return null;
    }
    return branch;
  }

  #follow(branch: Card[], steps: readonly Step[], prefix: string): void {
    for (const step of steps) {
      const last = branch.at(-1) ?? null;
      branch.push(
        step === "discussions"
          ? this.#group(last!, step, this.discussionsOf(last!.node).length)
          : this.#card(step, last, prefix),
      );
    }
  }

  /** The cards on the right of the last one of a branch. */
  children(branch: readonly Card[], drafts: ReadonlySet<string> = new Set()): Card[] {
    const card = branch.at(-1)!;
    if (card.kind === "draft") return [];
    if (card.group === "discussions") {
      const prefix = prefixOf(branch.at(-2)!.key);
      return this.discussionsOf(card.node).map((d) => this.#card(d, card, prefix));
    }
    if (card.group === "references")
      return this.referencesOf(branch.at(-2)!, branch.slice(0, -1)).map((n) =>
        this.#card(n, card, `${card.key}/`),
      );
    const references = this.referencesOf(card, branch).length;
    const discussions = this.discussionsOf(card.node).length;
    const prefix = prefixOf(card.key);
    return [
      ...(references > 0 ? [this.#group(card, "references", references)] : []),
      ...card.node.children.map((node) => this.#card(node, card, prefix)),
      ...(drafts.has(card.key) ? [draftOf(card)] : []),
      ...(discussions > 0 ? [this.#group(card, "discussions", discussions)] : []),
    ];
  }

  /**
   * What is on the screen when a card is active. `drafts`: the cards under which a text is being
   * written.
   */
  view(
    address: string,
    { drafts, trail = new Map() }: { drafts?: ReadonlySet<string>; trail?: Trail } = {},
  ): View | null {
    const branch = this.#branchWithDraft(address, drafts);
    const active = branch?.at(-1);
    if (!branch || !active) return null;
    const siblings = branch.length > 1 ? this.children(branch.slice(0, -1), drafts) : this.roots();
    const cards = [...branch.slice(0, -1), ...siblings, ...this.children(branch, drafts)];
    const keys = branch.map((c) => c.key);
    return { cards, active, branch: keys, line: straightLine(cards, keys, trail) };
  }

  #branchWithDraft(address: string, drafts?: ReadonlySet<string>): Card[] | null {
    const written = draftedBy(address);
    if (written === null) return this.branch(address);
    const branch = this.branch(written);
    // Once the text is written, or if it was stopped, the card it was under.
    return branch && drafts?.has(written) ? [...branch, draftOf(branch.at(-1)!)] : branch;
  }
}

/** What comes before the identifier of a node in its address: the references it is seen from. */
export const prefixOf = (address: string): string => address.slice(0, address.lastIndexOf("/") + 1);

/** Address of the text being written under a card. */
export const draftUnder = (address: string): string => `${address}/${DRAFT}`;

/** Address of the card under which this text is being written, or `null` for another address. */
export const draftedBy = (address: string): string | null =>
  address.endsWith(`/${DRAFT}`) ? address.slice(0, -DRAFT.length - 1) : null;

const draftOf = (card: Card): Card => ({
  key: draftUnder(card.key),
  parent: card.key,
  depth: card.depth + 1,
  kind: "draft",
  node: card.node,
  count: 0,
});

/** The way from a root to a node; a discussion goes through the node it is about. */
function stepsTo(node: Node): Step[] {
  const steps: Step[] = [...node.ancestors(), node];
  const seen = new Set<Node>();
  for (let first = steps[0]; first instanceof Discussion && first.about;) {
    seen.add(first);
    const above = [...first.about.ancestors(), first.about];
    // A discussion about one of its own messages goes nowhere.
    if (above.some((n) => seen.has(n))) break;
    steps.unshift(...above, "discussions");
    first = above[0];
  }
  return steps;
}

function straightLine(cards: readonly Card[], branch: readonly string[], trail: Trail): string[] {
  const line = [...branch];
  const parents = new Map(cards.map((c) => [c.key, c.parent]));
  for (let next = trail.get(line.at(-1)!); next !== undefined; next = trail.get(next)) {
    if (parents.get(next) !== line.at(-1) || line.includes(next)) break;
    line.push(next);
  }
  return line;
}

/** Remembers the way to the active card, for the right arrow to come back to it. */
export function remember(trail: Trail, branch: readonly string[]): Trail {
  const steps = branch.slice(1).map((key, i) => [branch[i]!, key] as const);
  if (steps.every(([from, to]) => trail.get(from) === to)) return trail;
  return new Map([...trail, ...steps]);
}

/** The card that an arrow leads to, or `null` if there is none on that side. */
export function neighbor(view: View, direction: Direction, trail: Trail = new Map()): Card | null {
  const { cards, active } = view;
  const under = (parent: string | null): Card[] => cards.filter((c) => c.parent === parent);
  switch (direction) {
    case "left":
      return cards.find((c) => c.key === active.parent) ?? null;
    case "right": {
      const children = under(active.key);
      const visited = trail.get(active.key);
      return (
        children.find((c) => c.key === visited) ??
        children.find((c) => c.kind !== "group") ??
        children[0] ??
        null
      );
    }
    default: {
      const siblings = under(active.parent);
      const at = siblings.findIndex((c) => c.key === active.key);
      return siblings[direction === "up" ? at - 1 : at + 1] ?? null;
    }
  }
}

function push<K, T>(lists: Map<K, T[]>, key: K, item: T): void {
  const list = lists.get(key);
  if (list) list.push(item);
  else lists.set(key, [item]);
}
