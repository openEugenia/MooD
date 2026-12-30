/** What a publication and an import share: the copy of a node, without what it says of others. */
import { attributeIssues, type Node } from "./node.ts";
import { MarkdownDocument } from "./text/document.ts";
import { DERIVED_FOLDER, joinPath } from "./text/paths.ts";

export type Attributes = Record<string, unknown>;

export const indexOf = (node: Node): string => joinPath(node.path, "index.md");

/** True for a node, or a path, that a program derived from the node that contains it. */
export const isDerived = (path: string): boolean => path.split("/").includes(DERIVED_FOLDER);

/** The attributes of a node, without the identifiers of the nodes that `isLeft` does not copy. */
export function attributesWithout(node: Node, isLeft: (id: string) => boolean): Attributes {
  const data = structuredClone(node.frontmatter) as Attributes;
  // (From the end, so that the places of the items before do not change.)
  for (const { attribute, id } of node.references().reverse())
    if (isLeft(id)) removeAt(data, attribute);
  return data;
}

/**
 * The file of a node with other attributes. `missing` lists those that its class needs, and that
 * the copy has lost.
 */
export function documentWith(
  node: Node,
  data: Attributes,
): { document: MarkdownDocument; missing: string[] } {
  const written = node.frontmatter;
  const document = MarkdownDocument.parse(node.toString());
  const changed = [...new Set([...Object.keys(written), ...Object.keys(data)])].filter(
    (key) => JSON.stringify(data[key]) !== JSON.stringify(written[key]),
  );
  if (changed.length > 0)
    document.patch(Object.fromEntries(changed.map((key) => [key, data[key]])));
  const checked = node.class.schema.safeParse(data);
  const broken = checked.success ? [] : attributeIssues(checked.error);
  const missing = changed.filter(
    (key) => data[key] === undefined && broken.some((issue) => issue.attribute[0] === key),
  );
  return { document, missing };
}

/** Removes what holds an identifier: the nearest item of a list, or else the attribute. */
function removeAt(data: Attributes, attribute: (string | number)[]): void {
  const at = attribute.findLastIndex((key) => typeof key === "number");
  if (at < 0) {
    delete data[String(attribute[0])];
    return;
  }
  const list = attribute
    .slice(0, at)
    .reduce<unknown>((value, key) => (value as Record<string | number, unknown>)?.[key], data);
  if (!Array.isArray(list)) return;
  list.splice(attribute[at] as number, 1);
  if (list.length === 0 && at === 1) delete data[String(attribute[0])];
}
