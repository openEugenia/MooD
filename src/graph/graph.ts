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
 * - `A/references/B`: the node B, seen from the references of A or inside one of them;
 * - `A/references/+talk`: when these references are of several classes, those of one of them. The
 *   node B is then at `A/references/+talk/B`;
 * - `A/shown/B`: the same for a node that A shows although it is elsewhere in the tree;
 * - `A/+name`: a card of the app that is not a node.
 */
import { Discussion, Node, type Shape } from "../node.ts";
import { Reference } from "../library.ts";
import type { Repository } from "../repository.ts";
import type { TreeItem } from "./layout.ts";
import { familiesOf, type Family } from "./style.ts";

export type GroupKind = "references" | "discussions";

/** A card that is not a node: what an app proposes, or computes, about the node above it. */
export interface Extra {
  /** Its name in the address, that no other card of the same parent has. */
  name: string;
  title: string;
  /** What it is, in a few words. */
  kind: string;
  /** (Otherwise, those of the node above it.) */
  color?: string;
  shape?: Shape;
  children?: readonly Extra[];
  /** What the app needs to draw it. */
  data?: unknown;
}

export interface Card extends TreeItem {
  /** Its address. */
  key: string;
  /** Address of the card on its left. */
  parent: string | null;
  kind: "node" | "group" | "draft" | "extra";
  /** The node, or the one that the group, the draft or the card of the app is under. */
  node: Node;
  group?: GroupKind;
  /** The class of its nodes, for a group inside the references. */
  family?: Pick<Family, "type" | "title">;
  extra?: Extra;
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
const SHOWN = "shown";

/** The nodes of a branch, and where it goes through discussions. */
type Step = Node | "discussions";

/**
 * The graph of a repository, at one moment: to make again after a change. An app that shows more
 * than the tree overrides `contentsOf()` or `placeOf()`.
 */
export class Graph {
  protected readonly repository: Repository;
  #discussions: Map<Node, Discussion[]> | undefined;
  #referring: Map<string, Node[]> | undefined;

  constructor(repository: Repository) {
    this.repository = repository;
  }

  /**
   * What a node shows between its references and its discussions: the nodes it contains. The others
   * can be cards of the app, or nodes that are elsewhere in the tree.
   */
  contentsOf(node: Node): readonly (Node | Extra)[] {
    return node.children;
  }

  /** The node that a discussion is shown under. */
  placeOf(discussion: Discussion): Node | undefined {
    return discussion.about;
  }

  /** The address of a node, at its place in the tree. */
  addressOf(node: Node): string {
    // Two files can have the same identifier by mistake: the path tells them apart.
    const known = node.id !== "" && this.repository.get(node.id) === node;
    return encodeURIComponent(known ? node.id : `./${node.path}`);
  }

  /** The address of a node, near a card if it is shown there too. */
  addressNear(node: Node, key: string): string {
    const own = this.addressOf(node);
    const prefix = prefixOf(key);
    const near = [
      `${key}/${SHOWN}/${own}`,
      `${prefix}${SHOWN}/${own}`,
      `${prefix}${own}`,
      // Among the same references, in another family
      `${prefix.replace(/\/\+[^/]*\/$/, "/")}${own}`,
    ];
    for (const address of near) {
      const card = this.branch(address)?.at(-1);
      if (card) return card.key;
    }
    return own;
  }

  #nodeAt(address: string): Node | undefined {
    const id = decode(address);
    if (id === undefined) return undefined; // written by hand
    const { repository } = this;
    return repository.get(id) ?? (id.startsWith("./") ? repository.at(id.slice(2)) : undefined);
  }

