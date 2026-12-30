/**
 * Descriptions written by an AI, in the `_summary.md` file of their node. A description made from
 * others is stale as soon as one of them is, up the tree.
 *
 * A description takes the most restrictive visibility of what it is made from. A public node can
 * therefore have a second one, in `_summary.public.md`, made from public nodes only.
 */
import {
  derivedStatus,
  fingerprint,
  readDerived,
  type DerivedStatus,
  type DerivedText,
  type Fingerprints,
} from "./derived.ts";
import type { Node, Visibility } from "./node.ts";
import type { Repository } from "./repository.ts";
import { markdownToText } from "./text/markdown.ts";
import { joinPath } from "./text/paths.ts";

export const descriptionFile = (node: Node, audience: Visibility = "private"): string =>
  joinPath(node.path, audience === "public" ? "_summary.public.md" : "_summary.md");

/** Attributes that say nothing about the subject of a node. */
const BOOKKEEPING = new Set(["id", "type_version", "visibility", "created_at", "modified_at"]);

/** Text a description is made from. Links are left out: moving a node does not change them. */
export function describedText(node: Node): string {
  const attributes = Object.entries(node.frontmatter).filter(([key]) => !BOOKKEEPING.has(key));
  return `${JSON.stringify(attributes)}\n\n${markdownToText(node.full_text)}`;
}

export function readDescription(
  repository: Repository,
  node: Node,
  audience: Visibility = "private",
): DerivedText | null {
  return readDerived(repository, descriptionFile(node, audience));
}

/** Nodes whose description this one is made from. */
export function describedNodes(node: Node, audience: Visibility): readonly Node[] {
  if (node.class.described_from !== "children") return [];
  return audience === "private"
    ? node.children
    : node.children.filter((child) => child.visibility === "public");
}

/** Reading the Markdown of every node is slow: it is only done again for those that change. */
const known = new WeakMap<Node, { read: string; print: Promise<string> }>();

function describedPrint(node: Node): Promise<string> {
  const read = `${node}\0${node.full_text}`;
  const before = known.get(node);
  if (before?.read === read) return before.print;
  const print = fingerprint(node.described_text());
  known.set(node, { read, print });
  return print;
}

/** Fingerprints of everything the description of a node is made from. */
export async function descriptionSources(
  repository: Repository,
  node: Node,
  audience: Visibility = "private",
): Promise<Fingerprints> {
  const out: Record<string, string> = {};
  out[node.id] = await describedPrint(node);
  for (const child of describedNodes(node, audience)) {
    const stored =
      child.class.described_from === "children"
        ? readDescription(repository, child, audience)
        : null;
    out[child.id] = await (stored ? fingerprint(stored.text) : describedPrint(child));
  }
  return out;
}

export async function descriptionStatus(
  repository: Repository,
  node: Node,
  audience: Visibility = "private",
): Promise<DerivedStatus> {
  if (audience === "public" && node.visibility !== "public") return "empty";
  const stored = readDescription(repository, node, audience);
  const sources = describedNodes(node, audience);
  if (!stored)
    return node.class.described_from === "children" && sources.length === 0 ? "empty" : "missing";
  if (stored.locked) return "current";
  const status = derivedStatus(stored, await descriptionSources(repository, node, audience));
  if (status === "stale") return status;
  for (const child of sources) {
    if (child.class.described_from !== "children") continue;
    if ((await descriptionStatus(repository, child, audience)) === "stale") return "stale";
  }
  return status;
}
