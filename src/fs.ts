/** Files of a repository on disk (Node.js): `@openeugenia/mood/fs`. */
import { mkdir, readdir, readFile, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { FileStore } from "./store.ts";

const IGNORED = new Set([".git", "node_modules", ".DS_Store"]);

/** The files of a folder. Symbolic links are ignored, so that nothing outside it is reached. */
export function folder(root: string): FileStore {
  const base = resolve(root);

  const absolute = (path: string): string => {
    const target = resolve(base, path);
    if (!target.startsWith(base + sep)) throw new Error(`Path outside the repository: ${path}`);
    return target;
  };

  /** Removes the folders that a moved or deleted file leaves empty. */
  const prune = async (file: string): Promise<void> => {
    let dir = dirname(file);
    while (dir.startsWith(base + sep)) {
      try {
        await rmdir(dir);
      } catch {
        return; // not empty
      }
      dir = dirname(dir);
    }
  };

  const write = async (path: string, content: string | Uint8Array): Promise<void> => {
    const file = absolute(path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
  };

  return {
    async list() {
      const files: string[] = [];
      const walk = async (dir: string): Promise<void> => {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          if (IGNORED.has(entry.name)) continue;
          const path = join(dir, entry.name);
          if (entry.isDirectory()) await walk(path);
          else if (entry.isFile()) files.push(relative(base, path).split(sep).join("/"));
        }
      };
      await walk(base);
      return files;
    },
    read: (path) => readFile(absolute(path), "utf8"),
    readBytes: (path) => readFile(absolute(path)),
    write,
    writeBytes: write,
    async move(from, to) {
      const source = absolute(from);
      const target = absolute(to);
      await mkdir(dirname(target), { recursive: true });
      await rename(source, target);
      await prune(source);
    },
    async remove(path) {
      const file = absolute(path);
      await unlink(file);
      await prune(file);
    },
  };
}