  /** The first cards: the nodes that no other contains, and the discussions about nothing. */
  roots(): Card[] {
    const lost = this.repository.discussions.filter((d) => !this.placeOf(d));
    return [...this.repository.roots, ...lost].map((node) => this.#card(node, null, ""));
  }

  /** The discussions about a node, the latest first. */
  discussionsOf(node: Node): readonly Discussion[] {
    if (!this.#discussions) {
      const started = (d: Discussion): string => d.attributes.created_at ?? "";
      const all = this.repository.discussions.sort((a, b) => started(b).localeCompare(started(a)));
      this.#discussions = new Map();
      for (const discussion of all) {
        const place = this.placeOf(discussion);
        if (place) push(this.#discussions, place, discussion);
      }
    }
    return this.#discussions.get(node) ?? [];
  }

  /**
   * The nodes that a card refers to, and the references filed in it (their attributes refer to it),
   * without those that are already on its branch or among its children.
   */
  referencesOf(card: Card, branch: readonly Card[]): Node[] {
    if (card.kind !== "node") return [];
    if (!this.#referring) {
      this.#referring = new Map();
      for (const reference of this.repository.find(Reference))
        for (const { id } of reference.references()) push(this.#referring, id, reference);
    }
    const { node } = card;
    const shown = new Set<unknown>([...branch.map((c) => c.node), node, ...this.contentsOf(node)]);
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
      count: this.contentsOf(node).length,
    };
  }

  #group(owner: Card, group: GroupKind, count: number): Card {
    return { ...under(owner, group), kind: "group", node: owner.node, group, count };
  }

  /** The references of one class, inside those of a node. */
  #family(references: Card, { type, title, nodes }: Family): Card {
    const place = under(references, familyStep(type));
    return { ...references, ...place, family: { type, title }, count: nodes.length };
  }

