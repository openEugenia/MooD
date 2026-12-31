/** How a class is drawn: what it says in its `style`, and what the interface chooses otherwise. */
import type { Node, NodeClass, Shape } from "../node.ts";
import { humanize } from "../text/slug.ts";

export interface CardStyle {
  color: string;
  shape: Shape;
  field: string;
}

/** For the classes without a color: far from those of the shared classes. */
const COLORS = [
  "light-dark(#7c5cd6, #9a80e8)",
  "light-dark(#0f8b9d, #35a9ba)",
  "light-dark(#c2417f, #dd6a9f)",
  "light-dark(#6b8e23, #8fb344)",
  "light-dark(#a0522d, #c97b56)",
];
const NO_COLOR = "#898781";

/** The style of a class, with what it inherits. */
export function styleOf(type: NodeClass, classes: ReadonlyMap<string, NodeClass>): CardStyle {
  const styles = type.lineage().map((c) => c.style);
  const first = <K extends "color" | "shape" | "field">(key: K) =>
    styles.find((s) => s[key] !== undefined)?.[key];
  return {
    color: first("color") ?? chosenColor(type, classes),
    shape: first("shape") ?? "card",
    field: first("field") ?? "",
  };
}

/** The same color for a class and its subclasses, in the order in which they are installed. */
function chosenColor(type: NodeClass, classes: ReadonlyMap<string, NodeClass>): string {
  /** The ancestor just below `Node`. */
  const family = (c: NodeClass): NodeClass => c.lineage().at(-2) ?? c;
  const plain = (c: NodeClass): boolean => c.lineage().every((k) => k.style.color === undefined);
  const families = [...new Set([...classes.values()].filter(plain).map(family))].filter(
    (c) => c.lineage().length > 1,
  );
  const at = families.indexOf(family(type));
  return at < 0 ? NO_COLOR : COLORS[at % COLORS.length]!;
}

/** Name of a class on the cards. (`style` is inherited: only its own gives its name.) */
export function labelOf(type: NodeClass): string {
  return ownStyle(type)?.label ?? humanize(type.type);
}

export function pluralOf(type: NodeClass): string {
  return ownStyle(type)?.plural ?? plural(labelOf(type));
}

const plural = (label: string): string =>
  /[^aeiou]y$/.test(label) ? `${label.slice(0, -1)}ies` : `${label}s`;

const ownStyle = (type: NodeClass) => (Object.hasOwn(type, "style") ? type.style : undefined);

/** Name of what a node is: the `type` of its file when its class is not installed. */
export function kindOf(node: Node): string {
  return node.type === node.class.type ? labelOf(node.class) : humanize(node.type);
}

/** Nodes of the same class. */
export interface Family {
  /** The `type` of their files. */
  type: string;
  /** Their name: “Articles”. */
  title: string;
  nodes: Node[];
}

/** Puts nodes with those of the same class, in the order in which the classes appear. */
export function familiesOf(nodes: Iterable<Node>): Family[] {
  const families = new Map<string, Family>();
  for (const node of nodes) {
    const { type } = node;
    const title = type === node.class.type ? pluralOf(node.class) : plural(kindOf(node));
    const family = families.get(type);
    if (family) family.nodes.push(node);
    else families.set(type, { type, title, nodes: [node] });
  }
  return [...families.values()];
}

/** What a node contains, by class: `2 categories, 1 knowledge item`. */
export function countsOf(node: Node): { type: NodeClass; text: string; count: number }[] {
  const counts = new Map<NodeClass, number>();
  for (const child of node.children) counts.set(child.class, (counts.get(child.class) ?? 0) + 1);
  return [...counts].map(([type, count]) => ({
    type,
    count,
    text: `${count} ${(count > 1 ? pluralOf(type) : labelOf(type)).toLowerCase()}`,
  }));
}
