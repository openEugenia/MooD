/**
 * Descriptions written by an AI. A description is derived: it is kept in `_summary.md`, beside the
 * node, with the model, the date and the fingerprint of every text it was made from. It is stale
 * as soon as one of them differs, and so are those that were made from it, up the tree.
 */
import type { Node } from "./node.ts";
import type { Repository } from "./repository.ts";
import { MarkdownDocument } from "./text/document.ts";
import { gitBlobSha, shortSha } from "./text/fingerprint.ts";
import { markdownToText } from "./text/markdown.ts";
import { joinPath } from "./text/paths.ts";

export const DESCRIPTION_FILE = "_summary.md";

export type DescriptionStatus = "missing" | "stale" | "current";

export interface StoredDescription {
  text: string;
  model?: string;
  generated_at?: string;
  /** Fingerprint of each text used, by identifier of its node. */
  made_from: Readonly<Record<string, string>>;
}

/** Attributes that say nothing about the subject of a node. */
const BOOKKEEPING = new Set(["id", "type_version", "visibility", "created_at", "modified_at"]);

/** Text a description is made from. Links are left out: moving a node does not change them. */
export function describedText(node: Node): string {
  const attributes = Object.entries(node.frontmatter).filter(([key]) => !BOOKKEEPING.has(key));
  return `${JSON.stringify(attributes)}\n\n${markdownToText(node.content)}`;
}

export function readDescription(repository: Repository, node: Node): StoredDescription | null {
  const file = repository.read(joinPath(node.path, DESCRIPTION_FILE));
  if (file === undefined) return null;
  const { data, content } = MarkdownDocument.parse(file);
  if (content === "") return null;
  const from = data.made_from;
  return {
    text: content,
    ...(typeof data.model === "string" ? { model: data.model } : {}),
    ...(typeof data.generated_at === "string" ? { generated_at: data.generated_at } : {}),
    made_from:
      typeof from === "object" && from !== null
        ? Object.fromEntries(Object.entries(from).map(([id, sha]) => [id, String(sha)]))
        : {},
  };
}

export async function writeDescription(
  repository: Repository,
  node: Node,
  text: string,
  model: string,
): Promise<void> {
  const document = MarkdownDocument.create(
    {
      type: "summary",
      model,
      generated_at: repository
        .now()
        .toISOString()
        .replace(/\.\d{3}Z$/, "Z"),
      made_from: await fingerprints(repository, node),
    },
    text,
  );
  repository.write(joinPath(node.path, DESCRIPTION_FILE), document.toString());
}

/** Nodes whose description this one is made from. */
function sources(node: Node): readonly Node[] {
  return node.class.described_from === "children" ? node.children : [];
}

async function fingerprints(repository: Repository, node: Node): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  out[node.id] = shortSha(await gitBlobSha(node.described_text()));
  for (const child of sources(node)) {
    const stored =
      child.class.described_from === "children" ? readDescription(repository, child) : null;
    out[child.id] = shortSha(await gitBlobSha(stored ? stored.text : child.described_text()));
  }
  return out;
}

export async function descriptionStatus(
  repository: Repository,
  node: Node,
): Promise<DescriptionStatus> {
  const stored = readDescription(repository, node);
  if (!stored) return "missing";
  const now = await fingerprints(repository, node);
  const ids = Object.keys(now);
  if (ids.length !== Object.keys(stored.made_from).length) return "stale";
  if (ids.some((id) => now[id] !== stored.made_from[id])) return "stale";
  for (const child of sources(node)) {
    if (child.class.described_from !== "children") continue;
    if ((await descriptionStatus(repository, child)) === "stale") return "stale";
  }
  return "current";
}