  #extra(owner: Card, extra: Extra): Card {
    const count = extra.children?.length ?? 0;
    return { ...under(owner, nameOf(extra)), kind: "extra", node: owner.node, extra, count };
  }

  /** What a card contains, without its groups. */
  #contents(card: Card): readonly (Node | Extra)[] {
    if (card.kind === "node") return this.contentsOf(card.node);
    return card.extra?.children ?? [];
  }

  /** The nodes that a card shows although they are elsewhere in the tree. */
  #shownBy(card: Card): Node[] {
    return this.#contents(card).filter(
      (n): n is Node => n instanceof Node && !(card.kind === "node" && n.parent === card.node),
    );
  }

  /** The cards from the root to an address, or `null` if it leads nowhere (any more). */
  branch(address: string): Card[] | null {
    const [first, ...rest] = address.split("/");
    const node = this.#nodeAt(first!);
    if (!node) return null;
    const branch: Card[] = [];
    this.#follow(branch, this.#stepsTo(node), "");
    while (rest.length > 0) {
      const owner = branch.at(-1)!;
      const step = rest.shift()!;
      if (step === "discussions") {
        const { length } = this.discussionsOf(owner.node);
        if (length === 0 || owner.kind !== "node") return null;
        branch.push(this.#group(owner, step, length));
      } else if (step === "references") {
        const references = this.referencesOf(owner, branch);
        if (references.length === 0) return null;
        branch.push(this.#group(owner, step, references.length));
        if (rest.length > 0 && !this.#unfold(branch, references, rest)) return null;
      } else if (step === SHOWN) {
        const nodes = this.#shownBy(owner);
        if (!this.#enter(branch, nodes, rest.shift() ?? "", `${owner.key}/${SHOWN}/`)) return null;
      } else {
        const extra = this.#contents(owner).find(
          (e): e is Extra => !(e instanceof Node) && nameOf(e) === step,
        );
        if (!extra) return null;
        branch.push(this.#extra(owner, extra));
      }
    }
    return branch;
  }

  /**
   * Continues a branch through references, by their family if there are several. An address without
   * it, or with one that is no longer needed, leads to the same card.
   */
  #unfold(branch: Card[], references: readonly Node[], rest: string[]): boolean {
    const families = familiesOf(references);
    const named = rest[0]!.startsWith("+") ? rest.shift() : undefined;
    const steps = named === undefined ? this.#stepsFrom(references, rest[0]!) : [];
    const family = families.find(({ type, nodes }) =>
      named === undefined ? nodes.includes(steps[0] as Node) : familyStep(type) === named,
    );
    if (!family) return false;
    if (families.length > 1) branch.push(this.#family(branch.at(-1)!, family));
    if (rest.length === 0) return true;
    return this.#enter(branch, family.nodes, rest.shift()!, `${branch.at(-1)!.key}/`);
  }

  /** Continues a branch through one of these nodes, down to the one at an address. */
  #enter(branch: Card[], nodes: readonly Node[], address: string, prefix: string): boolean {
    const steps = this.#stepsFrom(nodes, address);
    this.#follow(branch, steps, prefix);
    return steps.length > 0;
  }

  /** The way from one of these nodes to the one at an address, or nothing if there is none. */
  #stepsFrom(nodes: readonly Node[], address: string): Step[] {
    const target = this.#nodeAt(address);
    const steps = target ? this.#stepsTo(target) : [];
    const from = steps.findLastIndex((s) => s !== "discussions" && nodes.includes(s));
    return from < 0 ? [] : steps.slice(from);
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

  /** The way from a root to a node; a discussion goes through the node it is about. */
  #stepsTo(node: Node): Step[] {
    const steps: Step[] = [...node.ancestors(), node];
    const seen = new Set<Node>();
    for (let first = steps[0]; first instanceof Discussion;) {
      const place = this.placeOf(first);
      if (!place) break;
      seen.add(first);
      const above = [...place.ancestors(), place];
      // A discussion about one of its own messages goes nowhere.
      if (above.some((n) => seen.has(n))) break;
      steps.unshift(...above, "discussions");
      first = above[0];
    }
    return steps;
  }

  /** The cards on the right of the last one of a branch. */
  children(branch: readonly Card[], drafts: ReadonlySet<string> = new Set()): Card[] {
    const card = branch.at(-1)!;
    if (card.kind === "draft") return [];
    if (card.group === "discussions") {
      const prefix = prefixOf(branch.at(-2)!.key);
      return this.discussionsOf(card.node).map((d) => this.#card(d, card, prefix));
    }
    if (card.group === "references") {
      const above = branch.slice(0, card.family ? -2 : -1);
      const families = familiesOf(this.referencesOf(above.at(-1)!, above));
      if (!card.family && families.length > 1) return families.map((f) => this.#family(card, f));
      const { nodes } = families.find((f) => f.type === card.family?.type) ?? families[0]!;
      return nodes.map((n) => this.#card(n, card, `${card.key}/`));
    }
    const references = this.referencesOf(card, branch).length;
    const discussions = card.kind === "node" ? this.discussionsOf(card.node).length : 0;
    const elsewhere = new Set(this.#shownBy(card));
    const contents = this.#contents(card).map((item) => {
      if (!(item instanceof Node)) return this.#extra(card, item);
      const prefix = elsewhere.has(item) ? `${card.key}/${SHOWN}/` : prefixOf(card.key);
      return this.#card(item, card, prefix);
    });
    return [
      ...(references > 0 ? [this.#group(card, "references", references)] : []),
      ...contents,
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
    // (It is shown even if an app leaves it out of what its parent contains.)
    if (!siblings.some((c) => c.key === active.key)) siblings.unshift(active);
    const cards = [...branch.slice(0, -1), ...siblings, ...this.children(branch, drafts)];
    const keys = branch.map((c) => c.key);
    return { cards, active, branch: keys, line: straightLine(cards, keys, trail) };
  }

  #branchWithDraft(address: string, drafts?: ReadonlySet<string>): Card[] | null {
    const written = draftedBy(address);
    if (written === null) return this.branch(address);
    const branch = this.branch(written);
    if (branch && drafts?.has(written)) return [...branch, draftOf(branch.at(-1)!)];
    // A class can have the same name. Once the text is written, or if it was stopped, the card it
    // was under.
    return this.branch(address) ?? branch;
  }
}

const familyStep = (type: string): string => `+${encodeURIComponent(type)}`;

const nameOf = (extra: Extra): string => `+${encodeURIComponent(extra.name)}`;

/** Where a card goes when its address follows the one of its parent. */
const under = (owner: Card, name: string): TreeItem => ({
  key: `${owner.key}/${name}`,
  parent: owner.key,
  depth: owner.depth + 1,
});

function decode(text: string): string | undefined {
  try {
    return decodeURIComponent(text);
  } catch {
    return undefined;
  }
}

/** What comes before the identifier of a node in its address: the card it is seen from. */
export const prefixOf = (address: string): string => address.slice(0, address.lastIndexOf("/") + 1);

/** Address of the text being written under a card. */
export const draftUnder = (address: string): string => `${address}/${DRAFT}`;

/** Address of the card under which this text is being written, or `null` for another address. */
export const draftedBy = (address: string): string | null =>
  address.endsWith(`/${DRAFT}`) ? address.slice(0, -DRAFT.length - 1) : null;

const draftOf = (card: Card): Card => ({
  ...under(card, DRAFT),
  kind: "draft",
  node: card.node,
  count: 0,
});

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
  const childrenOf = (parent: string | null): Card[] => cards.filter((c) => c.parent === parent);
  switch (direction) {
    case "left":
      return cards.find((c) => c.key === active.parent) ?? null;
    case "right": {
      const children = childrenOf(active.key);
      const visited = trail.get(active.key);
      return (
        children.find((c) => c.key === visited) ??
        children.find((c) => c.kind !== "group") ??
        children[0] ??
        null
      );
    }
    default: {
      const siblings = childrenOf(active.parent);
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
