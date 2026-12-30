/**
 * Descriptions written by an AI, in the `_summary.md` file of their node. A description made from
 * others is stale as soon as one of them is, up the tree.
 */
import {
  derivedStatus,
  fingerprint,
  readDerived,
  type DerivedStatus,
  type DerivedText,
  type Fingerprints,
} from "./derived.ts";
import type { Node } from "./node.ts";
import type { Repository } from "./repository.ts";
import { markdownToText } from "./text/markdown.ts";
import { joinPath } from "./text/paths.ts";

export const descriptionFile = (node: Node): string => joinPath(node.path, "_summary.md");

/** Attributes that say nothing about the subject of a node. */
const BOOKKEEPING = new Set(["id", "type_version", "visibility", "created_at", "modified_at"]);

/** Text a description is made from. Links are left out: moving a node does not change them. */
export function describedText(node: Node): string {
  const attributes = Object.entries(node.frontmatter).filter(([key]) => !BOOKKEEPING.has(key));
  return `${JSON.stringify(attributes)}\n\n${markdownToText(node.full_text)}`;
}

export function readDescription(repository: Repository, node: Node): DerivedText | null {
  return readDerived(repository, descriptionFile(node));
}

/** Nodes whose description this one is made from. */
function sources(node: Node): readonly Node[] {
  return node.class.described_from === "children" ? node.children : [];
}

/** Fingerprints of everything the description of a node is made from. */
export async function descriptionSources(
  repository: Repository,
  node: Node,
): Promise<Fingerprints> {
  const out: Record<string, string> = {};
  out[node.id] = await fingerprint(node.described_text());
  for (const child of sources(node)) {
    const stored =
      child.class.described_from === "children" ? readDescription(repository, child) : null;
    out[child.id] = await fingerprint(stored ? stored.text : child.described_text());
  }
  return out;
}

export async function descriptionStatus(
  repository: Repository,
  node: Node,
): Promise<DerivedStatus> {
  const stored = readDescription(repository, node);
  if (!stored) return "missing";
  const status = derivedStatus(stored, await descriptionSources(repository, node));
  if (status === "stale") return status;
  for (const child of sources(node)) {
    if (child.class.described_from !== "children") continue;
    if ((await descriptionStatus(repository, child)) === "stale") return "stale";
  }
  return status;
}
