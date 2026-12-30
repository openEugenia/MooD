/**
 * Texts that a program derives from others: a description, the summary of an index, a
 * transcription. Each one is a Markdown file whose name, or folder, starts with `_`. It holds the
 * model, the date and the fingerprint of every text it was made from, which tells whether it is up
 * to date.
 */
import type { Repository } from "./repository.ts";
import { MarkdownDocument } from "./text/document.ts";
import { gitBlobSha, shortSha } from "./text/fingerprint.ts";
import { timestamp } from "./text/time.ts";

/**
 * `stale`: something it was made from has changed since. `empty`: there is nothing to make it from,
 * such as a reference without a text.
 */
export type DerivedStatus = "missing" | "stale" | "current" | "empty";

/** Fingerprints by identifier of a node, or by name of a file. */
export type Fingerprints = Readonly<Record<string, string>>;

export interface DerivedText {
  text: string;
  /** Absent when no model was used. */
  model?: string;
  generated_at?: string;
  made_from: Fingerprints;
}

export async function fingerprint(content: string | Uint8Array): Promise<string> {
  return shortSha(await gitBlobSha(content));
}

export function readDerived(repository: Repository, path: string): DerivedText | null {
  const file = repository.read(path);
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

export function writeDerived(
  repository: Repository,
  path: string,
  derived: { type: string; text: string; model: string | undefined; made_from: Fingerprints },
): void {
  const { type, text, model, made_from } = derived;
  const generated_at = timestamp(repository.now());
  const attributes = { type, ...(model ? { model } : {}), generated_at, made_from };
  repository.write(path, MarkdownDocument.create(attributes, text).toString());
}

export function derivedStatus(stored: DerivedText | null, now: Fingerprints): DerivedStatus {
  if (!stored) return "missing";
  const ids = Object.keys(now);
  const same =
    ids.length === Object.keys(stored.made_from).length &&
    ids.every((id) => now[id] === stored.made_from[id]);
  return same ? "current" : "stale";
}
