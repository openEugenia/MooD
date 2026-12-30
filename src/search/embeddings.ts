/**
 * Search by meaning. The embedding of a node is derived from its text, and kept in its
 * `_embedding.json` file. Each number is stored on 8 bits: four times less space, for nearly the
 * same ranking.
 */
import { embedTexts, type Embedder } from "../ai.ts";
import { derivedStatus, fingerprint, type DerivedStatus, type Fingerprints } from "../derived.ts";
import type { Node } from "../node.ts";
import type { Repository } from "../repository.ts";
import { base64ToBytes, bytesToBase64 } from "../text/base64.ts";
import { joinPath } from "../text/paths.ts";
import { timestamp } from "../text/time.ts";
import { indexed } from "./keywords.ts";

export interface StoredEmbedding {
  model: string;
  generated_at?: string;
  made_from: Fingerprints;
  vector: Float32Array;
}

/** Longest text sent for a node, in characters. The end of a long text is in its sections. */
const MAX_TEXT = 16_000;

export const EMBEDDING_FILE = "_embedding.json";
const embeddingFile = (node: Node): string => joinPath(node.path, EMBEDDING_FILE);
export const embeddedText = (node: Node): string => indexed(node).text.slice(0, MAX_TEXT);

/** Like the Markdown files, the embeddings are read once. */
const cache = new WeakMap<Node, StoredEmbedding | null>();

/** To read it again: its file changed. */
export const forgetEmbedding = (node: Node): void => void cache.delete(node);

export async function readEmbedding(node: Node): Promise<StoredEmbedding | null> {
  const known = cache.get(node);
  if (known !== undefined) return known;
  const bytes = await node.repository?.readBytes(embeddingFile(node));
  const stored = bytes ? parse(new TextDecoder().decode(bytes)) : null;
  cache.set(node, stored);
  return stored;
}

export async function embeddingStatus(
  node: Node,
  model: string | undefined,
): Promise<DerivedStatus> {
  const text = embeddedText(node);
  if (text === "") return "empty";
  const stored = await readEmbedding(node);
  if (!stored) return "missing";
  if (model !== undefined && stored.model !== model) return "stale";
  return derivedStatus({ text, ...stored }, { [node.id]: await fingerprint(text) });
}

export interface EmbedOptions {
  /** By default, the one of the repository. */
  embedder?: Embedder;
  /** Also computes the embeddings that are up to date. */
  force?: boolean;
  /** Called after each request, with the number of nodes already done. */
  onProgress?: (progress: { done: number; total: number }) => void;
}

/** Computes the embeddings that are missing or stale (all of them with `force`): their number. */
export async function embedNodes(
  repository: Repository,
  embedder: Embedder,
  nodes: readonly Node[],
  options: EmbedOptions = {},
): Promise<number> {
  const todo: { node: Node; text: string }[] = [];
  for (const node of nodes) {
    const status = await embeddingStatus(node, embedder.model);
    const isWanted = status === "missing" || status === "stale" || options.force;
    if (isWanted && status !== "empty") todo.push({ node, text: embeddedText(node) });
  }
  let done = 0;
  for (const batch of batches(todo)) {
    const vectors = await embedTexts(
      embedder,
      batch.map((item) => item.text),
    );
    for (const [i, { node, text }] of batch.entries()) {
      if (node.repository !== repository) continue; // deleted in the meantime
      const made_from = { [node.id]: await fingerprint(text) };
      const file = serialize(embedder.model, repository.now(), made_from, vectors[i]!);
      repository.write(embeddingFile(node), file);
      cache.set(node, parse(file));
    }
    done += batch.length;
    options.onProgress?.({ done, total: todo.length });
  }
  return done;
}

/** At most 32 texts and 40,000 characters in a request (about 10,000 tokens). */
function batches<T extends { text: string }>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  let size = 0;
  for (const item of items) {
    const batch = out.at(-1);
    if (!batch || batch.length >= 32 || size + item.text.length > 40_000) {
      out.push([item]);
      size = item.text.length;
    } else {
      batch.push(item);
      size += item.text.length;
    }
  }
  return out;
}

/** The nodes that have an embedding made by this model, the closest to the vector first. */
export async function rankByMeaning(
  model: string,
  vector: ArrayLike<number>,
  nodes: readonly Node[],
): Promise<Node[]> {
  const stored = await readAll(nodes);
  return stored
    .filter(({ embedding }) => embedding.model === model)
    .map(({ node, embedding }) => ({ node, score: similarity(vector, embedding.vector) }))
    .filter(({ score }) => Number.isFinite(score))
    .sort((a, b) => b.score - a.score)
    .map(({ node }) => node);
}

async function readAll(
  nodes: readonly Node[],
): Promise<{ node: Node; embedding: StoredEmbedding }[]> {
  const out: { node: Node; embedding: StoredEmbedding }[] = [];
  for (let i = 0; i < nodes.length; i += 64) {
    const batch = nodes.slice(i, i + 64);
    const embeddings = await Promise.all(batch.map(readEmbedding));
    embeddings.forEach((embedding, j) => embedding && out.push({ node: batch[j]!, embedding }));
  }
  return out;
}

/** Cosine of the angle between two vectors. */
function similarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return Number.NaN;
  let dot = 0;
  let left = 0;
  let right = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    left += a[i]! ** 2;
    right += b[i]! ** 2;
  }
  return dot / Math.sqrt(left * right);
}

function serialize(
  model: string,
  now: Date,
  made_from: Fingerprints,
  vector: readonly number[],
): string {
  const scale = vector.reduce((max, x) => Math.max(max, Math.abs(x)), 0) / 127 || 1;
  const bytes = new Uint8Array(Int8Array.from(vector, (x) => Math.round(x / scale)).buffer);
  const data = {
    type: "embedding",
    model,
    generated_at: timestamp(now),
    made_from,
    encoding: "int8",
    scale,
    vector: bytesToBase64(bytes),
  };
  return `${JSON.stringify(data, null, 2)}\n`;
}

/** An embedding that cannot be read is like a missing one: it will be computed again. */
function parse(text: string): StoredEmbedding | null {
  try {
    const { model, generated_at, made_from, encoding, scale, vector } = JSON.parse(text) as Record<
      string,
      unknown
    >;
    if (typeof model !== "string" || typeof scale !== "number" || typeof vector !== "string")
      return null;
    if (encoding !== "int8" || typeof made_from !== "object" || made_from === null) return null;
    const numbers = new Int8Array(base64ToBytes(vector).buffer);
    return {
      model,
      ...(typeof generated_at === "string" ? { generated_at } : {}),
      made_from: made_from as Fingerprints,
      vector: Float32Array.from(numbers, (x) => x * scale),
    };
  } catch {
    return null;
  }
}
