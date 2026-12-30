import { memoryStore, Repository, type FileStore, type RepositoryOptions } from "../src/index.ts";

/** A valid node file. */
export function file(attributes: Record<string, unknown>, content = ""): string {
  const lines = Object.entries(attributes).map(
    ([key, value]) => `${key}: ${JSON.stringify(value)}`,
  );
  return `---\n${lines.join("\n")}\n---\n${content ? `\n${content}\n` : ""}`;
}

export const NOW = new Date("2026-12-30T12:00:00Z");

export async function open(
  files: Record<string, string>,
  options: RepositoryOptions = {},
): Promise<{ repository: Repository; store: FileStore & { files: ReadonlyMap<string, string> } }> {
  const store = memoryStore(files);
  return { store, repository: await Repository.open(store, { now: () => NOW, ...options }) };
}
